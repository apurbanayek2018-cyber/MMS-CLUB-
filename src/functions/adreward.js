/*
 * MMS CLUB
 * Cloudflare Pages Function: /adreward
 *
 * Example postback:
 * /adreward?secret=...&provider=adsgram&userid=123456789&txid=abc123
 *
 * Security and reward rules:
 * - AD_SECRET must match in constant time.
 * - provider + txid is idempotent.
 * - userid may be a Telegram numeric ID or tg_<id>.
 * - The user must already exist.
 * - Each verified postback counts as one completed ad.
 * - A reward is issued after settings.rewards.adsPerSet ads.
 * - settings.rewards.dailyAdSets limits rewarded sets per UTC day.
 * - All balance changes happen in a Firestore transaction.
 * - The response never exposes a secret.
 */

import {
  AppError,
  getDocument,
  runTransaction
} from "../src/fs.js";

import {
  cleanIdentifier,
  constantTimeEqual,
  errorResponse,
  getAppSettings,
  json,
  methodNotAllowed,
  sha256,
  telegramUid,
  transactionId,
  utcDay,
  utcTimestamp
} from "../src/core.js";

/* -------------------------------------------------------------------------- */
/* Entry point                                                                */
/* -------------------------------------------------------------------------- */

export async function onRequest(context) {
  const { request } = context;
  const method = request.method.toUpperCase();

  if (!["GET", "POST"].includes(method)) {
    return methodNotAllowed(["GET", "POST"]);
  }

  try {
    const parameters = await readPostbackParameters(request);
    const result = await processPostback(context.env, parameters);

    return json({
      ok: true,
      duplicate: result.duplicate,
      rewarded: result.rewarded,
      step: result.step,
      total: result.total,
      reward: result.reward || 0
    });
  } catch (error) {
    return errorResponse(error);
  }
}

/* -------------------------------------------------------------------------- */
/* Input parsing                                                              */
/* -------------------------------------------------------------------------- */

async function readPostbackParameters(request) {
  const url = new URL(request.url);

  let input = Object.fromEntries(url.searchParams.entries());

  if (request.method.toUpperCase() === "POST") {
    const contentType = String(
      request.headers.get("content-type") || ""
    ).toLowerCase();

    if (contentType.includes("application/json")) {
      let body;

      try {
        body = await request.json();
      } catch {
        throw new AppError(
          "Postback body is not valid JSON.",
          400,
          "INVALID_JSON"
        );
      }

      input = {
        ...input,
        ...(body && typeof body === "object" ? body : {})
      };
    } else if (
      contentType.includes("application/x-www-form-urlencoded")
    ) {
      const text = await request.text();
      input = {
        ...input,
        ...Object.fromEntries(new URLSearchParams(text).entries())
      };
    }
  }

  /*
   * Common aliases are accepted because ad providers do not always use
   * identical parameter names. The configured provider URL should still use
   * provider, userid and txid when possible.
   */
  return {
    secret: String(
      input.secret ||
      input.key ||
      input.token ||
      ""
    ),

    provider: cleanIdentifier(
      input.provider ||
      input.network ||
      input.source ||
      "",
      40
    ).toLowerCase(),

    userId: String(
      input.userid ||
      input.user_id ||
      input.uid ||
      input.subid ||
      ""
    ).trim(),

    transactionId: String(
      input.txid ||
      input.transaction_id ||
      input.transaction ||
      input.event_id ||
      ""
    ).trim(),

    status: String(
      input.status ||
      input.result ||
      "completed"
    ).trim().toLowerCase()
  };
}

/* -------------------------------------------------------------------------- */
/* Validation                                                                 */
/* -------------------------------------------------------------------------- */

function verifyAdSecret(received, expected) {
  const configured = String(expected || "").trim();
  const supplied = String(received || "").trim();

  if (!configured) {
    throw new AppError(
      "AD_SECRET is missing from the server.",
      500,
      "AD_SECRET_MISSING"
    );
  }

  if (!supplied || !constantTimeEqual(supplied, configured)) {
    throw new AppError(
      "Ad postback secret is invalid.",
      403,
      "AD_SECRET_INVALID"
    );
  }
}

function normalizeUserUid(value) {
  const input = String(value || "").trim();

  if (/^tg_\d{1,20}$/.test(input)) {
    return input;
  }

  if (/^\d{1,20}$/.test(input)) {
    return telegramUid(input);
  }

  throw new AppError(
    "Postback user ID is invalid.",
    400,
    "AD_USER_INVALID"
  );
}

function validateStatus(status) {
  /*
   * Providers may send completed, complete, approved, success or rewarded.
   * Failed, rejected, pending and cancelled callbacks must never pay.
   */
  const accepted = new Set([
    "completed",
    "complete",
    "approved",
    "success",
    "rewarded",
    "1",
    "ok"
  ]);

  if (!accepted.has(String(status || "").toLowerCase())) {
    throw new AppError(
      "This postback does not represent a completed ad.",
      400,
      "AD_NOT_COMPLETED"
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Provider lookup                                                            */
/* -------------------------------------------------------------------------- */

async function loadProvider(env, providerId) {
  if (!providerId) {
    throw new AppError(
      "Ad provider is required.",
      400,
      "AD_PROVIDER_REQUIRED"
    );
  }

  /*
   * Preferred Phase 1 structure:
   * video_ads/adsgram
   * video_ads/monetag
   * video_ads/gigapub
   */
  const provider = await getDocument(
    env,
    `video_ads/${providerId}`
  );

  if (!provider) {
    throw new AppError(
      "This ad provider is not configured.",
      404,
      "AD_PROVIDER_NOT_FOUND"
    );
  }

  if (provider.enabled === false) {
    throw new AppError(
      "This ad provider is disabled.",
      403,
      "AD_PROVIDER_DISABLED"
    );
  }

  return provider;
}

/* -------------------------------------------------------------------------- */
/* Postback transaction                                                       */
/* -------------------------------------------------------------------------- */

async function processPostback(env, input) {
  verifyAdSecret(input.secret, env.AD_SECRET);
  validateStatus(input.status);

  const providerId = cleanIdentifier(input.provider, 40).toLowerCase();

  if (!providerId) {
    throw new AppError(
      "Ad provider is required.",
      400,
      "AD_PROVIDER_REQUIRED"
    );
  }

  const uid = normalizeUserUid(input.userId);
  const rawTransactionId = String(input.transactionId || "").trim();

  if (!rawTransactionId || rawTransactionId.length > 500) {
    throw new AppError(
      "A valid ad transaction ID is required.",
      400,
      "AD_TRANSACTION_ID_REQUIRED"
    );
  }

  const [settings, provider] = await Promise.all([
    getAppSettings(env),
    loadProvider(env, providerId)
  ]);

  const adsPerSet = Math.max(
    1,
    Math.floor(
      Number(
        provider.adsPerSet ??
        settings.rewards?.adsPerSet ??
        2
      )
    )
  );

  const reward = Math.max(
    0,
    Math.floor(
      Number(
        provider.reward ??
        settings.rewards?.adSet ??
        20
      )
    )
  );

  const dailyLimit = Math.max(
    0,
    Math.floor(
      Number(
        provider.dailyLimit ??
        settings.rewards?.dailyAdSets ??
        5
      )
    )
  );

  /*
   * Hashing avoids unsafe or overlong Firestore document IDs.
   * It also avoids storing a provider transaction ID in a path.
   */
  const eventHash = await sha256(
    `${providerId}:${rawTransactionId}`
  );

  const eventPath = `ad_events/${eventHash}`;
  const today = utcDay();
  const progressPath = `ad_progress/${uid}_${today}`;
  const now = utcTimestamp();

  const transaction = await runTransaction(env, async (tx) => {
    const existingEvent = await tx.get(eventPath);

    if (existingEvent) {
      return {
        duplicate: true,
        rewarded: Boolean(existingEvent.rewarded),
        step: Number(existingEvent.step || 0),
        total: Number(existingEvent.total || adsPerSet),
        reward: Number(existingEvent.reward || 0)
      };
    }

    const user = await tx.get(`users/${uid}`);

    if (!user) {
      throw new AppError(
        "The postback user does not exist.",
        404,
        "AD_USER_NOT_FOUND"
      );
    }

    if (user.blocked === true) {
      throw new AppError(
        "This user account is blocked.",
        403,
        "USER_BLOCKED"
      );
    }

    const progress = await tx.get(progressPath);

    const completedInSet = Math.max(
      0,
      Number(progress?.completedInSet || 0)
    );

    const rewardedSets = Math.max(
      0,
      Number(progress?.rewardedSets || 0)
    );

    if (dailyLimit > 0 && rewardedSets >= dailyLimit) {
      throw new AppError(
        "The user has reached the daily ad limit.",
        429,
        "AD_LIMIT_REACHED"
      );
    }

    const nextCompleted = completedInSet + 1;
    const shouldReward = nextCompleted >= adsPerSet;
    const nextStep = shouldReward ? 0 : nextCompleted;
    const nextRewardedSets = shouldReward
      ? rewardedSets + 1
      : rewardedSets;

    tx.set(
      eventPath,
      {
        uid,
        provider: providerId,
        transactionHash: eventHash,
        status: "completed",
        day: today,
        rewarded: shouldReward,
        reward: shouldReward ? reward : 0,
        step: shouldReward ? adsPerSet : nextCompleted,
        total: adsPerSet,
        createdAt: now
      },
      {
        exists: false
      }
    );

    tx.set(
      progressPath,
      {
        uid,
        day: today,
        provider: providerId,
        completedInSet: nextStep,
        rewardedSets: nextRewardedSets,
        lastEventAt: now
      },
      {
        merge: true
      }
    );

    tx.update(
      `users/${uid}`,
      {
        adsDay: today,
        adSetsToday: nextRewardedSets,
        lastActiveAt: now,
        lastActiveDay: today
      },
      {
        exists: true
      }
    );

    const dailyPath = `user_daily/${uid}_${today}`;

    tx.set(
      dailyPath,
      {
        uid,
        day: today,
        lastUpdatedAt: now
      },
      {
        merge: true
      }
    );

    tx.increment(dailyPath, "adViews", 1);

    if (!shouldReward) {
      return {
        duplicate: false,
        rewarded: false,
        step: nextCompleted,
        total: adsPerSet,
        reward: 0
      };
    }

    const rewardTransactionId = transactionId("adpost");

    tx.set(
      `transactions/${rewardTransactionId}`,
      {
        uid,
        type: "video_ad",
        amount: reward,
        provider: providerId,
        source: "postback",
        eventHash,
        createdAt: now
      },
      {
        exists: false
      }
    );

    tx.increment(`users/${uid}`, "balance", reward);
    tx.increment(`users/${uid}`, "totalEarned", reward);

    tx.increment(dailyPath, "ads", 1);

    tx.increment("stats/totals", "totalAds", 1);
    tx.increment("stats/totals", "coinsIssued", reward);
    tx.serverTimestamp("stats/totals", "updatedAt");

    return {
      duplicate: false,
      rewarded: true,
      step: adsPerSet,
      total: adsPerSet,
      reward
    };
  });

  return transaction.result;
}

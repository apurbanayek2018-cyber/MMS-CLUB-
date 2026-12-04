/*
 * MMS CLUB
 * Cloudflare Pages Function: /api
 *
 * All browser requests to the backend go through POST /api with
 *   { action: "...", ... }
 * plus (for Telegram-authenticated calls) initData, or (for admins)
 * an Authorization: Bearer <Firebase ID token> header.
 *
 * GET /api returns a public health snapshot (no secrets).
 */

import {
  AppError,
  authenticateAdminRequest,
  commitWrites,
  createCustomToken,
  getDocument,
  normalizeAdminRole,
  runQuery,
  runTransaction
} from "../src/fs.js";

import {
  APP_NAME,
  DEFAULT_SETTINGS,
  cleanIdentifier,
  cleanText,
  completionId,
  errorResponse,
  getAppSettings,
  integer,
  json,
  methodNotAllowed,
  normalizeLanguage,
  ok,
  readJson,
  safeUrl,
  telegramApi,
  telegramUid,
  transactionId,
  unixSeconds,
  upsertTelegramUser,
  utcDay,
  utcTimestamp,
  verifyTelegramInitData
} from "../src/core.js";

/* -------------------------------------------------------------------------- */
/* Entry points                                                               */
/* -------------------------------------------------------------------------- */

export async function onRequest(context) {
  const { request } = context;
  const method = request.method.toUpperCase();

  if (method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        allow: "GET, POST, OPTIONS"
      }
    });
  }

  if (method === "GET") {
    return handleHealth(context);
  }

  if (method !== "POST") {
    return methodNotAllowed(["GET", "POST", "OPTIONS"]);
  }

  try {
    const body = await readJson(request);
    const action = cleanIdentifier(body?.action, 60);

    if (!action) {
      throw new AppError(
        "The 'action' field is required.",
        400,
        "ACTION_REQUIRED"
      );
    }

    const handler = ACTIONS[action];

    if (!handler) {
      throw new AppError(
        `Unknown action: ${action}`,
        400,
        "UNKNOWN_ACTION"
      );
    }

    return await handler(context, body);
  } catch (error) {
    return errorResponse(error);
  }
}

/* -------------------------------------------------------------------------- */
/* Public health snapshot                                                     */
/* -------------------------------------------------------------------------- */

async function handleHealth({ env }) {
  return json({
    ok: true,
    app: APP_NAME,
    time: utcTimestamp(),
    hasBot: Boolean(String(env.BOT_TOKEN || "").trim()),
    hasKey: Boolean(String(env.FB_PRIVATE_KEY || "").trim()),
    hasApiKey: Boolean(String(env.FB_API_KEY || "").trim()),
    hasClientEmail: Boolean(String(env.FB_CLIENT_EMAIL || "").trim()),
    hasProjectId: Boolean(String(env.FB_PROJECT_ID || "").trim()),
    hasAdSecret: Boolean(String(env.AD_SECRET || "").trim()),
    hasWebhookSecret: Boolean(String(env.TG_WEBHOOK_SECRET || "").trim()),
    hasIpSalt: Boolean(String(env.IP_SALT || "").trim())
  });
}

/* -------------------------------------------------------------------------- */
/* Shared authentication helpers                                              */
/* -------------------------------------------------------------------------- */

async function requireTelegramUser(env, body) {
  const initData = String(body?.initData || "");
  const start = cleanText(body?.startParam || body?.start || "", 200);

  const verified = await verifyTelegramInitData(initData, env.BOT_TOKEN);

  await upsertTelegramUser(env, verified, start);

  const user = await getDocument(env, `users/${verified.uid}`);

  if (!user) {
    throw new AppError(
      "User account could not be created.",
      500,
      "USER_CREATION_FAILED"
    );
  }

  if (user.blocked === true) {
    throw new AppError(
      "This account is blocked.",
      403,
      "USER_BLOCKED"
    );
  }

  return {
    verified,
    user
  };
}

function ensureSameDay(user, today) {
  return {
    tasksToday: user.tasksDay === today ? Number(user.tasksToday || 0) : 0,
    adSetsToday: user.adsDay === today ? Number(user.adSetsToday || 0) : 0
  };
}

/* -------------------------------------------------------------------------- */
/* Public bootstrap data for the user app                                     */
/* -------------------------------------------------------------------------- */

async function handleBootstrap(context, body) {
  const { env } = context;
  const { verified, user } = await requireTelegramUser(env, body);
  const settings = await getAppSettings(env);

  const customToken = await createCustomToken(env, verified.uid, {
    tg: Number(verified.user.id)
  });

  const [
    banners,
    floaters,
    links,
    partnerTasks,
    verificationTasks,
    milestones,
    notifications
  ] = await Promise.all([
    runQuery(env, {
      collection: "banners",
      where: { field: "enabled", op: "EQUAL", value: true },
      limit: 20
    }),
    runQuery(env, {
      collection: "floaters",
      where: { field: "enabled", op: "EQUAL", value: true },
      limit: 20
    }),
    runQuery(env, {
      collection: "viral_links",
      where: { field: "enabled", op: "EQUAL", value: true },
      limit: 200
    }),
    runQuery(env, {
      collection: "partner_tasks",
      where: { field: "enabled", op: "EQUAL", value: true },
      limit: 200
    }),
    runQuery(env, {
      collection: "verification_tasks",
      where: { field: "enabled", op: "EQUAL", value: true },
      limit: 200
    }),
    runQuery(env, {
      collection: "milestones",
      limit: 50
    }),
    runQuery(env, {
      collection: "notifications",
      where: { field: "enabled", op: "EQUAL", value: true },
      limit: 20
    })
  ]);

  const today = utcDay();
  const counters = ensureSameDay(user, today);

  return ok({
    user: {
      uid: user.uid,
      tgId: user.tgId,
      firstName: user.firstName,
      lastName: user.lastName,
      username: user.username,
      language: normalizeLanguage(user.language || settings.defaultLanguage),
      photoUrl: user.photoUrl,
      balance: Number(user.balance || 0),
      reservedBalance: Number(user.reservedBalance || 0),
      totalEarned: Number(user.totalEarned || 0),
      referralCount: Number(user.referralCount || 0),
      pendingReferralCount: Number(user.pendingReferralCount || 0),
      unlockCount: Number(user.unlockCount || 0),
      tasksToday: counters.tasksToday,
      adSetsToday: counters.adSetsToday,
      createdAt: user.createdAt
    },
    customToken,
    settings,
    banners: banners.slice(0, 4),
    floaters,
    links,
    partnerTasks,
    verificationTasks,
    milestones,
    notifications,
    today
  });
}

/* -------------------------------------------------------------------------- */
/* Preferences                                                                */
/* -------------------------------------------------------------------------- */

async function handleSetLanguage(context, body) {
  const { env } = context;
  const { user } = await requireTelegramUser(env, body);
  const language = normalizeLanguage(body?.language);

  await commitWrites(env, (tx) => {
    tx.update(
      `users/${user.uid}`,
      {
        language,
        lastActiveAt: utcTimestamp()
      },
      {
        exists: true
      }
    );
  });

  return ok({
    language
  });
}

/* -------------------------------------------------------------------------- */
/* Partner tasks                                                              */
/* -------------------------------------------------------------------------- */

async function handleTaskStart(context, body) {
  const { env } = context;
  const { user } = await requireTelegramUser(env, body);
  const taskId = cleanIdentifier(body?.taskId, 100);

  if (!taskId) {
    throw new AppError("Task ID is required.", 400, "TASK_ID_REQUIRED");
  }

  const transaction = await runTransaction(env, async (tx) => {
    const task = await tx.get(`partner_tasks/${taskId}`);

        const sessionProvider = await tx.get(`video_ads/${session.provider}`);

    if (
      !sessionProvider ||
      sessionProvider.enabled === false ||
      sessionProvider.clientCallbackMode === false
    ) {
      throw new AppError(
        "This provider is rewarded by server postback only.",
        400,
        "AD_POSTBACK_ONLY"
      );
    }

    const completionPath =
      `task_completions/${completionId(user.uid, "task", taskId)}`;

    const existing = await tx.get(completionPath);

    if (existing?.done === true) {
      throw new AppError(
        "You have already completed this task.",
        409,
        "TASK_ALREADY_DONE"
      );
    }

    const now = utcTimestamp();

    tx.set(
      completionPath,
      {
        uid: user.uid,
        kind: "task",
        itemId: taskId,
        startedAt: now,
        done: false,
        reward: Number(task.reward || 0),
        minSeconds: Number(task.minSeconds || 0)
      },
      {
        merge: true
      }
    );

    return {
      task,
      minSeconds: Number(task.minSeconds || 0),
      reward: Number(task.reward || 0),
      startedAt: now
    };
  });

  return ok(transaction.result);
}

async function handleTaskClaim(context, body) {
  const { env } = context;
  const { user } = await requireTelegramUser(env, body);
  const taskId = cleanIdentifier(body?.taskId, 100);

  if (!taskId) {
    throw new AppError("Task ID is required.", 400, "TASK_ID_REQUIRED");
  }

  const result = await runTransaction(env, async (tx) => {
    const task = await tx.get(`partner_tasks/${taskId}`);

    if (!task || task.enabled === false) {
      throw new AppError(
        "This task is not available.",
        404,
        "TASK_NOT_FOUND"
      );
    }

    const completionPath =
      `task_completions/${completionId(user.uid, "task", taskId)}`;

    const completion = await tx.get(completionPath);

    if (!completion?.startedAt) {
      throw new AppError(
        "Start the task before claiming.",
        400,
        "TASK_NOT_STARTED"
      );
    }

    if (completion.done === true) {
      throw new AppError(
        "You have already completed this task.",
        409,
        "TASK_ALREADY_DONE"
      );
    }

    const minSeconds = Number(task.minSeconds || 0);
    const startedAtSeconds =
      Math.floor(new Date(completion.startedAt).getTime() / 1000) || 0;

    if (
      minSeconds > 0 &&
      unixSeconds() - startedAtSeconds < minSeconds
    ) {
      throw new AppError(
        "Please wait before claiming this task.",
        400,
        "TASK_TOO_SOON"
      );
    }

    const reward = Math.max(0, Number(task.reward || 0));
    const now = utcTimestamp();
    const today = utcDay();
    const tasksToday =
      user.tasksDay === today ? Number(user.tasksToday || 0) : 0;

    tx.update(
      completionPath,
      {
        done: true,
        doneAt: now,
        reward
      },
      {
        exists: true
      }
    );

    const txId = transactionId("task");

    tx.set(
      `transactions/${txId}`,
      {
        uid: user.uid,
        type: "task",
        amount: reward,
        taskId,
        createdAt: now
      },
      {
        exists: false
      }
    );

    tx.update(
      `users/${user.uid}`,
      {
        tasksDay: today,
        lastActiveAt: now,
        lastActiveDay: today
      },
      {
        exists: true
      }
    );

    tx.increment(`users/${user.uid}`, "tasksToday", tasksToday + 1 - tasksToday);
    tx.increment(`users/${user.uid}`, "completedTasks", 1);
    tx.increment(`users/${user.uid}`, "balance", reward);
    tx.increment(`users/${user.uid}`, "totalEarned", reward);

    // Daily counter document for Phase 2 missions and analytics.
    const dailyPath = `user_daily/${user.uid}_${today}`;
    tx.set(
      dailyPath,
      {
        uid: user.uid,
        day: today,
        lastUpdatedAt: now
      },
      {
        merge: true,
        exists: null
      }
    );
    tx.increment(dailyPath, "tasks", 1);

    tx.increment("stats/totals", "totalTasks", 1);
    tx.increment("stats/totals", "coinsIssued", reward);
    tx.serverTimestamp("stats/totals", "updatedAt");

    await maybeReleaseReferral(tx, user);

    return {
      reward,
      balance: Number(user.balance || 0) + reward
    };
  });

  return ok(result.result);
}

/* -------------------------------------------------------------------------- */
/* Verification tasks                                                         */
/* -------------------------------------------------------------------------- */

async function handleVerify(context, body) {
  const { env } = context;
  const { user } = await requireTelegramUser(env, body);
  const taskId = cleanIdentifier(body?.taskId, 100);
  const submittedCode = cleanText(body?.code, 100);

  if (!taskId) {
    throw new AppError("Task ID is required.", 400, "TASK_ID_REQUIRED");
  }

  if (!submittedCode) {
    throw new AppError(
      "Verification code is required.",
      400,
      "CODE_REQUIRED"
    );
  }

  const result = await runTransaction(env, async (tx) => {
    const task = await tx.get(`verification_tasks/${taskId}`);

    if (!task || task.enabled === false) {
      throw new AppError(
        "This task is not available.",
        404,
        "TASK_NOT_FOUND"
      );
    }

    const secret = await tx.get(`task_codes/${taskId}`);

    if (!secret?.code) {
      throw new AppError(
        "This task is not configured.",
        500,
        "TASK_CODE_MISSING"
      );
    }

    if (
      secret.expiresAt &&
      new Date(secret.expiresAt).getTime() < Date.now()
    ) {
      throw new AppError(
        "This verification code has expired.",
        410,
        "CODE_EXPIRED"
      );
    }

    if (
      String(secret.code).trim().toLowerCase() !==
      submittedCode.toLowerCase()
    ) {
      throw new AppError(
        "The verification code is wrong.",
        400,
        "CODE_WRONG"
      );
    }

    const completionPath =
      `task_completions/${completionId(user.uid, "verify", taskId)}`;

    const completion = await tx.get(completionPath);

    if (completion?.done === true) {
      throw new AppError(
        "You have already completed this task.",
        409,
        "TASK_ALREADY_DONE"
      );
    }

    const reward = Math.max(0, Number(task.reward || 0));
    const now = utcTimestamp();
    const today = utcDay();
    const tasksToday =
      user.tasksDay === today ? Number(user.tasksToday || 0) : 0;

    tx.set(
      completionPath,
      {
        uid: user.uid,
        kind: "verify",
        itemId: taskId,
        done: true,
        doneAt: now,
        reward
      },
      {
        merge: true
      }
    );

    const txId = transactionId("verify");

    tx.set(
      `transactions/${txId}`,
      {
        uid: user.uid,
        type: "task",
        amount: reward,
        taskId,
        kind: "verify",
        createdAt: now
      },
      {
        exists: false
      }
    );

    tx.update(
      `users/${user.uid}`,
      {
        tasksDay: today,
        tasksToday: tasksToday + 1,
        lastActiveAt: now,
        lastActiveDay: today
      },
      {
        exists: true
      }
    );
    
    tx.increment(`users/${user.uid}`, "completedTasks", 1);
    tx.increment(`users/${user.uid}`, "balance", reward);
    tx.increment(`users/${user.uid}`, "totalEarned", reward);

    const dailyPath = `user_daily/${user.uid}_${today}`;
    tx.set(
      dailyPath,
      {
        uid: user.uid,
        day: today,
        lastUpdatedAt: now
      },
      {
        merge: true,
        exists: null
      }
    );
    tx.increment(dailyPath, "tasks", 1);

    tx.increment("stats/totals", "totalTasks", 1);
    tx.increment("stats/totals", "coinsIssued", reward);
    tx.serverTimestamp("stats/totals", "updatedAt");

    await maybeReleaseReferral(tx, user);

    return {
      reward,
      balance: Number(user.balance || 0) + reward
    };
  });

  return ok(result.result);
}

/* -------------------------------------------------------------------------- */
/* Link unlock                                                                */
/* -------------------------------------------------------------------------- */

async function handleLinkUnlock(context, body) {
  const { env } = context;
  const { user } = await requireTelegramUser(env, body);
  const linkId = cleanIdentifier(body?.linkId, 100);

  if (!linkId) {
    throw new AppError("Link ID is required.", 400, "LINK_ID_REQUIRED");
  }

  const result = await runTransaction(env, async (tx) => {
    const link = await tx.get(`viral_links/${linkId}`);

    if (!link || link.enabled === false) {
      throw new AppError(
        "This link is not available.",
        404,
        "LINK_NOT_FOUND"
      );
    }

    if (link.expireAt && new Date(link.expireAt).getTime() < Date.now()) {
      throw new AppError(
        "This link has expired.",
        410,
        "LINK_EXPIRED"
      );
    }

    const requiredTasks = Array.isArray(link.requiredTasks)
      ? link.requiredTasks.map((id) => cleanIdentifier(id, 100))
      : [];

    for (const requiredTaskId of requiredTasks) {
      if (!requiredTaskId) continue;

      const completionPath =
        `task_completions/${completionId(user.uid, "task", requiredTaskId)}`;

      const completion = await tx.get(completionPath);

      if (completion?.done !== true) {
        throw new AppError(
          "Finish all required tasks before unlocking this link.",
          400,
          "TASKS_INCOMPLETE"
        );
      }
    }

    const unlockPath =
      `task_completions/${completionId(user.uid, "link", linkId)}`;

    const unlocked = await tx.get(unlockPath);

    if (unlocked?.done === true) {
      const secretDoc = await tx.get(`link_secrets/${linkId}`);

      return {
        alreadyUnlocked: true,
        link,
        unlockUrl: secretDoc?.unlockUrl || "",
        fileCode: cleanIdentifier(link.fileCode, 100)
      };
    }

    const now = utcTimestamp();

    tx.set(
      unlockPath,
      {
        uid: user.uid,
        kind: "link",
        itemId: linkId,
        done: true,
        doneAt: now
      },
      {
        merge: true
      }
    );

    tx.increment(`viral_links/${linkId}`, "unlockCount", 1);
    tx.increment(`users/${user.uid}`, "unlockCount", 1);
    tx.update(
      `users/${user.uid}`,
      {
        lastActiveAt: now,
        lastActiveDay: utcDay()
      },
      {
        exists: true
      }
    );

    const dailyPath = `user_daily/${user.uid}_${utcDay()}`;
    tx.set(
      dailyPath,
      {
        uid: user.uid,
        day: utcDay(),
        lastUpdatedAt: now
      },
      {
        merge: true,
        exists: null
      }
    );
    tx.increment(dailyPath, "unlocks", 1);

    tx.increment("stats/totals", "totalUnlocks", 1);
    tx.serverTimestamp("stats/totals", "updatedAt");

    const secretDoc = await tx.get(`link_secrets/${linkId}`);

    return {
      alreadyUnlocked: false,
      link,
      unlockUrl: secretDoc?.unlockUrl || "",
      fileCode: cleanIdentifier(link.fileCode, 100)
    };
  });

  return ok(result.result);
}

/* -------------------------------------------------------------------------- */
/* Rewarded ads                                                               */
/* -------------------------------------------------------------------------- */

async function handleAdStart(context, body) {
  const { env } = context;
  const { user } = await requireTelegramUser(env, body);
  const provider = cleanIdentifier(body?.provider, 40) || "unknown";
  const providerDoc = await getDocument(env, `video_ads/${provider}`);

  if (!providerDoc || providerDoc.enabled === false) {
    throw new AppError(
      "This ad provider is not available.",
      404,
      "AD_PROVIDER_NOT_FOUND"
    );
  }

  if (providerDoc.clientCallbackMode === false) {
    throw new AppError(
      "This provider is rewarded by server postback only.",
      400,
      "AD_POSTBACK_ONLY"
    );
  }
  const settings = await getAppSettings(env);
  const limit = Math.max(0, Number(settings.rewards.dailyAdSets || 0));
  const today = utcDay();
  const adsToday =
    user.adsDay === today ? Number(user.adSetsToday || 0) : 0;

  if (limit > 0 && adsToday >= limit) {
    throw new AppError(
      "Daily ad limit reached. Come back tomorrow.",
      429,
      "AD_LIMIT_REACHED"
    );
  }

  const sessionId = transactionId("ads");
  const now = utcTimestamp();

  await commitWrites(env, (tx) => {
    tx.set(
      `ad_sessions/${sessionId}`,
      {
        uid: user.uid,
        provider,
        createdAt: now,
        completedCount: 0,
        rewarded: false,
        rewardedAt: null,
        day: today
      },
      {
        exists: false
      }
    );
  });

  return ok({
    sessionId,
    adsPerSet: Math.max(1, Number(settings.rewards.adsPerSet || 1)),
    adSetReward: Math.max(0, Number(settings.rewards.adSet || 0))
  });
}

async function handleAdComplete(context, body) {
  const { env } = context;
  const { user } = await requireTelegramUser(env, body);
  const sessionId = cleanIdentifier(body?.sessionId, 80);

  if (!sessionId) {
    throw new AppError(
      "Session ID is required.",
      400,
      "SESSION_ID_REQUIRED"
    );
  }

  const settings = await getAppSettings(env);
  const adsPerSet = Math.max(1, Number(settings.rewards.adsPerSet || 1));
  const reward = Math.max(0, Number(settings.rewards.adSet || 0));
  const limit = Math.max(0, Number(settings.rewards.dailyAdSets || 0));
  const minSecondsBetween = 10;

  const result = await runTransaction(env, async (tx) => {
    const session = await tx.get(`ad_sessions/${sessionId}`);

        if (!session || session.uid !== user.uid) {
      throw new AppError(
        "Ad session is invalid.",
        404,
        "SESSION_NOT_FOUND"
      );
    }

    if (session.rewarded === true) {
      throw new AppError(
        "This ad set has already been rewarded.",
        409,
        "AD_ALREADY_REWARDED"
      );
    }

    if (session.lastCompletedAt) {
      const lastSeconds =
        Math.floor(new Date(session.lastCompletedAt).getTime() / 1000) || 0;

      if (unixSeconds() - lastSeconds < minSecondsBetween) {
        throw new AppError(
          "Please wait a few seconds before the next ad.",
          429,
          "AD_TOO_FAST"
        );
      }
    }

    const today = utcDay();
    const adsToday =
      user.adsDay === today ? Number(user.adSetsToday || 0) : 0;
    const now = utcTimestamp();

    const nextCount = Number(session.completedCount || 0) + 1;

    tx.update(
      `ad_sessions/${sessionId}`,
      {
        lastCompletedAt: now
      },
      {
        exists: true
      }
    );

    tx.increment(`ad_sessions/${sessionId}`, "completedCount", 1);

    if (nextCount < adsPerSet) {
      return {
        rewarded: false,
        step: nextCount,
        total: adsPerSet,
        balance: Number(user.balance || 0),
        adSetsToday: adsToday
      };
    }

    if (limit > 0 && adsToday >= limit) {
      throw new AppError(
        "Daily ad limit reached. Come back tomorrow.",
        429,
        "AD_LIMIT_REACHED"
      );
    }

    tx.update(
      `ad_sessions/${sessionId}`,
      {
        rewarded: true,
        rewardedAt: now
      },
      {
        exists: true
      }
    );

    const txId = transactionId("ad");

    tx.set(
      `transactions/${txId}`,
      {
        uid: user.uid,
        type: "video_ad",
        amount: reward,
        sessionId,
        provider: cleanIdentifier(session.provider, 40),
        createdAt: now
      },
      {
        exists: false
      }
    );

    tx.update(
      `users/${user.uid}`,
      {
        adsDay: today,
        adSetsToday: adsToday + 1,
        lastActiveAt: now,
        lastActiveDay: today
      },
      {
        exists: true
      }
    );
    
    tx.increment(`users/${user.uid}`, "balance", reward);
    tx.increment(`users/${user.uid}`, "totalEarned", reward);

    const dailyPath = `user_daily/${user.uid}_${today}`;
    tx.set(
      dailyPath,
      {
        uid: user.uid,
        day: today,
        lastUpdatedAt: now
      },
      {
        merge: true,
        exists: null
      }
    );
    tx.increment(dailyPath, "ads", 1);

    tx.increment("stats/totals", "totalAds", 1);
    tx.increment("stats/totals", "coinsIssued", reward);
    tx.serverTimestamp("stats/totals", "updatedAt");

    return {
      rewarded: true,
      step: nextCount,
      total: adsPerSet,
      reward,
      balance: Number(user.balance || 0) + reward,
      adSetsToday: adsToday + 1
    };
  });

  return ok(result.result);
}

/* -------------------------------------------------------------------------- */
/* Withdrawal request                                                         */
/* -------------------------------------------------------------------------- */

async function handleWithdrawRequest(context, body) {
  const { env } = context;
  const { user } = await requireTelegramUser(env, body);
  const settings = await getAppSettings(env);

  const method = cleanText(body?.method, 40);
  const wallet = cleanText(body?.wallet, 120);
  const amount = integer(body?.amount, {
    minimum: 1,
    maximum: 10_000_000
  });

  if (!settings.withdrawal.methods.includes(method)) {
    throw new AppError(
      "This withdrawal method is not available.",
      400,
      "METHOD_NOT_ALLOWED"
    );
  }

  if (!wallet || wallet.length < 3) {
    throw new AppError(
      "Enter a valid wallet or account identifier.",
      400,
      "WALLET_INVALID"
    );
  }

  const minimum = Math.max(1, Number(settings.withdrawal.minimum || 1));
  const maximum = Math.max(0, Number(settings.withdrawal.maximum || 0));

  if (amount < minimum) {
    throw new AppError(
      `Minimum withdrawal is ${minimum} coins.`,
      400,
      "AMOUNT_TOO_LOW"
    );
  }

  if (maximum > 0 && amount > maximum) {
    throw new AppError(
      `Maximum withdrawal is ${maximum} coins.`,
      400,
      "AMOUNT_TOO_HIGH"
    );
  }

  const today = utcDay();
  const requiredReferrals = Number(
    settings.withdrawal.requiredReferrals || 0
  );
  const requiredUnlocks = Number(
    settings.withdrawal.requiredUnlocks || 0
  );
  const requiredTasksToday = Number(
    settings.withdrawal.requiredTasksToday || 0
  );

  const result = await runTransaction(env, async (tx) => {
    const fresh = await tx.get(`users/${user.uid}`);

    if (!fresh) {
      throw new AppError(
        "User not found.",
        404,
        "USER_NOT_FOUND"
      );
    }

    if (fresh.blocked === true) {
      throw new AppError(
        "This account is blocked.",
        403,
        "USER_BLOCKED"
      );
    }

    if (Number(fresh.balance || 0) < amount) {
      throw new AppError(
        "You do not have enough coins.",
        400,
        "INSUFFICIENT_COINS"
      );
    }

    if (Number(fresh.referralCount || 0) < requiredReferrals) {
      throw new AppError(
        `You need ${requiredReferrals} qualified referrals.`,
        400,
        "REFERRALS_REQUIRED"
      );
    }

    if (Number(fresh.unlockCount || 0) < requiredUnlocks) {
      throw new AppError(
        `You need ${requiredUnlocks} link unlocks.`,
        400,
        "UNLOCKS_REQUIRED"
      );
    }

    const tasksToday =
      fresh.tasksDay === today ? Number(fresh.tasksToday || 0) : 0;

    if (tasksToday < requiredTasksToday) {
      throw new AppError(
        `Complete ${requiredTasksToday} tasks today first.`,
        400,
        "DAILY_TASKS_REQUIRED"
      );
    }

    const now = utcTimestamp();
    const requestId = transactionId("wd");

    tx.set(
      `withdrawals/${requestId}`,
      {
        uid: user.uid,
        name: fresh.firstName,
        username: fresh.username,
        tgId: fresh.tgId,
        method,
        wallet,
        amount,
        status: "pending",
        adminNote: "",
        createdAt: now,
        updatedAt: now
      },
      {
        exists: false
      }
    );

    const reserveTxId = transactionId("wdres");

    tx.set(
      `transactions/${reserveTxId}`,
      {
        uid: user.uid,
        type: "withdraw_reserve",
        amount: -amount,
        withdrawalId: requestId,
        createdAt: now
      },
      {
        exists: false
      }
    );

    tx.increment(`users/${user.uid}`, "balance", -amount);
    tx.increment(`users/${user.uid}`, "reservedBalance", amount);

    tx.increment("stats/totals", "pendingWithdrawals", 1);
    tx.serverTimestamp("stats/totals", "updatedAt");

    return {
      requestId,
      amount,
      balance: Number(fresh.balance || 0) - amount
    };
  });

  return ok(result.result);
}

/* -------------------------------------------------------------------------- */
/* User-facing data queries                                                   */
/* -------------------------------------------------------------------------- */

async function handleListTransactions(context, body) {
  const { env } = context;
  const { user } = await requireTelegramUser(env, body);
  const limit = integer(body?.limit, {
    minimum: 1,
    maximum: 50,
    fallback: 20
  });

  const rows = await runQuery(env, {
    collection: "transactions",
    where: { field: "uid", op: "EQUAL", value: user.uid },
    limit
  });

  rows.sort(
    (a, b) =>
      new Date(b.createdAt || 0).getTime() -
      new Date(a.createdAt || 0).getTime()
  );

  return ok({
    items: rows
  });
}

async function handleListWithdrawals(context, body) {
  const { env } = context;
  const { user } = await requireTelegramUser(env, body);
  const limit = integer(body?.limit, {
    minimum: 1,
    maximum: 50,
    fallback: 20
  });

  const rows = await runQuery(env, {
    collection: "withdrawals",
    where: { field: "uid", op: "EQUAL", value: user.uid },
    limit
  });

  rows.sort(
    (a, b) =>
      new Date(b.createdAt || 0).getTime() -
      new Date(a.createdAt || 0).getTime()
  );

  return ok({
    items: rows
  });
}

async function handleListReferrals(context, body) {
  const { env } = context;
  const { user } = await requireTelegramUser(env, body);
  const limit = integer(body?.limit, {
    minimum: 1,
    maximum: 50,
    fallback: 20
  });

  const rows = await runQuery(env, {
    collection: "referrals",
    where: { field: "referrerUid", op: "EQUAL", value: user.uid },
    limit
  });

  rows.sort(
    (a, b) =>
      new Date(b.createdAt || 0).getTime() -
      new Date(a.createdAt || 0).getTime()
  );

  return ok({
    items: rows
  });
}

/* -------------------------------------------------------------------------- */
/* Referral release helper                                                    */
/* -------------------------------------------------------------------------- */

async function maybeReleaseReferral(tx, user) {
  if (!user?.referredBy) return;

  const referralPath = `referrals/${user.referredBy}_${user.uid}`;
  const referral = await tx.get(referralPath);

  if (!referral || referral.status !== "pending") return;

  const settings = DEFAULT_SETTINGS;
  const threshold = Number(settings.referralReleaseTasks || 3);
  const qualifying = Number(referral.qualifyingTasks || 0) + 1;

  tx.update(
    referralPath,
    {
      qualifyingTasks: qualifying
    },
    {
      exists: true
    }
  );

  if (qualifying < threshold) return;

  const now = utcTimestamp();
  const reward = Math.max(0, Number(settings.rewards.referral || 0));

  tx.update(
    referralPath,
    {
      status: "released",
      releasedAt: now
    },
    {
      exists: true
    }
  );

  tx.update(
    `users/${user.referredBy}`,
    {
      lastActiveDay: utcDay()
    },
    {
      exists: true
    }
  );

  tx.increment(`users/${user.referredBy}`, "pendingReferralCount", -1);
  tx.increment(`users/${user.referredBy}`, "referralCount", 1);
  tx.increment(`users/${user.referredBy}`, "balance", reward);
  tx.increment(`users/${user.referredBy}`, "totalEarned", reward);

  const txId = transactionId("ref");

  tx.set(
    `transactions/${txId}`,
    {
      uid: user.referredBy,
      type: "referral",
      amount: reward,
      referredUid: user.uid,
      createdAt: now
    },
    {
      exists: false
    }
  );

  tx.increment("stats/totals", "coinsIssued", reward);
  tx.serverTimestamp("stats/totals", "updatedAt");
}

/* -------------------------------------------------------------------------- */
/* Admin actions                                                              */
/* -------------------------------------------------------------------------- */
  "admin.admins.upsert": handleAdminAdminsUpsert,
  "admin.admins.delete": handleAdminAdminsDelete
async function handleAdminMe(context) {
  const { env, request } = context;
  const { admin, firebaseUser } = await authenticateAdminRequest(env, request);

  return ok({
    admin: {
      uid: firebaseUser.uid,
      email: firebaseUser.email,
      role: normalizeAdminRole(admin.role),
      name: admin.name || ""
    }
  });
}

async function handleAdminUpdateSettings(context, body) {
  const { env, request } = context;
  await authenticateAdminRequest(env, request, ["super", "manager"]);

  const docName = cleanIdentifier(body?.doc, 20) || "app";

  if (!["app", "ui"].includes(docName)) {
    throw new AppError(
      "Invalid settings document.",
      400,
      "INVALID_SETTINGS_DOC"
    );
  }

  const incoming = body?.settings;

  if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) {
    throw new AppError(
      "Settings payload is required.",
      400,
      "SETTINGS_REQUIRED"
    );
  }

  await commitWrites(env, (tx) => {
    tx.set(`settings/${docName}`, incoming, {
      merge: true
    });
  });

  const settings = await getAppSettings(env);

  return ok({
    settings,
    doc: docName
  });
}
async function handleAdminWithdrawalDecision(context, body) {
  const { env, request } = context;
  const { admin, firebaseUser } =
    await authenticateAdminRequest(env, request, ["super", "manager"]);

  const requestId = cleanIdentifier(body?.requestId, 100);
  const decision = cleanIdentifier(body?.decision, 20);
  const note = cleanText(body?.note, 500);

  if (!requestId) {
    throw new AppError(
      "requestId is required.",
      400,
      "REQUEST_ID_REQUIRED"
    );
  }

  if (!["approved", "rejected"].includes(decision)) {
    throw new AppError(
      "Decision must be approved or rejected.",
      400,
      "INVALID_DECISION"
    );
  }

  const result = await runTransaction(env, async (tx) => {
    const requestDocument = await tx.get(`withdrawals/${requestId}`);

    if (!requestDocument) {
      throw new AppError(
        "Withdrawal request not found.",
        404,
        "WITHDRAWAL_NOT_FOUND"
      );
    }

    if (requestDocument.status !== "pending") {
      throw new AppError(
        "This request was already reviewed.",
        409,
        "WITHDRAWAL_ALREADY_REVIEWED"
      );
    }

    const now = utcTimestamp();

    tx.update(
      `withdrawals/${requestId}`,
      {
        status: decision,
        adminNote: note,
        reviewedAt: now,
        reviewedBy: firebaseUser.uid,
        updatedAt: now
      },
      {
        exists: true
      }
    );

    if (decision === "rejected") {
      const amount = Number(requestDocument.amount || 0);
      const uid = String(requestDocument.uid);

      const refundTxId = transactionId("wdref");

      tx.set(
        `transactions/${refundTxId}`,
        {
          uid,
          type: "withdraw_refund",
          amount,
          withdrawalId: requestId,
          createdAt: now
        },
        {
          exists: false
        }
      );

      tx.increment(`users/${uid}`, "balance", amount);
      tx.increment(`users/${uid}`, "reservedBalance", -amount);
    }

    tx.increment("stats/totals", "pendingWithdrawals", -1);

    if (decision === "approved") {
      tx.increment("stats/totals", "approvedWithdrawals", 1);
    } else {
      tx.increment("stats/totals", "rejectedWithdrawals", 1);
    }

    tx.serverTimestamp("stats/totals", "updatedAt");

    const logId = transactionId("log");

    tx.set(
      `admin_logs/${logId}`,
      {
        uid: firebaseUser.uid,
        action: "withdrawal_decision",
        targetId: requestId,
        decision,
        note,
        createdAt: now
      },
      {
        exists: false
      }
    );

    return {
      requestId,
      decision,
      targetUid: requestDocument.uid,
      amount: Number(requestDocument.amount || 0)
    };
  });

  await notifyWithdrawalOutcome(env, result.result, note);

  return ok({
    requestId,
    decision
  });
}

async function handleAdminAdjustCoins(context, body) {
  const { env, request } = context;
  const { firebaseUser } =
    await authenticateAdminRequest(env, request, ["super", "manager"]);

  const uid = cleanIdentifier(body?.uid, 150);
  const amount = integer(body?.amount, {
    minimum: -1_000_000,
    maximum: 1_000_000
  });
  const reason = cleanText(body?.reason, 300);

  if (!uid) {
    throw new AppError("uid is required.", 400, "UID_REQUIRED");
  }

  if (!reason) {
    throw new AppError("A reason is required.", 400, "REASON_REQUIRED");
  }

  await runTransaction(env, async (tx) => {
    const current = await tx.get(`users/${uid}`);

    if (!current) {
      throw new AppError(
        "User not found.",
        404,
        "USER_NOT_FOUND"
      );
    }

    const now = utcTimestamp();
    const txId = transactionId("adj");

    tx.set(
      `transactions/${txId}`,
      {
        uid,
        type: "admin_adjust",
        amount,
        reason,
        by: firebaseUser.uid,
        createdAt: now
      },
      {
        exists: false
      }
    );

    tx.increment(`users/${uid}`, "balance", amount);

    if (amount > 0) {
      tx.increment(`users/${uid}`, "totalEarned", amount);
      tx.increment("stats/totals", "coinsIssued", amount);
    }

    tx.serverTimestamp("stats/totals", "updatedAt");

    const logId = transactionId("log");

    tx.set(
      `admin_logs/${logId}`,
      {
        uid: firebaseUser.uid,
        action: "coin_adjust",
        targetId: uid,
        amount,
        note: reason,
        createdAt: now
      },
      {
        exists: false
      }
    );
  });

  return ok({
    uid,
    amount
  });
}

async function handleAdminSetBlocked(context, body) {
  const { env, request } = context;
  const { firebaseUser } =
    await authenticateAdminRequest(env, request, ["super", "manager"]);

  const uid = cleanIdentifier(body?.uid, 150);
  const blocked = Boolean(body?.blocked);

  if (!uid) {
    throw new AppError("uid is required.", 400, "UID_REQUIRED");
  }

  const now = utcTimestamp();

  await commitWrites(env, (tx) => {
    tx.update(
      `users/${uid}`,
      {
        blocked,
        updatedAt: now
      },
      {
        exists: true
      }
    );

    const logId = transactionId("log");

    tx.set(
      `admin_logs/${logId}`,
      {
        uid: firebaseUser.uid,
        action: blocked ? "user_block" : "user_unblock",
        targetId: uid,
        createdAt: now
      },
      {
        exists: false
      }
    );
  });

  return ok({
    uid,
    blocked
  });
}

async function handleAdminUpsertContent(context, body) {
  const { env, request } = context;
  const { firebaseUser } =
    await authenticateAdminRequest(env, request, ["super", "manager"]);

  const collection = cleanIdentifier(body?.collection, 40);

  const allowed = new Set([
    "viral_links",
    "partner_tasks",
    "verification_tasks",
    "video_ads",
    "banners",
    "floaters",
    "milestones",
    "notifications",
    "missions",
    "achievements"
  ]);

  if (!allowed.has(collection)) {
    throw new AppError(
      "This collection cannot be edited through this action.",
      400,
      "COLLECTION_NOT_ALLOWED"
    );
  }

  const data = body?.data;

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new AppError(
      "Document data is required.",
      400,
      "DATA_REQUIRED"
    );
  }

  // The hidden unlock URL never goes into a public document.
  const { unlockUrl: rawUnlockUrl, ...publicData } = data;
  const hasUnlockUrl =
    collection === "viral_links" && typeof rawUnlockUrl === "string";
  const unlockUrl = hasUnlockUrl && rawUnlockUrl ? safeUrl(rawUnlockUrl) : "";

  const rawId = cleanIdentifier(body?.id, 100);
  const documentId = rawId || transactionId("doc");
  const now = utcTimestamp();

  await commitWrites(env, (tx) => {
    tx.set(
      `${collection}/${documentId}`,
      {
        ...publicData,
        updatedAt: now,
        updatedBy: firebaseUser.uid
      },
      {
        merge: true
      }
    );

    if (hasUnlockUrl) {
      tx.set(
        `link_secrets/${documentId}`,
        {
          unlockUrl,
          updatedAt: now
        },
        {
          merge: true
        }
      );
    }

    tx.set(
      `admin_logs/${transactionId("log")}`,
      {
        uid: firebaseUser.uid,
        action: "content_upsert",
        collection,
        targetId: documentId,
        createdAt: now
      },
      {
        exists: false
      }
    );
  });

  return ok({
    id: documentId
  });
}

/* -------------------------------------------------------------------------- */
/* Telegram notifications for withdrawals                                     */
/* -------------------------------------------------------------------------- */

async function notifyWithdrawalOutcome(env, result, note) {
  if (!result?.targetUid) return;

  const user = await getDocument(env, `users/${result.targetUid}`);

  if (!user?.tgId) return;

  const neutralMessage =
    result.decision === "approved"
      ? "Your withdrawal request was approved."
      : "Your withdrawal request was rejected.";

  const virtualNote =
    "Coins are virtual. Approval does not transfer real money.";

  const lines = [
    neutralMessage,
    note ? `Note: ${note}` : null,
    virtualNote
  ].filter(Boolean);

  try {
    await telegramApi(env, "sendMessage", {
      chat_id: Number(user.tgId),
      text: lines.join("\n")
    });
  } catch {
    // Telegram failures must not break the admin action.
  }
}

/* -------------------------------------------------------------------------- */
/* Action router                                                              */
/* -------------------------------------------------------------------------- */

const ACTIONS = {
  bootstrap: handleBootstrap,
  setLanguage: handleSetLanguage,

  taskStart: handleTaskStart,
  taskClaim: handleTaskClaim,
  verify: handleVerify,

  linkUnlock: handleLinkUnlock,

  adStart: handleAdStart,
  adComplete: handleAdComplete,

  withdrawRequest: handleWithdrawRequest,

  listTransactions: handleListTransactions,
  listWithdrawals: handleListWithdrawals,
  listReferrals: handleListReferrals,

  "admin.me": handleAdminMe,
  "admin.settings": handleAdminUpdateSettings,
  "admin.withdrawals.decide": handleAdminWithdrawalDecision,
  "admin.users.adjustCoins": handleAdminAdjustCoins,
  "admin.users.setBlocked": handleAdminSetBlocked,
  "admin.content.upsert": handleAdminUpsertContent,
  "admin.content.delete": handleAdminDeleteContent async function handleAdminAdminsUpsert(context, body) {
  const { env, request } = context;
  const { firebaseUser } =
    await authenticateAdminRequest(env, request, ["super"]);

  const uid = cleanIdentifier(body?.uid, 150);

  if (!uid) {
    throw new AppError(
      "Firebase UID is required.",
      400,
      "UID_REQUIRED"
    );
  }

  const email = cleanText(body?.email, 200);
  const name = cleanText(body?.name, 150);
  const role = normalizeAdminRole(body?.role);
  const tgId = cleanText(body?.tgId, 30).replace(/[^0-9]/g, "");
  const enabled = boolean(body?.enabled, true);
  const now = utcTimestamp();

  await runTransaction(env, async (tx) => {
    const existing = await tx.get(`admins/${uid}`);
    const previousTgId = existing?.tgId ? String(existing.tgId) : "";

    tx.set(
      `admins/${uid}`,
      {
        email,
        name,
        role,
        tgId,
        enabled,
        updatedAt: now,
        createdAt: existing?.createdAt || now
      },
      {
        merge: true
      }
    );

    if (previousTgId && previousTgId !== tgId) {
      tx.delete(`admin_tg/${previousTgId}`);
    }

    if (tgId) {
      tx.set(
        `admin_tg/${tgId}`,
        {
          uid,
          updatedAt: now
        },
        {
          merge: true
        }
      );
    }

    tx.set(
      `admin_logs/${transactionId("log")}`,
      {
        uid: firebaseUser.uid,
        action: "admin_upsert",
        targetId: uid,
        role,
        createdAt: now
      },
      {
        exists: false
      }
    );
  });

  return ok({ uid });
}

async function handleAdminAdminsDelete(context, body) {
  const { env, request } = context;
  const { firebaseUser } =
    await authenticateAdminRequest(env, request, ["super"]);

  const uid = cleanIdentifier(body?.uid, 150);

  if (!uid) {
    throw new AppError("uid is required.", 400, "UID_REQUIRED");
  }

  if (uid === firebaseUser.uid) {
    throw new AppError(
      "You cannot delete your own administrator account.",
      400,
      "CANNOT_DELETE_SELF"
    );
  }

  await runTransaction(env, async (tx) => {
    const existing = await tx.get(`admins/${uid}`);

    tx.delete(`admins/${uid}`);

    if (existing?.tgId) {
      tx.delete(`admin_tg/${existing.tgId}`);
    }

    tx.set(
      `admin_logs/${transactionId("log")}`,
      {
        uid: firebaseUser.uid,
        action: "admin_delete",
        targetId: uid,
        createdAt: utcTimestamp()
      },
      {
        exists: false
      }
    );
  });

  return ok({ uid });
}
};

/*
 * MMS CLUB
 * Shared Workers-runtime helpers.
 *
 * Security rules:
 * - Never log secrets, Telegram initData or Firebase tokens.
 * - Never trust a uid supplied by the browser.
 * - Telegram initData is accepted only after HMAC verification.
 * - Telegram auth_date must not be older than 24 hours.
 */

import {
  AppError,
  getDocument,
  randomId,
  runTransaction
} from "./fs.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const APP_NAME = "MMS CLUB";
export const DEFAULT_LANGUAGE = "en";
export const TELEGRAM_MAX_AGE_SECONDS = 24 * 60 * 60;

export const DEFAULT_SETTINGS = Object.freeze({
  name: "MMS CLUB",
  tagline: "Rewards Hub",
  poweredBy: "APURBA NAYEK",
  coinLabel: "Coins",
  logoUrl: "https://kommodo.ai/i/0SO61SmWnqR2d2ouleko",
  supportUrl: "",
  botUsername: "",
  announcement: "",
  helpText: "",
  defaultLanguage: "en",

  colors: {
    primary: "#ff2d8f",
    accent: "#e8123c",
    gold: "#ffc933",
    background: "#0a0208"
  },

  rewards: {
    referral: 20,
    adSet: 20,
    adsPerSet: 2,
    dailyAdSets: 5
  },

  withdrawal: {
    methods: ["bKash", "Nagad"],
    minimum: 100,
    maximum: 0,
    requiredReferrals: 15,
    requiredUnlocks: 20,
    requiredTasksToday: 30,
    note:
      "Coins are virtual. Approval does not transfer real money."
  },

  referralReleaseTasks: 3,

  layout: {
    showBannerSlider: true,
    showStats: true,
    showSearch: true,
    showFloatingPromos: true,
    tabs: {
      home: true,
      earn: true,
      refer: true,
      profile: true
    }
  }
});

/* -------------------------------------------------------------------------- */
/* Errors and JSON responses                                                  */
/* -------------------------------------------------------------------------- */

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...extraHeaders
    }
  });
}

export function ok(data = {}) {
  return json({
    ok: true,
    ...data
  });
}

export function errorResponse(error) {
  const known = error instanceof AppError;
  const status = known ? error.status : 500;
  const code = known ? error.code : "INTERNAL_ERROR";

  return json(
    {
      ok: false,
      error: {
        code,
        message: known
          ? error.message
          : "The server could not complete this request."
      }
    },
    status
  );
}

export function methodNotAllowed(allowed = ["POST"]) {
  return json(
    {
      ok: false,
      error: {
        code: "METHOD_NOT_ALLOWED",
        message: "This request method is not allowed."
      }
    },
    405,
    {
      allow: allowed.join(", ")
    }
  );
}

export async function readJson(request, maxBytes = 64 * 1024) {
  const contentType = String(
    request.headers.get("content-type") || ""
  ).toLowerCase();

  if (!contentType.includes("application/json")) {
    throw new AppError(
      "Content-Type must be application/json.",
      415,
      "INVALID_CONTENT_TYPE"
    );
  }

  const declaredLength = Number(
    request.headers.get("content-length") || 0
  );

  if (declaredLength > maxBytes) {
    throw new AppError(
      "Request body is too large.",
      413,
      "REQUEST_TOO_LARGE"
    );
  }

  const text = await request.text();

  if (encoder.encode(text).byteLength > maxBytes) {
    throw new AppError(
      "Request body is too large.",
      413,
      "REQUEST_TOO_LARGE"
    );
  }

  if (!text.trim()) {
    throw new AppError(
      "Request body is empty.",
      400,
      "EMPTY_REQUEST"
    );
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new AppError(
      "Request body is not valid JSON.",
      400,
      "INVALID_JSON"
    );
  }
}

/* -------------------------------------------------------------------------- */
/* General helpers                                                            */
/* -------------------------------------------------------------------------- */

export function cleanText(value, maximum = 500) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim()
    .slice(0, maximum);
}

export function cleanIdentifier(value, maximum = 100) {
  return cleanText(value, maximum).replace(/[^a-zA-Z0-9_.:-]/g, "");
}

export function integer(
  value,
  {
    minimum = Number.MIN_SAFE_INTEGER,
    maximum = Number.MAX_SAFE_INTEGER,
    fallback = null
  } = {}
) {
  const number = Number(value);

  if (!Number.isSafeInteger(number)) {
    if (fallback !== null) return fallback;

    throw new AppError(
      "A valid whole number is required.",
      400,
      "INVALID_INTEGER"
    );
  }

  if (number < minimum || number > maximum) {
    throw new AppError(
      `Number must be between ${minimum} and ${maximum}.`,
      400,
      "NUMBER_OUT_OF_RANGE"
    );
  }

  return number;
}

export function boolean(value, fallback = false) {
  if (value === true || value === "true" || value === 1) return true;
  if (value === false || value === "false" || value === 0) return false;
  return fallback;
}

export function safeUrl(value, { allowTelegram = true } = {}) {
  const input = cleanText(value, 2048);

  if (!input) return "";

  let url;

  try {
    url = new URL(input);
  } catch {
    throw new AppError(
      "A valid URL is required.",
      400,
      "INVALID_URL"
    );
  }

  const protocols = ["https:"];

  if (allowTelegram) {
    protocols.push("tg:");
  }

  if (!protocols.includes(url.protocol)) {
    throw new AppError(
      "Only secure HTTPS or Telegram links are allowed.",
      400,
      "UNSAFE_URL"
    );
  }

  return url.toString();
}

export function utcDay(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export function utcTimestamp() {
  return new Date().toISOString();
}

export function unixSeconds() {
  return Math.floor(Date.now() / 1000);
}

export function normalizeLanguage(value) {
  const language = String(value || "")
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];

  if (language === "bn") return "bn";
  if (language === "hi") return "hi";
  return "en";
}

export function telegramUid(telegramId) {
  const id = String(telegramId || "").trim();

  if (!/^\d{1,20}$/.test(id)) {
    throw new AppError(
      "Telegram user ID is invalid.",
      400,
      "INVALID_TELEGRAM_ID"
    );
  }

  return `tg_${id}`;
}

export function transactionId(prefix = "tx") {
  return `${cleanIdentifier(prefix, 20)}_${Date.now()}_${randomId(12)}`;
}

export function completionId(uid, kind, itemId) {
  return [
    cleanIdentifier(uid, 150),
    cleanIdentifier(kind, 40),
    cleanIdentifier(itemId, 150)
  ].join("_");
}

/* -------------------------------------------------------------------------- */
/* Constant-time comparison and cryptography                                  */
/* -------------------------------------------------------------------------- */

function hexToBytes(hex) {
  const value = String(hex || "").toLowerCase();

  if (!/^[0-9a-f]+$/.test(value) || value.length % 2 !== 0) {
    return null;
  }

  const bytes = new Uint8Array(value.length / 2);

  for (let i = 0; i < value.length; i += 2) {
    bytes[i / 2] = Number.parseInt(value.slice(i, i + 2), 16);
  }

  return bytes;
}

function bytesToHex(bytes) {
  return [...bytes]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function constantTimeEqual(left, right) {
  const a =
    left instanceof Uint8Array ? left : encoder.encode(String(left ?? ""));
  const b =
    right instanceof Uint8Array ? right : encoder.encode(String(right ?? ""));

  const length = Math.max(a.length, b.length);
  let difference = a.length ^ b.length;

  for (let i = 0; i < length; i += 1) {
    difference |= (a[i] || 0) ^ (b[i] || 0);
  }

  return difference === 0;
}

async function hmacSha256(key, value) {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    key instanceof Uint8Array ? key : encoder.encode(String(key)),
    {
      name: "HMAC",
      hash: "SHA-256"
    },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign(
    "HMAC",
    cryptoKey,
    value instanceof Uint8Array
      ? value
      : encoder.encode(String(value))
  );

  return new Uint8Array(signature);
}

export async function sha256(value) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(String(value))
  );

  return bytesToHex(new Uint8Array(digest));
}

/* -------------------------------------------------------------------------- */
/* Telegram Mini App initData verification                                    */
/* -------------------------------------------------------------------------- */

export async function verifyTelegramInitData(
  initData,
  botToken,
  {
    maxAgeSeconds = TELEGRAM_MAX_AGE_SECONDS,
    now = unixSeconds()
  } = {}
) {
  const raw = String(initData || "").trim();
  const token = String(botToken || "").trim();

  if (!token) {
    throw new AppError(
      "BOT_TOKEN is missing from the server.",
      500,
      "BOT_TOKEN_MISSING"
    );
  }

  if (!raw) {
    throw new AppError(
      "Telegram initData is missing.",
      401,
      "TELEGRAM_INIT_DATA_MISSING"
    );
  }

  const params = new URLSearchParams(raw);
  const receivedHash = params.get("hash");

  if (!receivedHash) {
    throw new AppError(
      "Telegram initData has no verification hash.",
      401,
      "TELEGRAM_HASH_MISSING"
    );
  }

  const receivedHashBytes = hexToBytes(receivedHash);

  if (!receivedHashBytes) {
    throw new AppError(
      "Telegram verification hash is invalid.",
      401,
      "TELEGRAM_HASH_INVALID"
    );
  }

  params.delete("hash");
  params.delete("signature");

  const dataCheckString = [...params.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

  /*
   * Telegram Mini Apps algorithm:
   * secret_key = HMAC_SHA256("WebAppData", bot_token)
   * calculated_hash = HMAC_SHA256(secret_key, data_check_string)
   */
  const secretKey = await hmacSha256(
    encoder.encode("WebAppData"),
    token
  );

  const calculatedHash = await hmacSha256(
    secretKey,
    dataCheckString
  );

  if (!constantTimeEqual(calculatedHash, receivedHashBytes)) {
    throw new AppError(
      "Telegram verification failed.",
      401,
      "TELEGRAM_HASH_MISMATCH"
    );
  }

  const authDate = Number(params.get("auth_date"));

  if (!Number.isSafeInteger(authDate) || authDate <= 0) {
    throw new AppError(
      "Telegram auth_date is invalid.",
      401,
      "TELEGRAM_AUTH_DATE_INVALID"
    );
  }

  const age = now - authDate;

  if (age < -300) {
    throw new AppError(
      "Telegram authentication time is in the future.",
      401,
      "TELEGRAM_AUTH_DATE_FUTURE"
    );
  }

  if (age > maxAgeSeconds) {
    throw new AppError(
      "Telegram authentication has expired. Reopen the Mini App.",
      401,
      "TELEGRAM_AUTH_EXPIRED"
    );
  }

  let user;

  try {
    user = JSON.parse(params.get("user") || "{}");
  } catch {
    throw new AppError(
      "Telegram user data is invalid.",
      401,
      "TELEGRAM_USER_INVALID"
    );
  }

  if (!user?.id) {
    throw new AppError(
      "Telegram user ID is missing.",
      401,
      "TELEGRAM_USER_MISSING"
    );
  }

  const uid = telegramUid(user.id);

  return {
    uid,
    authDate,
    queryId: cleanText(params.get("query_id"), 200),
    startParam: cleanText(
      params.get("start_param") || params.get("startapp"),
      200
    ),
    chatType: cleanText(params.get("chat_type"), 40),
    chatInstance: cleanText(params.get("chat_instance"), 200),
    user: {
      id: String(user.id),
      firstName: cleanText(user.first_name, 100),
      lastName: cleanText(user.last_name, 100),
      username: cleanText(user.username, 100).replace(/^@/, ""),
      language: normalizeLanguage(user.language_code),
      isPremium: Boolean(user.is_premium),
      photoUrl: safeTelegramPhotoUrl(user.photo_url)
    }
  };
}

function safeTelegramPhotoUrl(value) {
  const input = cleanText(value, 2048);

  if (!input) return "";

  try {
    const url = new URL(input);
    return url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

/* -------------------------------------------------------------------------- */
/* Telegram webhook secret verification                                       */
/* -------------------------------------------------------------------------- */

export function verifyTelegramWebhookSecret(request, expectedSecret) {
  const expected = String(expectedSecret || "");
  const received = String(
    request.headers.get("x-telegram-bot-api-secret-token") || ""
  );

  if (!expected) {
    throw new AppError(
      "TG_WEBHOOK_SECRET is missing from the server.",
      500,
      "WEBHOOK_SECRET_MISSING"
    );
  }

  if (!received || !constantTimeEqual(received, expected)) {
    throw new AppError(
      "Telegram webhook secret is invalid.",
      403,
      "WEBHOOK_SECRET_INVALID"
    );
  }

  return true;
}

/* -------------------------------------------------------------------------- */
/* Start-parameter parsing                                                    */
/* -------------------------------------------------------------------------- */

export function parseStartParameter(value) {
  const start = cleanText(value, 200);

  if (!start) {
    return {
      raw: "",
      referrerTelegramId: "",
      linkId: "",
      fileCode: ""
    };
  }

  const combined = start.match(/^r_(\d{1,20})_l_([a-zA-Z0-9_-]{1,100})$/);

  if (combined) {
    return {
      raw: start,
      referrerTelegramId: combined[1],
      linkId: combined[2],
      fileCode: ""
    };
  }

  const referral = start.match(/^r_(\d{1,20})$/);

  if (referral) {
    return {
      raw: start,
      referrerTelegramId: referral[1],
      linkId: "",
      fileCode: ""
    };
  }

  const link = start.match(/^l_([a-zA-Z0-9_-]{1,100})$/);

  if (link) {
    return {
      raw: start,
      referrerTelegramId: "",
      linkId: link[1],
      fileCode: ""
    };
  }

  if (/^[a-zA-Z0-9_-]{1,100}$/.test(start)) {
    return {
      raw: start,
      referrerTelegramId: "",
      linkId: "",
      fileCode: start
    };
  }

  return {
    raw: "",
    referrerTelegramId: "",
    linkId: "",
    fileCode: ""
  };
}

/* -------------------------------------------------------------------------- */
/* User creation/update and referral registration                             */
/* -------------------------------------------------------------------------- */

export async function upsertTelegramUser(
  env,
  verifiedTelegram,
  startParameter = ""
) {
  const { uid, user } = verifiedTelegram;
  const start = parseStartParameter(startParameter);
  const now = utcTimestamp();
  const today = utcDay();

  const transaction = await runTransaction(env, async (tx) => {
    const current = await tx.get(`users/${uid}`);
    const isNew = !current;

    const baseUser = {
      uid,
      tgId: user.id,
      firstName: user.firstName || "User",
      lastName: user.lastName,
      username: user.username,
      language: user.language,
      photoUrl: user.photoUrl,
      isPremium: user.isPremium,
      lastActiveAt: now,
      lastActiveDay: today
    };

    if (isNew) {
      tx.set(
        `users/${uid}`,
        {
          ...baseUser,
          balance: 0,
          reservedBalance: 0,
          totalEarned: 0,
          referralCount: 0,
          pendingReferralCount: 0,
          unlockCount: 0,
          completedTasks: 0,
          tasksToday: 0,
          tasksDay: today,
          adSetsToday: 0,
          adsDay: today,
          blocked: false,
          createdAt: now,
          referredBy: "",
          referredByTelegramId: ""
        },
        {
          exists: false
        }
      );

      tx.increment("stats/totals", "totalUsers", 1);
      tx.serverTimestamp("stats/totals", "updatedAt");
    } else {
      tx.update(`users/${uid}`, baseUser, {
        exists: true
      });
    }

    let referralCreated = false;

    if (
      isNew &&
      start.referrerTelegramId &&
      start.referrerTelegramId !== user.id
    ) {
      const referrerUid = telegramUid(start.referrerTelegramId);
      const referrer = await tx.get(`users/${referrerUid}`);

      if (referrer && referrer.blocked !== true) {
        const referralDocumentId = `${referrerUid}_${uid}`;

        tx.set(
          `referrals/${referralDocumentId}`,
          {
            uid,
            referredUid: uid,
            referredTelegramId: user.id,
            referrerUid,
            referrerTelegramId: start.referrerTelegramId,
            status: "pending",
            qualifyingTasks: 0,
            createdAt: now,
            releasedAt: null
          },
          {
            exists: false
          }
        );

        tx.update(
          `users/${uid}`,
          {
            referredBy: referrerUid,
            referredByTelegramId: start.referrerTelegramId
          },
          {
            exists: true
          }
        );

        tx.increment(
          `users/${referrerUid}`,
          "pendingReferralCount",
          1
        );

        tx.increment("stats/totals", "totalReferrals", 1);
        tx.serverTimestamp("stats/totals", "updatedAt");

        referralCreated = true;
      }
    }

    return {
      isNew,
      referralCreated
    };
  });

  return transaction.result;
}

/* -------------------------------------------------------------------------- */
/* Settings                                                                   */
/* -------------------------------------------------------------------------- */

function mergeSettings(defaults, stored) {
  if (
    !stored ||
    typeof stored !== "object" ||
    Array.isArray(stored)
  ) {
    return structuredClone(defaults);
  }

  const result = structuredClone(defaults);

  for (const [key, value] of Object.entries(stored)) {
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      result[key] &&
      typeof result[key] === "object" &&
      !Array.isArray(result[key])
    ) {
      result[key] = {
        ...result[key],
        ...value
      };
    } else if (value !== undefined) {
      result[key] = value;
    }
  }

  return result;
}

export async function getAppSettings(env) {
  const stored = await getDocument(env, "settings/app");

  return mergeSettings(DEFAULT_SETTINGS, stored || {});
}

/* -------------------------------------------------------------------------- */
/* IP privacy helper                                                          */
/* -------------------------------------------------------------------------- */

export async function saltedIpHash(env, request) {
  const salt = String(env.IP_SALT || "").trim();

  if (!salt) {
    return "";
  }

  const ip = String(
    request.headers.get("cf-connecting-ip") || ""
  ).trim();

  if (!ip) {
    return "";
  }

  // Raw IP is never returned or stored.
  return sha256(`${salt}:${ip}`);
}

/* -------------------------------------------------------------------------- */
/* Telegram Bot API                                                           */
/* -------------------------------------------------------------------------- */

export async function telegramApi(env, method, payload = {}) {
  const botToken = String(env.BOT_TOKEN || "").trim();

  if (!botToken) {
    throw new AppError(
      "BOT_TOKEN is missing from the server.",
      500,
      "BOT_TOKEN_MISSING"
    );
  }

  const safeMethod = cleanIdentifier(method, 100);

  if (!safeMethod) {
    throw new AppError(
      "Telegram Bot API method is invalid.",
      500,
      "TELEGRAM_METHOD_INVALID"
    );
  }

  let response;

  try {
    response = await fetch(
      `https://api.telegram.org/bot${botToken}/${safeMethod}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json"
        },
        body: JSON.stringify(payload)
      }
    );
  } catch {
    throw new AppError(
      "Telegram Bot API is unreachable.",
      502,
      "TELEGRAM_UNREACHABLE"
    );
  }

  let body;

  try {
    body = await response.json();
  } catch {
    throw new AppError(
      "Telegram returned an invalid response.",
      502,
      "TELEGRAM_INVALID_RESPONSE"
    );
  }

  if (!response.ok || body?.ok !== true) {
    throw new AppError(
      cleanText(
        body?.description || "Telegram request failed.",
        500
      ),
      502,
      "TELEGRAM_API_ERROR"
    );
  }

  return body.result;
}

/* -------------------------------------------------------------------------- */
/* Bot language strings                                                       */
/* -------------------------------------------------------------------------- */

const BOT_TEXTS = Object.freeze({
  welcome: {
    en: "Welcome to MMS CLUB. Open the app to view tasks and virtual rewards.",
    bn: "MMS CLUB-এ স্বাগতম। টাস্ক ও ভার্চুয়াল রিওয়ার্ড দেখতে অ্যাপ খুলুন।",
    hi: "MMS CLUB में आपका स्वागत है। टास्क और वर्चुअल रिवॉर्ड देखने के लिए ऐप खोलें।"
  },

  openApp: {
    en: "Open app",
    bn: "অ্যাপ খুলুন",
    hi: "ऐप खोलें"
  },

  fileNotFound: {
    en: "No file was found for this code.",
    bn: "এই কোডের জন্য কোনো ফাইল পাওয়া যায়নি।",
    hi: "इस कोड के लिए कोई फ़ाइल नहीं मिली।"
  },

  fileFailed: {
    en: "Sorry, the file could not be sent.",
    bn: "দুঃখিত, ফাইলটি পাঠানো যায়নি।",
    hi: "क्षमा करें, फ़ाइल भेजी नहीं जा सकी।"
  },

  completeTasks: {
    en: "Complete the tasks in the app first.",
    bn: "আগে অ্যাপের টাস্কগুলো সম্পূর্ণ করুন।",
    hi: "पहले ऐप में टास्क पूरे करें।"
  },

  adminFileSaved: {
    en: "File saved.",
    bn: "ফাইল সেভ হয়েছে।",
    hi: "फ़ाइल सेव हो गई।"
  }
});

export function botText(key, language = "en") {
  const lang = normalizeLanguage(language);
  return BOT_TEXTS[key]?.[lang] || BOT_TEXTS[key]?.en || key;
}

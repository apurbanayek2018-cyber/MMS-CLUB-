/*
 * MMS CLUB
 * Cloudflare Pages Function: /tg
 *
 * Telegram Bot webhook responsibilities:
 * - Verify X-Telegram-Bot-Api-Secret-Token.
 * - Return HTTP 200 quickly.
 * - Process updates through context.waitUntil().
 * - Handle /start and /start CODE.
 * - Deliver gated files only after the linked item is unlocked.
 * - Auto-register media sent by a recognised administrator.
 *
 * Required secrets:
 * - BOT_TOKEN
 * - TG_WEBHOOK_SECRET
 * - FB_PROJECT_ID
 * - FB_CLIENT_EMAIL
 * - FB_PRIVATE_KEY
 * - FB_API_KEY
 *
 * Optional public variables:
 * - APP_URL
 * - BOT_USERNAME
 */

import {
  AppError,
  commitWrites,
  getDocument,
  runTransaction
} from "../src/fs.js";

import {
  botText,
  cleanIdentifier,
  cleanText,
  errorResponse,
  normalizeLanguage,
  telegramApi,
  telegramUid,
  transactionId,
  utcTimestamp,
  verifyTelegramWebhookSecret
} from "../src/core.js";

/* -------------------------------------------------------------------------- */
/* Webhook entry point                                                        */
/* -------------------------------------------------------------------------- */

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method.toUpperCase() !== "POST") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: {
        allow: "POST",
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store"
      }
    });
  }

  try {
    verifyTelegramWebhookSecret(request, env.TG_WEBHOOK_SECRET);
  } catch (error) {
    return errorResponse(error);
  }

  let update;

  try {
    const contentType = String(
      request.headers.get("content-type") || ""
    ).toLowerCase();

    if (!contentType.includes("application/json")) {
      throw new AppError(
        "Telegram webhook body must be JSON.",
        415,
        "INVALID_CONTENT_TYPE"
      );
    }

    update = await request.json();
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error);
    }

    return errorResponse(
      new AppError(
        "Telegram webhook body is invalid.",
        400,
        "INVALID_TELEGRAM_UPDATE"
      )
    );
  }

  /*
   * Telegram should receive 200 immediately.
   * Work continues through the Pages Function execution context.
   */
  context.waitUntil(
    processUpdate(context, update).catch((error) => {
      return recordWebhookError(env, error, update);
    })
  );

  return new Response("OK", {
    status: 200,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store"
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Update router                                                              */
/* -------------------------------------------------------------------------- */

async function processUpdate(context, update) {
  if (!update || typeof update !== "object") {
    return;
  }

  if (update.message) {
    await processMessage(context, update.message);
    return;
  }

  if (update.edited_message) {
    return;
  }

  if (update.callback_query) {
    await processCallbackQuery(context, update.callback_query);
  }
}

async function processMessage(context, message) {
  const { env } = context;
  const sender = message?.from;

  if (!sender?.id || !message?.chat?.id) {
    return;
  }

  const language = normalizeLanguage(sender.language_code);

  if (containsSupportedMedia(message)) {
    const admin = await getAdminByTelegramId(env, sender.id);

    if (admin) {
      await registerAdminMedia(env, message, admin, language);
      return;
    }
  }

  const command = parseCommand(message.text);

  if (!command) {
    return;
  }

  if (command.name === "start") {
    await handleStartCommand(env, message, command.argument, language);
    return;
  }

  if (command.name === "app") {
    await sendOpenAppMessage(env, message.chat.id, language);
    return;
  }

  if (command.name === "help") {
    await sendHelpMessage(env, message.chat.id, language);
    return;
  }

  // Phase 2 commands are recognised but not exposed in setMyCommands yet.
  if (command.name === "balance") {
    await sendBalance(env, message, language);
    return;
  }

  if (command.name === "referral") {
    await sendReferral(env, message, language);
    return;
  }

  if (command.name === "lang") {
    await sendLanguageHelp(env, message.chat.id, language);
  }
}

/* -------------------------------------------------------------------------- */
/* Commands                                                                   */
/* -------------------------------------------------------------------------- */

function parseCommand(text) {
  const value = cleanText(text, 500);

  if (!value.startsWith("/")) {
    return null;
  }

  const firstSpace = value.indexOf(" ");
  const commandPart =
    firstSpace === -1 ? value : value.slice(0, firstSpace);

  const argument =
    firstSpace === -1 ? "" : value.slice(firstSpace + 1).trim();

  const withoutSlash = commandPart.slice(1);
  const commandName = withoutSlash.split("@")[0].toLowerCase();

  if (!/^[a-z0-9_]{1,40}$/.test(commandName)) {
    return null;
  }

  return {
    name: commandName,
    argument: cleanText(argument, 200)
  };
}

async function handleStartCommand(env, message, argument, language) {
  const code = cleanIdentifier(argument, 100);

  if (!code) {
    await sendOpenAppMessage(env, message.chat.id, language);
    return;
  }

  await deliverFile(env, {
    chatId: message.chat.id,
    telegramId: message.from.id,
    code,
    language
  });
}

async function sendOpenAppMessage(env, chatId, language) {
  const appUrl = await resolveAppUrl(env);

  const payload = {
    chat_id: chatId,
    text: botText("welcome", language)
  };

  if (appUrl) {
    payload.reply_markup = {
      inline_keyboard: [
        [
          {
            text: botText("openApp", language),
            web_app: {
              url: appUrl
            }
          }
        ]
      ]
    };
  }

  await telegramApi(env, "sendMessage", payload);
}

async function sendHelpMessage(env, chatId, language) {
  const messages = {
    en: [
      "MMS CLUB commands:",
      "/start — Open the app",
      "/app — Open the app",
      "/help — Show help",
      "",
      "Coins are virtual. No real-money transfer is provided."
    ].join("\n"),

    bn: [
      "MMS CLUB কমান্ড:",
      "/start — অ্যাপ খুলুন",
      "/app — অ্যাপ খুলুন",
      "/help — সহায়তা দেখুন",
      "",
      "কয়েন ভার্চুয়াল। এখানে বাস্তব টাকা পাঠানো হয় না।"
    ].join("\n"),

    hi: [
      "MMS CLUB कमांड:",
      "/start — ऐप खोलें",
      "/app — ऐप खोलें",
      "/help — सहायता देखें",
      "",
      "कॉइन वर्चुअल हैं। यहाँ वास्तविक पैसे ट्रांसफ़र नहीं किए जाते।"
    ].join("\n")
  };

  await telegramApi(env, "sendMessage", {
    chat_id: chatId,
    text: messages[language] || messages.en
  });
}

async function sendBalance(env, message, language) {
  const uid = telegramUid(message.from.id);
  const user = await getDocument(env, `users/${uid}`);

  if (!user) {
    await sendOpenAppMessage(env, message.chat.id, language);
    return;
  }

  const balance = Number(user.balance || 0);

  const texts = {
    en: `Your virtual balance: ${balance} Coins`,
    bn: `আপনার ভার্চুয়াল ব্যালান্স: ${balance} কয়েন`,
    hi: `आपका वर्चुअल बैलेंस: ${balance} कॉइन`
  };

  await telegramApi(env, "sendMessage", {
    chat_id: message.chat.id,
    text: texts[language] || texts.en
  });
}

async function sendReferral(env, message, language) {
  const botUsername = await resolveBotUsername(env);

  if (!botUsername) {
    const messages = {
      en: "The referral link is not configured yet.",
      bn: "রেফারেল লিংক এখনো কনফিগার করা হয়নি।",
      hi: "रेफ़रल लिंक अभी कॉन्फ़िगर नहीं किया गया है।"
    };

    await telegramApi(env, "sendMessage", {
      chat_id: message.chat.id,
      text: messages[language] || messages.en
    });

    return;
  }

  const referralLink =
    `https://t.me/${botUsername}?startapp=r_${message.from.id}`;

  const messages = {
    en: `Your referral link:\n${referralLink}`,
    bn: `আপনার রেফারেল লিংক:\n${referralLink}`,
    hi: `आपका रेफ़रल लिंक:\n${referralLink}`
  };

  await telegramApi(env, "sendMessage", {
    chat_id: message.chat.id,
    text: messages[language] || messages.en,
    disable_web_page_preview: true
  });
}

async function sendLanguageHelp(env, chatId, language) {
  const messages = {
    en: "Change the language from Profile > Settings inside the app.",
    bn: "অ্যাপের Profile > Settings থেকে ভাষা পরিবর্তন করুন।",
    hi: "ऐप में Profile > Settings से भाषा बदलें।"
  };

  await telegramApi(env, "sendMessage", {
    chat_id: chatId,
    text: messages[language] || messages.en
  });
}

/* -------------------------------------------------------------------------- */
/* File delivery                                                              */
/* -------------------------------------------------------------------------- */

async function deliverFile(
  env,
  {
    chatId,
    telegramId,
    code,
    language
  }
) {
  const file = await getDocument(env, `files/${code}`);

  if (!file || file.enabled === false || !file.fileId) {
    await telegramApi(env, "sendMessage", {
      chat_id: chatId,
      text: botText("fileNotFound", language)
    });

    return;
  }

  if (file.linkId) {
    const uid = telegramUid(telegramId);
    const completionId = `${uid}_link_${cleanIdentifier(file.linkId, 100)}`;

    const completion = await getDocument(
      env,
      `task_completions/${completionId}`
    );

    if (completion?.done !== true) {
      await sendCompleteTasksMessage(env, chatId, language, file.linkId);
      return;
    }
  }

  const method = telegramSendMethod(file.type);
  const mediaField = telegramMediaField(file.type);

  if (!method || !mediaField) {
    await telegramApi(env, "sendMessage", {
      chat_id: chatId,
      text: botText("fileFailed", language)
    });

    return;
  }

  const payload = {
    chat_id: chatId,
    [mediaField]: file.fileId,
    protect_content: file.protectContent === true
  };

  const caption = cleanText(file.caption, 1024);

  if (caption) {
    payload.caption = caption;
  }

  try {
    await telegramApi(env, method, payload);

    await commitWrites(env, (tx) => {
      tx.increment(`files/${code}`, "downloads", 1);
      tx.serverTimestamp(`files/${code}`, "lastDownloadedAt");
    });
  } catch (error) {
    await recordFileDeliveryError(env, {
      error,
      code,
      telegramId
    });

    await telegramApi(env, "sendMessage", {
      chat_id: chatId,
      text: botText("fileFailed", language)
    });
  }
}

async function sendCompleteTasksMessage(
  env,
  chatId,
  language,
  linkId = ""
) {
  const appUrl = await resolveAppUrl(env);
  const payload = {
    chat_id: chatId,
    text: botText("completeTasks", language)
  };

  if (appUrl) {
    const directUrl = new URL(appUrl);

    if (linkId) {
      directUrl.searchParams.set(
        "startapp",
        `l_${cleanIdentifier(linkId, 100)}`
      );
    }

    payload.reply_markup = {
      inline_keyboard: [
        [
          {
            text: botText("openApp", language),
            web_app: {
              url: directUrl.toString()
            }
          }
        ]
      ]
    };
  }

  await telegramApi(env, "sendMessage", payload);
}

function telegramSendMethod(type) {
  const methods = {
    video: "sendVideo",
    document: "sendDocument",
    photo: "sendPhoto",
    animation: "sendAnimation",
    audio: "sendAudio"
  };

  return methods[String(type || "").toLowerCase()] || "";
}

function telegramMediaField(type) {
  const fields = {
    video: "video",
    document: "document",
    photo: "photo",
    animation: "animation",
    audio: "audio"
  };

  return fields[String(type || "").toLowerCase()] || "";
}

/* -------------------------------------------------------------------------- */
/* Admin media auto-registration                                              */
/* -------------------------------------------------------------------------- */

function containsSupportedMedia(message) {
  return Boolean(
    message?.video ||
    message?.document ||
    message?.photo ||
    message?.animation ||
    message?.audio
  );
}

function extractMedia(message) {
  if (message.video?.file_id) {
    return {
      type: "video",
      fileId: message.video.file_id,
      uniqueId: message.video.file_unique_id || "",
      title: message.video.file_name || "Video",
      mimeType: message.video.mime_type || "video/mp4",
      size: Number(message.video.file_size || 0)
    };
  }

  if (message.document?.file_id) {
    return {
      type: "document",
      fileId: message.document.file_id,
      uniqueId: message.document.file_unique_id || "",
      title: message.document.file_name || "Document",
      mimeType:
        message.document.mime_type || "application/octet-stream",
      size: Number(message.document.file_size || 0)
    };
  }

  if (
    Array.isArray(message.photo) &&
    message.photo.length &&
    message.photo[message.photo.length - 1]?.file_id
  ) {
    const photo = message.photo[message.photo.length - 1];

    return {
      type: "photo",
      fileId: photo.file_id,
      uniqueId: photo.file_unique_id || "",
      title: "Photo",
      mimeType: "image/jpeg",
      size: Number(photo.file_size || 0)
    };
  }

  if (message.animation?.file_id) {
    return {
      type: "animation",
      fileId: message.animation.file_id,
      uniqueId: message.animation.file_unique_id || "",
      title: message.animation.file_name || "Animation",
      mimeType: message.animation.mime_type || "image/gif",
      size: Number(message.animation.file_size || 0)
    };
  }

  if (message.audio?.file_id) {
    return {
      type: "audio",
      fileId: message.audio.file_id,
      uniqueId: message.audio.file_unique_id || "",
      title:
        message.audio.title ||
        message.audio.file_name ||
        "Audio",
      mimeType: message.audio.mime_type || "audio/mpeg",
      size: Number(message.audio.file_size || 0)
    };
  }

  return null;
}

async function registerAdminMedia(env, message, admin, language) {
  const media = extractMedia(message);

  if (!media) {
    return;
  }

  const code = await createUniqueFileCode(env);
  const caption = cleanText(message.caption, 1024);
  const title =
    caption.split("\n")[0].slice(0, 120) ||
    cleanText(media.title, 120) ||
    `${media.type} file`;

  const now = utcTimestamp();

  await commitWrites(env, (tx) => {
    tx.set(
      `files/${code}`,
      {
        code,
        title,
        type: media.type,
        fileId: media.fileId,
        fileUniqueId: media.uniqueId,
        mimeType: media.mimeType,
        size: media.size,
        caption,
        linkId: "",
        protectContent: false,
        downloads: 0,
        enabled: true,
        createdAt: now,
        createdBy: admin.id || "",
        createdByTelegramId: String(message.from.id)
      },
      {
        exists: false
      }
    );

    const logId = transactionId("log");

    tx.set(
      `admin_logs/${logId}`,
      {
        uid: admin.id || "",
        action: "bot_file_register",
        targetId: code,
        fileType: media.type,
        createdAt: now
      },
      {
        exists: false
      }
    );
  });

  const botUsername = await resolveBotUsername(env);
  const deepLink = botUsername
    ? `https://t.me/${botUsername}?start=${code}`
    : "";

  const labels = {
    en: {
      saved: "File saved.",
      code: "Code",
      link: "Deep link"
    },
    bn: {
      saved: "ফাইল সেভ হয়েছে।",
      code: "কোড",
      link: "ডিপ লিংক"
    },
    hi: {
      saved: "फ़ाइल सेव हो गई।",
      code: "कोड",
      link: "डीप लिंक"
    }
  };

  const text = labels[language] || labels.en;

  const lines = [
    text.saved,
    `${text.code}: ${code}`,
    deepLink ? `${text.link}: ${deepLink}` : null
  ].filter(Boolean);

  await telegramApi(env, "sendMessage", {
    chat_id: message.chat.id,
    text: lines.join("\n"),
    disable_web_page_preview: true
  });
}

async function createUniqueFileCode(env) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);

    let code = "";

    for (const byte of bytes) {
      code += alphabet[byte % alphabet.length];
    }

    const existing = await getDocument(env, `files/${code}`);

    if (!existing) {
      return code;
    }
  }

  throw new AppError(
    "A unique file code could not be generated.",
    500,
    "FILE_CODE_GENERATION_FAILED"
  );
}

/* -------------------------------------------------------------------------- */
/* Administrator lookup                                                       */
/* -------------------------------------------------------------------------- */

async function getAdminByTelegramId(env, telegramId) {
  /*
   * The admin count is expected to be small.
   * A Firestore structured query is avoided here so the webhook does not
   * depend on a composite index. The stable document option below is checked
   * first: admins/tg_<telegramId>.
   *
   * The setup guide will create the first admin document using Firebase UID,
   * so we also use the admin_tg lookup document maintained by the admin UI.
   */
  const telegramValue = String(telegramId);

  const lookup = await getDocument(
    env,
    `admin_tg/${telegramValue}`
  );

  if (lookup?.uid) {
    const admin = await getDocument(env, `admins/${lookup.uid}`);

    if (
      admin &&
      admin.enabled !== false &&
      String(admin.tgId || "") === telegramValue
    ) {
      return admin;
    }
  }

  /*
   * Compatibility fallback:
   * An optional document admins/tg_<id> may be used if its document ID is
   * intentionally based on Telegram ID.
   */
  const direct = await getDocument(
    env,
    `admins/tg_${telegramValue}`
  );

  if (
    direct &&
    direct.enabled !== false &&
    String(direct.tgId || telegramValue) === telegramValue
  ) {
    return direct;
  }

  return null;
}

/* -------------------------------------------------------------------------- */
/* Callback queries                                                           */
/* -------------------------------------------------------------------------- */

async function processCallbackQuery(context, callback) {
  const { env } = context;

  if (!callback?.id) {
    return;
  }

  // Withdrawal inline approvals are added in Phase 3.
  await telegramApi(env, "answerCallbackQuery", {
    callback_query_id: callback.id,
    text: "Open the MMS CLUB admin panel for this action.",
    show_alert: false
  });
}

/* -------------------------------------------------------------------------- */
/* Public configuration resolution                                            */
/* -------------------------------------------------------------------------- */

async function resolveAppUrl(env) {
  const environmentUrl = cleanText(env.APP_URL, 2048);

  if (environmentUrl) {
    try {
      const parsed = new URL(environmentUrl);

      if (parsed.protocol === "https:") {
        return parsed.toString().replace(/\/+$/, "");
      }
    } catch {
      // Fall through to Firestore settings.
    }
  }

  try {
    const settings = await getDocument(env, "settings/app");
    const stored = cleanText(
      settings?.appUrl || settings?.miniAppUrl,
      2048
    );

    if (!stored) {
      return "";
    }

    const parsed = new URL(stored);

    if (parsed.protocol !== "https:") {
      return "";
    }

    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return "";
  }
}

async function resolveBotUsername(env) {
  const environmentUsername = cleanIdentifier(
    String(env.BOT_USERNAME || "").replace(/^@/, ""),
    100
  );

  if (environmentUsername) {
    return environmentUsername;
  }

  try {
    const settings = await getDocument(env, "settings/app");

    return cleanIdentifier(
      String(settings?.botUsername || "").replace(/^@/, ""),
      100
    );
  } catch {
    return "";
  }
}

/* -------------------------------------------------------------------------- */
/* Error records                                                              */
/* -------------------------------------------------------------------------- */

function safeErrorDetails(error) {
  if (error instanceof AppError) {
    return {
      code: cleanIdentifier(error.code, 100),
      message: cleanText(error.message, 500),
      status: Number(error.status || 500)
    };
  }

  return {
    code: "UNEXPECTED_ERROR",
    message: "An unexpected webhook error occurred.",
    status: 500
  };
}

async function recordWebhookError(env, error, update) {
  const details = safeErrorDetails(error);
  const updateId = String(update?.update_id || "");
  const id = transactionId("tgerr");

  try {
    await commitWrites(env, (tx) => {
      tx.set(
        `error_logs/${id}`,
        {
          source: "telegram_webhook",
          code: details.code,
          message: details.message,
          status: details.status,
          updateId,
          createdAt: utcTimestamp()
        },
        {
          exists: false
        }
      );
    });
  } catch {
    // Never throw from error logging.
  }
}

async function recordFileDeliveryError(
  env,
  {
    error,
    code,
    telegramId
  }
) {
  const details = safeErrorDetails(error);
  const id = transactionId("fileerr");

  try {
    await commitWrites(env, (tx) => {
      tx.set(
        `error_logs/${id}`,
        {
          source: "telegram_file_delivery",
          code: details.code,
          message: details.message,
          status: details.status,
          fileCode: cleanIdentifier(code, 100),
          telegramId: String(telegramId || ""),
          createdAt: utcTimestamp()
        },
        {
          exists: false
        }
      );
    });
  } catch {
    // Never throw from error logging.
  }
}

/*
 * MMS CLUB: frontend effects and platform helpers.
 *
 * This file has no backend secrets.
 * It only handles UI effects, Telegram WebApp helpers and safe browser utilities.
 */

const DEFAULT_LOGO = "https://kommodo.ai/i/0SO61SmWnqR2d2ouleko";

let toastCounter = 0;
let activeConfirmResolve = null;
let activeBackHandlers = [];

/* -------------------------------------------------------------------------- */
/* DOM helpers                                                                */
/* -------------------------------------------------------------------------- */

export function qs(selector, root = document) {
  return root.querySelector(selector);
}

export function qsa(selector, root = document) {
  return [...root.querySelectorAll(selector)];
}

export function show(element) {
  if (element) element.hidden = false;
}

export function hide(element) {
  if (element) element.hidden = true;
}

export function toggle(element, value) {
  if (element) element.hidden = !value;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, Number(value) || 0));
}

export function escapeText(value) {
  return String(value ?? "");
}

export function setText(element, value) {
  if (element) element.textContent = escapeText(value);
}

export function setImage(element, url, fallback = DEFAULT_LOGO) {
  if (!element) return;

  const value = String(url || "").trim();
  element.src = value || fallback;

  element.onerror = () => {
    element.onerror = null;
    element.src = fallback;
  };
}

export function formatNumber(value) {
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 0
  }).format(Number(value || 0));
}

export function formatDate(value, language = "en") {
  if (!value) return "";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "";

  const locale =
    language === "bn" ? "bn-BD" :
    language === "hi" ? "hi-IN" :
    "en-US";

  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

/* -------------------------------------------------------------------------- */
/* Telegram WebApp helpers                                                    */
/* -------------------------------------------------------------------------- */

export function telegramWebApp() {
  try {
    return globalThis.Telegram?.WebApp || null;
  } catch {
    return null;
  }
}

export function isInsideTelegram() {
  const webApp = telegramWebApp();

  return Boolean(
    webApp &&
    String(webApp.initData || "").trim() &&
    webApp.initDataUnsafe?.user?.id
  );
}

export function getTelegramInitData() {
  return String(telegramWebApp()?.initData || "");
}

export function getTelegramUser() {
  return telegramWebApp()?.initDataUnsafe?.user || null;
}

export function getStartParamFromTelegram() {
  const webApp = telegramWebApp();

  return String(
    webApp?.initDataUnsafe?.start_param ||
    webApp?.initDataUnsafe?.startapp ||
    ""
  );
}

export function getStartParamFromUrl() {
  try {
    const url = new URL(globalThis.location.href);

    return String(
      url.searchParams.get("startapp") ||
      url.searchParams.get("start_param") ||
      url.searchParams.get("tgWebAppStartParam") ||
      ""
    );
  } catch {
    return "";
  }
}

export function getStartParam() {
  return getStartParamFromTelegram() || getStartParamFromUrl();
}

export function initTelegramShell() {
  const webApp = telegramWebApp();

  if (!webApp) return null;

  try {
    webApp.ready();
  } catch {
    // Older Telegram clients can ignore this.
  }

  try {
    webApp.expand();
  } catch {
    // Expand is not always available.
  }

  setTelegramThemeColors();

  try {
    webApp.onEvent("themeChanged", setTelegramThemeColors);
  } catch {
    // Ignore unsupported client versions.
  }

  return webApp;
}

export function setTelegramThemeColors() {
  const webApp = telegramWebApp();

  if (!webApp) return;

  try {
    webApp.setHeaderColor("#0a0208");
    webApp.setBackgroundColor("#0a0208");
  } catch {
    // Some clients do not allow manual theme updates.
  }
}

export function requestTelegramWriteAccessOnce() {
  const webApp = telegramWebApp();

  if (!webApp || typeof webApp.requestWriteAccess !== "function") {
    return Promise.resolve(false);
  }

  const key = "mms-club-write-access-requested";

  try {
    if (localStorage.getItem(key) === "1") {
      return Promise.resolve(false);
    }
  } catch {
    // Continue without localStorage.
  }

  return new Promise((resolve) => {
    try {
      webApp.requestWriteAccess((accepted) => {
        try {
          localStorage.setItem(key, "1");
        } catch {
          // Ignore.
        }

        resolve(Boolean(accepted));
      });
    } catch {
      resolve(false);
    }
  });
}

export function hapticImpact(style = "light") {
  try {
    telegramWebApp()?.HapticFeedback?.impactOccurred(style);
  } catch {
    // Haptics are optional.
  }
}

export function hapticNotify(type = "success") {
  try {
    telegramWebApp()?.HapticFeedback?.notificationOccurred(type);
  } catch {
    // Haptics are optional.
  }
}

export function hapticSelection() {
  try {
    telegramWebApp()?.HapticFeedback?.selectionChanged();
  } catch {
    // Haptics are optional.
  }
}

export function openExternalLink(rawUrl) {
  const input = String(rawUrl || "").trim();

  if (!input) return false;

  let url;

  try {
    url = new URL(input);
  } catch {
    return false;
  }

  const webApp = telegramWebApp();

  try {
    if (
      url.protocol === "tg:" ||
      url.hostname === "t.me" ||
      url.hostname.endsWith(".t.me")
    ) {
      if (webApp?.openTelegramLink && url.protocol !== "tg:") {
        webApp.openTelegramLink(url.toString());
        return true;
      }

      globalThis.location.href = url.toString();
      return true;
    }

    if (url.protocol === "https:") {
      if (webApp?.openLink) {
        webApp.openLink(url.toString(), {
          try_instant_view: false
        });
      } else {
        globalThis.open(url.toString(), "_blank", "noopener,noreferrer");
      }

      return true;
    }
  } catch {
    return false;
  }

  return false;
}

/* -------------------------------------------------------------------------- */
/* Telegram BackButton                                                        */
/* -------------------------------------------------------------------------- */

export function pushBackHandler(handler) {
  if (typeof handler !== "function") {
    throw new TypeError("Back handler must be a function.");
  }

  activeBackHandlers.push(handler);
  updateTelegramBackButton();

  return () => {
    activeBackHandlers = activeBackHandlers.filter((item) => item !== handler);
    updateTelegramBackButton();
  };
}

export function clearBackHandlers() {
  activeBackHandlers = [];
  updateTelegramBackButton();
}

function updateTelegramBackButton() {
  const webApp = telegramWebApp();
  const backButton = webApp?.BackButton;

  if (!backButton) return;

  try {
    if (activeBackHandlers.length) {
      backButton.show();
    } else {
      backButton.hide();
    }
  } catch {
    // Ignore unsupported clients.
  }
}

export function initBackButton() {
  const webApp = telegramWebApp();

  if (!webApp || typeof webApp.onEvent !== "function") return;

  try {
    webApp.onEvent("backButtonClicked", () => {
      const handler = activeBackHandlers.at(-1);

      if (handler) {
        handler();
      }
    });
  } catch {
    // Ignore unsupported clients.
  }
}

/* -------------------------------------------------------------------------- */
/* Toasts                                                                     */
/* -------------------------------------------------------------------------- */

export function toast(message, type = "info", options = {}) {
  const region = qs("#toast-region");

  if (!region) {
    return null;
  }

  const id = `toast-${Date.now()}-${toastCounter += 1}`;
  const item = document.createElement("div");

  item.id = id;
  item.className = `toast ${type || "info"}`;
  item.setAttribute("role", type === "error" ? "alert" : "status");
  item.textContent = String(message || "");

  region.append(item);

  const duration = Number(options.duration || (type === "error" ? 5200 : 3200));

  const remove = () => {
    item.style.opacity = "0";
    item.style.transform = "translateY(12px) scale(0.98)";

    setTimeout(() => {
      item.remove();
    }, 180);
  };

  const timer = setTimeout(remove, duration);

  item.addEventListener("click", () => {
    clearTimeout(timer);
    remove();
  });

  return {
    id,
    remove
  };
}

/* -------------------------------------------------------------------------- */
/* Splash progress                                                            */
/* -------------------------------------------------------------------------- */

export function createSplashParticles(count = 28) {
  const container = qs("#splash-particles");

  if (!container || container.dataset.ready === "1") return;

  container.dataset.ready = "1";

  for (let index = 0; index < count; index += 1) {
    const particle = document.createElement("span");

    particle.className = "particle";
    particle.style.left = `${Math.random() * 100}%`;
    particle.style.top = `${Math.random() * 100}%`;
    particle.style.animationDelay = `${Math.random() * 4}s`;
    particle.style.animationDuration = `${3.4 + Math.random() * 3.4}s`;
    particle.style.opacity = String(0.32 + Math.random() * 0.58);
    particle.style.transform = `scale(${0.55 + Math.random() * 1.15})`;

    container.append(particle);
  }
}

export function setSplashProgress(percent, label = "") {
  const progress = clamp(percent, 0, 100);
  const ring = qs("#progress-ring-value");
  const percentElement = qs("#loading-percent");
  const status = qs("#loading-status span");

  if (ring) {
    const circumference = 452.39;
    const offset = circumference - (circumference * progress) / 100;
    ring.style.strokeDashoffset = String(offset);
  }

  if (percentElement) {
    percentElement.textContent = `${Math.round(progress)}%`;
  }

  if (label && status) {
    status.textContent = label;
  }
}

export function showSplashError(message) {
  const wrapper = qs("#splash-error");
  const messageElement = qs("#splash-error-message");

  setText(messageElement, message);
  show(wrapper);
  hapticNotify("error");
}

export function hideSplashError() {
  hide(qs("#splash-error"));
}

export async function enterAppFromSplash() {
  const splash = qs("#splash-screen");

  if (!splash) return;

  splash.classList.add("exiting");
  await sleep(540);
  hide(splash);
}

/* -------------------------------------------------------------------------- */
/* Click effects, ripple and spotlight cards                                  */
/* -------------------------------------------------------------------------- */

export function clickBurst(x, y) {
  const layer = qs("#effects-layer");

  if (!layer) return;

  const burst = document.createElement("span");

  burst.className = "click-burst";
  burst.style.left = `${x}px`;
  burst.style.top = `${y}px`;

  layer.append(burst);
  setTimeout(() => burst.remove(), 620);
}

function addRipple(button, event) {
  if (!button || button.dataset.noRipple === "1") return;

  const rect = button.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height) * 1.3;
  const ripple = document.createElement("span");

  ripple.style.position = "absolute";
  ripple.style.left = `${event.clientX - rect.left - size / 2}px`;
  ripple.style.top = `${event.clientY - rect.top - size / 2}px`;
  ripple.style.width = `${size}px`;
  ripple.style.height = `${size}px`;
  ripple.style.borderRadius = "999px";
  ripple.style.pointerEvents = "none";
  ripple.style.background = "rgba(255,255,255,0.28)";
  ripple.style.transform = "scale(0)";
  ripple.style.opacity = "1";
  ripple.style.transition = "transform 520ms ease, opacity 520ms ease";

  const computed = getComputedStyle(button);

  if (computed.position === "static") {
    button.style.position = "relative";
  }

  button.style.overflow = "hidden";
  button.append(ripple);

  requestAnimationFrame(() => {
    ripple.style.transform = "scale(1)";
    ripple.style.opacity = "0";
  });

  setTimeout(() => ripple.remove(), 560);
}

export function initClickEffects(root = document) {
  root.addEventListener("pointerdown", (event) => {
    const target = event.target.closest(
      "button, .button, .link-card, .banner-slide, .floater, .settings-link"
    );

    if (!target) return;

    clickBurst(event.clientX, event.clientY);
    addRipple(target, event);
    hapticImpact("light");
  }, {
    passive: true
  });
}

export function initSpotlightCards(root = document) {
  const cards = qsa(".spotlight-card", root);

  for (const card of cards) {
    if (card.dataset.spotlightReady === "1") continue;

    card.dataset.spotlightReady = "1";

    card.addEventListener("pointermove", (event) => {
      const rect = card.getBoundingClientRect();
      const x = ((event.clientX - rect.left) / rect.width) * 100;
      const y = ((event.clientY - rect.top) / rect.height) * 100;

      card.style.setProperty("--spot-x", `${x}%`);
      card.style.setProperty("--spot-y", `${y}%`);
      card.style.setProperty("--spot-opacity", "1");
    }, {
      passive: true
    });

    card.addEventListener("pointerleave", () => {
      card.style.setProperty("--spot-opacity", "0.5");
    });
  }
}

/* -------------------------------------------------------------------------- */
/* Confetti                                                                   */
/* -------------------------------------------------------------------------- */

export function confettiBurst(origin = null, count = 36) {
  const layer = qs("#effects-layer");

  if (!layer) return;

  const rect = origin?.getBoundingClientRect?.();
  const startX = rect ? rect.left + rect.width / 2 : globalThis.innerWidth / 2;
  const startY = rect ? rect.top + rect.height / 2 : globalThis.innerHeight * 0.36;
  const colors = ["#ff2d8f", "#e8123c", "#ffc933", "#31d78f", "#62b6ff"];

  for (let index = 0; index < count; index += 1) {
    const piece = document.createElement("span");
    const dx = (Math.random() - 0.5) * 220;

    piece.className = "confetti";
    piece.style.left = `${startX + (Math.random() - 0.5) * 18}px`;
    piece.style.top = `${startY + (Math.random() - 0.5) * 10}px`;
    piece.style.background = colors[index % colors.length];
    piece.style.setProperty("--dx", `${dx}px`);
    piece.style.animationDelay = `${Math.random() * 120}ms`;

    layer.append(piece);
    setTimeout(() => piece.remove(), 1150);
  }

  hapticNotify("success");
}

/* -------------------------------------------------------------------------- */
/* Count animation and progress helpers                                       */
/* -------------------------------------------------------------------------- */

export function animateNumber(element, toValue, options = {}) {
  if (!element) return;

  const duration = Number(options.duration || 620);
  const fromValue = Number(
    String(element.textContent || "0").replace(/[^\d.-]/g, "")
  ) || 0;

  const to = Number(toValue || 0);
  const start = performance.now();

  const step = (time) => {
    const progress = clamp((time - start) / duration, 0, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    const value = Math.round(fromValue + (to - fromValue) * eased);

    element.textContent = formatNumber(value);

    if (progress < 1) {
      requestAnimationFrame(step);
    }
  };

  requestAnimationFrame(step);
}

export function setProgressFill(element, current, target) {
  if (!element) return;

  const maximum = Math.max(1, Number(target || 1));
  const percent = clamp((Number(current || 0) / maximum) * 100, 0, 100);

  element.style.width = `${percent}%`;
}

/* -------------------------------------------------------------------------- */
/* Button state                                                               */
/* -------------------------------------------------------------------------- */

export function setButtonBusy(button, busy, label = "") {
  if (!button) return;

  if (busy) {
    if (!button.dataset.originalText) {
      button.dataset.originalText = button.textContent;
    }

    button.disabled = true;

    if (label) {
      button.textContent = label;
    }

    button.setAttribute("aria-busy", "true");
  } else {
    button.disabled = false;
    button.removeAttribute("aria-busy");

    if (button.dataset.originalText) {
      button.textContent = button.dataset.originalText;
      delete button.dataset.originalText;
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Clipboard                                                                  */
/* -------------------------------------------------------------------------- */

export async function copyText(value) {
  const text = String(value || "");

  if (!text) return false;

  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      hapticNotify("success");
      return true;
    }
  } catch {
    // Fallback below.
  }

  try {
    const textarea = document.createElement("textarea");

    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.left = "-9999px";
    textarea.style.top = "0";

    document.body.append(textarea);
    textarea.select();

    const ok = document.execCommand("copy");
    textarea.remove();

    if (ok) {
      hapticNotify("success");
    }

    return ok;
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/* Confirmation dialog                                                        */
/* -------------------------------------------------------------------------- */

export function confirmDialog({
  title = "Confirm",
  message = "",
  confirmText = "Confirm",
  cancelText = "Cancel"
} = {}) {
  const overlay = qs("#confirmation-overlay");
  const titleElement = qs("#confirmation-title");
  const messageElement = qs("#confirmation-message");
  const accept = qs("#confirmation-accept");
  const cancel = qs("#confirmation-cancel");

  if (!overlay || !accept || !cancel) {
    return Promise.resolve(globalThis.confirm(message || title));
  }

  if (activeConfirmResolve) {
    activeConfirmResolve(false);
    activeConfirmResolve = null;
  }

  setText(titleElement, title);
  setText(messageElement, message);
  setText(accept, confirmText);
  setText(cancel, cancelText);

  show(overlay);
  hapticImpact("medium");

  return new Promise((resolve) => {
    activeConfirmResolve = resolve;

    const cleanup = (value) => {
      hide(overlay);

      accept.removeEventListener("click", acceptHandler);
      cancel.removeEventListener("click", cancelHandler);
      overlay.removeEventListener("click", overlayHandler);
      document.removeEventListener("keydown", keyHandler);

      activeConfirmResolve = null;
      resolve(value);
    };

    const acceptHandler = () => cleanup(true);
    const cancelHandler = () => cleanup(false);

    const overlayHandler = (event) => {
      if (event.target === overlay) {
        cleanup(false);
      }
    };

    const keyHandler = (event) => {
      if (event.key === "Escape") {
        cleanup(false);
      }
    };

    accept.addEventListener("click", acceptHandler);
    cancel.addEventListener("click", cancelHandler);
    overlay.addEventListener("click", overlayHandler);
    document.addEventListener("keydown", keyHandler);
  });
}

/* -------------------------------------------------------------------------- */
/* Offline banner                                                             */
/* -------------------------------------------------------------------------- */

export function initOfflineBanner({
  offlineText = "",
  onlineText = ""
} = {}) {
  const banner = qs("#offline-banner");

  if (!banner) return;

  const update = () => {
    if (navigator.onLine) {
      hide(banner);

      if (onlineText && banner.dataset.wasOffline === "1") {
        toast(onlineText, "success", {
          duration: 1800
        });
      }

      banner.dataset.wasOffline = "0";
    } else {
      show(banner);
      banner.dataset.wasOffline = "1";

      if (offlineText) {
        const text = banner.querySelector("[data-i18n='offlineMessage']");

        if (text) text.textContent = offlineText;
      }
    }
  };

  globalThis.addEventListener("online", update);
  globalThis.addEventListener("offline", update);

  update();
}

/* -------------------------------------------------------------------------- */
/* Sheets and overlays                                                        */
/* -------------------------------------------------------------------------- */

export function openOverlay(overlay, onBack = null) {
  if (!overlay) return () => {};

  show(overlay);
  document.documentElement.style.overflow = "hidden";
  hapticImpact("medium");

  const removeBackHandler = pushBackHandler(() => {
    closeOverlay(overlay);
  });

  const outsideClick = (event) => {
    if (event.target === overlay) {
      closeOverlay(overlay);
    }
  };

  overlay.addEventListener("click", outsideClick);

  if (typeof onBack === "function") {
    onBack();
  }

  return () => {
    overlay.removeEventListener("click", outsideClick);
    removeBackHandler();
  };
}

export function closeOverlay(overlay) {
  if (!overlay) return;

  hide(overlay);
  document.documentElement.style.overflow = "";
  activeBackHandlers.pop();
  updateTelegramBackButton();
}

/* -------------------------------------------------------------------------- */
/* Floating promo positioning                                                 */
/* -------------------------------------------------------------------------- */

export function placeFloater(element, position = "bottom-right", index = 0) {
  if (!element) return;

  const offset = 88 + index * 76;
  const sideOffset = 14;

  element.style.left = "";
  element.style.right = "";
  element.style.top = "";
  element.style.bottom = "";

  const value = String(position || "bottom-right").toLowerCase();

  if (value === "bottom-left") {
    element.style.left = `${sideOffset}px`;
    element.style.bottom = `calc(${offset}px + env(safe-area-inset-bottom, 0px))`;
    return;
  }

  if (value === "middle-right") {
    element.style.right = `${sideOffset}px`;
    element.style.top = `calc(50% + ${index * 76}px)`;
    element.style.transform = "translateY(-50%)";
    return;
  }

  if (value === "middle-left") {
    element.style.left = `${sideOffset}px`;
    element.style.top = `calc(50% + ${index * 76}px)`;
    element.style.transform = "translateY(-50%)";
    return;
  }

  element.style.right = `${sideOffset}px`;
  element.style.bottom = `calc(${offset}px + env(safe-area-inset-bottom, 0px))`;
}

/* -------------------------------------------------------------------------- */
/* Auto init                                                                  */
/* -------------------------------------------------------------------------- */

export function initFx() {
  createSplashParticles();
  initTelegramShell();
  initBackButton();
  initClickEffects(document);
  initSpotlightCards(document);
}

/*
 * Do not auto-run on import.
 * app.js calls initFx() after it has attached its own event handlers.
 */

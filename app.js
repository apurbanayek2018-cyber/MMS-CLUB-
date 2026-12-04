/*
 * MMS CLUB: user app entry point.
 *
 * Responsibilities:
 * - Telegram login via /api action "bootstrap", then Firebase custom-token sign-in.
 * - Realtime reads through the Firebase Web SDK (onSnapshot).
 * - All money/state-changing actions go through POST /api.
 * - Render Home, Earn, Refer, Profile tabs.
 * - Rewarded ad flow with a postback-first, client-callback-fallback rule.
 */

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";

import {
  getAuth,
  signInWithCustomToken,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

import {
  getFirestore,
  doc,
  onSnapshot,
  collection,
  query,
  where,
  limit as fsLimit
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

import { firebaseConfig, API, BRAND } from "/firebase-config.js";

import {
  t,
  getLanguage,
  setLanguage,
  applyTranslations,
  setTextOverrides,
  onLanguageChange,
  restoreTelegramLanguage
} from "/i18n.js";

import {
  qs,
  qsa,
  show,
  hide,
  toggle,
  sleep,
  clamp,
  setText,
  setImage,
  formatNumber,
  formatDate,
  isInsideTelegram,
  getTelegramInitData,
  getTelegramUser,
  getStartParam,
  initFx,
  setSplashProgress,
  showSplashError,
  hideSplashError,
  enterAppFromSplash,
  toast,
  confettiBurst,
  animateNumber,
  setProgressFill,
  setButtonBusy,
  copyText,
  confirmDialog,
  initOfflineBanner,
  openOverlay,
  closeOverlay,
  openExternalLink,
  placeFloater,
  hapticNotify,
  hapticImpact,
  requestTelegramWriteAccessOnce
} from "/fx.js";

/* -------------------------------------------------------------------------- */
/* Firebase                                                                   */
/* -------------------------------------------------------------------------- */

const firebaseApp = initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);
const db = getFirestore(firebaseApp);

/* -------------------------------------------------------------------------- */
/* State                                                                      */
/* -------------------------------------------------------------------------- */

const state = {
  initData: "",
  uid: "",
  user: null,
  settings: null,
  banners: [],
  floaters: [],
  links: [],
  partnerTasks: [],
  verificationTasks: [],
  milestones: [],
  notifications: [],
  withdrawals: [],
  referrals: [],
  taskCompletions: new Map(),
  videoAds: [],
  bannerIndex: 0,
  bannerTimer: null,
  linkSort: "trending",
  linkQuery: "",
  activeTab: "home",
  activeLink: null,
  activeVerification: null,
  adBusy: false,
  loggedIn: false
};

const unsubscribers = [];

/* -------------------------------------------------------------------------- */
/* API helper                                                                 */
/* -------------------------------------------------------------------------- */

async function callApi(action, payload = {}) {
  let response;

  try {
    response = await fetch(API, {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        action,
        initData: state.initData,
        startParam: getStartParam(),
        ...payload
      })
    });
  } catch {
    throw new ApiError(t("serverUnreachable"), "NETWORK_ERROR");
  }

  let body;

  try {
    body = await response.json();
  } catch {
    throw new ApiError(t("requestFailed"), "INVALID_RESPONSE");
  }

  if (!response.ok || body?.ok !== true) {
    const code = body?.error?.code || "REQUEST_FAILED";
    const message = body?.error?.message || t("requestFailed");
    throw new ApiError(message, code);
  }

  return body;
}

class ApiError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

/* -------------------------------------------------------------------------- */
/* Login and bootstrap                                                        */
/* -------------------------------------------------------------------------- */

async function main() {
  initFx();
  applyTranslations(document);
  await restoreTelegramLanguage();
  initOfflineBanner({
    offlineText: t("offlineMessage"),
    onlineText: t("onlineAgain")
  });

  if (!isInsideTelegram()) {
    hide(qs("#splash-screen"));
    show(qs("#outside-telegram"));
    return;
  }

  setSplashProgress(8, t("loginChecking"));
  state.initData = getTelegramInitData();

  const telegramUser = getTelegramUser();

  if (telegramUser) {
    setImage(qs("#welcome-avatar"), telegramUser.photo_url, BRAND.logoUrl);
    setImage(qs("#splash-logo"), BRAND.logoUrl, BRAND.logoUrl);
  }

  await runLoginSequence();
}

async function runLoginSequence() {
  hideSplashError();
  setSplashProgress(20, t("loginSigningIn"));

  let bootstrap;

  try {
    bootstrap = await callApi("bootstrap", {});
  } catch (error) {
    handleLoginFailure(error);
    return;
  }

  setSplashProgress(55, t("loadingContent"));

  applySettings(bootstrap.settings);
  state.uid = bootstrap.user.uid;
  state.user = bootstrap.user;
  state.banners = bootstrap.banners || [];
  state.floaters = bootstrap.floaters || [];
  state.links = bootstrap.links || [];
  state.partnerTasks = bootstrap.partnerTasks || [];
  state.verificationTasks = bootstrap.verificationTasks || [];
  state.milestones = bootstrap.milestones || [];
  state.notifications = bootstrap.notifications || [];

  try {
    await signInWithCustomToken(auth, bootstrap.customToken);
  } catch {
    handleLoginFailure(
      new ApiError(t("sessionExpired"), "FIREBASE_SIGN_IN_FAILED")
    );
    return;
  }

  setSplashProgress(85, t("ready"));

  onAuthStateChanged(auth, (firebaseUser) => {
    if (firebaseUser && !state.loggedIn) {
      state.loggedIn = true;
      attachRealtimeListeners();
      finishLogin(bootstrap.user);
    }
  });

  requestTelegramWriteAccessOnce();
}

function handleLoginFailure(error) {
  const known = error instanceof ApiError;
  const message = known ? error.message : t("requestFailed");

  if (known && error.code === "USER_BLOCKED") {
    showSplashError(t("accountBlocked"));
  } else {
    showSplashError(message);
  }

  const retryButton = qs("#retry-login-button");

  if (retryButton) {
    retryButton.onclick = () => runLoginSequence();
  }
}

function finishLogin(user) {
  setSplashProgress(100, t("ready"));

  const nameElement = qs("#welcome-name");
  setText(nameElement, t("welcomeName", { name: user.firstName || t("user") }));

  show(qs("#welcome-card"));

  const enterButton = qs("#enter-app-button");

  enterButton.onclick = async () => {
    await enterAppFromSplash();
    show(qs("#app-shell"));
    renderAll();
    hapticNotify("success");
  };
}

/* -------------------------------------------------------------------------- */
/* Settings application                                                       */
/* -------------------------------------------------------------------------- */

function applySettings(settings) {
  if (!settings) return;

  state.settings = settings;

  const root = document.documentElement;
  const colors = settings.colors || {};

  if (colors.primary) root.style.setProperty("--primary", colors.primary);
  if (colors.accent) root.style.setProperty("--accent", colors.accent);
  if (colors.gold) root.style.setProperty("--gold", colors.gold);
  if (colors.background) root.style.setProperty("--bg", colors.background);

  document.title = settings.name || BRAND.name;

  for (const element of qsa("#coin-label, #ad-coin-label, #profile-coin-label")) {
    setText(element, settings.coinLabel || t("coins"));
  }

  const supportLink = qs("#support-link");

  if (supportLink) {
    const url = String(settings.supportUrl || "").trim();
    supportLink.dataset.url = url;
    supportLink.href = url || "#";
  }

  const announcementCard = qs("#announcement-card");
  const announcementText = qs("#announcement-text");

  if (settings.announcement && String(settings.announcement).trim()) {
    setText(announcementText, settings.announcement);
    show(announcementCard);
  } else {
    hide(announcementCard);
  }

  toggle(qs("#banner-section"), settings.layout?.showBannerSlider !== false);
  toggle(qs("#home-stats"), settings.layout?.showStats !== false);
  toggle(qs(".content-toolbar"), settings.layout?.showSearch !== false);
  toggle(qs("#floating-promos"), settings.layout?.showFloatingPromos !== false);

  renderWithdrawalMethods();
  renderWithdrawalLimits();
}

/* -------------------------------------------------------------------------- */
/* Realtime listeners                                                         */
/* -------------------------------------------------------------------------- */

function attachRealtimeListeners() {
  for (const unsubscribe of unsubscribers) {
    try {
      unsubscribe();
    } catch {
      // Ignore cleanup errors.
    }
  }

  unsubscribers.length = 0;

  const watch = (ref, onNext) => {
    const unsubscribe = onSnapshot(
      ref,
      onNext,
      () => {
        // Transient Firestore errors do not need user-facing noise.
      }
    );

    unsubscribers.push(unsubscribe);
  };

  watch(doc(db, "users", state.uid), (snapshot) => {
    if (!snapshot.exists()) return;

    state.user = {
      uid: state.uid,
      ...state.user,
      ...snapshot.data()
    };

    renderHero();
    renderStats();
    renderProfile();
    renderWithdrawalRequirements();
  });

  watch(doc(db, "settings", "app"), (snapshot) => {
    if (!snapshot.exists()) return;
    applySettings({
      ...state.settings,
      ...snapshot.data()
    });
  });

  watch(doc(db, "settings", "ui"), (snapshot) => {
    if (!snapshot.exists()) return;
    setTextOverrides(snapshot.data()?.texts || {});
  });

  watch(
    collectionQuery("banners", "enabled", true, 20),
    (snapshot) => {
      state.banners = snapshotRows(snapshot).slice(0, 4);
      renderBanners();
    }
  );

  watch(
    collectionQuery("floaters", "enabled", true, 20),
    (snapshot) => {
      state.floaters = snapshotRows(snapshot);
      renderFloaters();
    }
  );

  watch(
    collectionQuery("viral_links", "enabled", true, 300),
    (snapshot) => {
      state.links = snapshotRows(snapshot);
      renderLinks();
    }
  );

  watch(
    collectionQuery("partner_tasks", "enabled", true, 300),
    (snapshot) => {
      state.partnerTasks = snapshotRows(snapshot);
      renderPartnerTasks();
    }
  );

  watch(
    collectionQuery("verification_tasks", "enabled", true, 300),
    (snapshot) => {
      state.verificationTasks = snapshotRows(snapshot);
      renderVerificationTasks();
    }
  );

  watch(
    collectionQuery("milestones", null, null, 50),
    (snapshot) => {
      state.milestones = snapshotRows(snapshot);
      renderMilestones();
    }
  );

  watch(
    collectionQuery("notifications", "enabled", true, 30),
    (snapshot) => {
      state.notifications = snapshotRows(snapshot);
      renderNotificationBadge();
    }
  );

  watch(
    collectionQuery("video_ads", "enabled", true, 10),
    (snapshot) => {
      state.videoAds = snapshotRows(snapshot).sort(
        (a, b) => Number(a.order || 0) - Number(b.order || 0)
      );
      renderAdProviderStatus();
    }
  );

  watch(
    query(
      collection(db, "task_completions"),
      where("uid", "==", state.uid),
      fsLimit(300)
    ),
    (snapshot) => {
      state.taskCompletions = new Map(
        snapshot.docs.map((item) => [item.id, item.data()])
      );

      renderLinks();
      renderPartnerTasks();
      renderVerificationTasks();
    }
  );

  watch(
    query(
      collection(db, "withdrawals"),
      where("uid", "==", state.uid),
      fsLimit(30)
    ),
    (snapshot) => {
      state.withdrawals = snapshotRows(snapshot).sort(
        (a, b) =>
          new Date(b.createdAt || 0).getTime() -
          new Date(a.createdAt || 0).getTime()
      );

      renderWithdrawalHistory();
    }
  );

  watch(
    query(
      collection(db, "referrals"),
      where("referrerUid", "==", state.uid),
      fsLimit(30)
    ),
    (snapshot) => {
      state.referrals = snapshotRows(snapshot).sort(
        (a, b) =>
          new Date(b.createdAt || 0).getTime() -
          new Date(a.createdAt || 0).getTime()
      );

      renderReferrals();
    }
  );
}

function collectionQuery(name, field, value, limitValue) {
  if (!field) {
    return query(collection(db, name), fsLimit(limitValue));
  }

  return query(
    collection(db, name),
    where(field, "==", value),
    fsLimit(limitValue)
  );
}

function snapshotRows(snapshot) {
  return snapshot.docs.map((item) => ({
    id: item.id,
    ...item.data()
  }));
}

/* -------------------------------------------------------------------------- */
/* Render: full pass                                                         */
/* -------------------------------------------------------------------------- */

function renderAll() {
  renderHero();
  renderStats();
  renderBanners();
  renderFloaters();
  renderLinks();
  renderPartnerTasks();
  renderVerificationTasks();
  renderAdProviderStatus();
  renderReferralLink();
  renderMilestones();
  renderReferrals();
  renderProfile();
  renderWithdrawalMethods();
  renderWithdrawalLimits();
  renderWithdrawalRequirements();
  renderWithdrawalHistory();
  renderNotificationBadge();
}

/* -------------------------------------------------------------------------- */
/* Hero and stats                                                             */
/* -------------------------------------------------------------------------- */

function computeLevel(user) {
  const xp =
    Number(user.referralCount || 0) * 10 +
    Number(user.unlockCount || 0) * 5 +
    Number(user.completedTasks || 0) * 2;

  const level = 1 + Math.floor(xp / 100);
  const xpInLevel = xp % 100;

  return {
    level,
    xpInLevel,
    xpTarget: 100
  };
}

function renderHero() {
  if (!state.user) return;

  animateNumber(qs("#balance-value"), state.user.balance || 0);

  const { level, xpInLevel, xpTarget } = computeLevel(state.user);

  setText(qs("#user-level"), level);
  setText(qs("#xp-label"), t("xpProgress", { current: xpInLevel, target: xpTarget }));
  setProgressFill(qs("#xp-progress-fill"), xpInLevel, xpTarget);

  setImage(qs("#hero-logo"), state.settings?.logoUrl, BRAND.logoUrl);
  setImage(qs("#splash-logo"), state.settings?.logoUrl, BRAND.logoUrl);
  setImage(qs("#topbar-logo"), state.settings?.logoUrl, BRAND.logoUrl);
  setImage(qs("#topbar-avatar"), state.user.photoUrl, BRAND.logoUrl);
}

function renderStats() {
  if (!state.user) return;

  animateNumber(qs("#stat-unlocks"), state.user.unlockCount || 0);
  animateNumber(qs("#stat-referrals"), state.user.referralCount || 0);
  animateNumber(qs("#stat-tasks-today"), state.user.tasksToday || 0);
}

/* -------------------------------------------------------------------------- */
/* Banners                                                                    */
/* -------------------------------------------------------------------------- */

function renderBanners() {
  const track = qs("#banner-track");
  const dots = qs("#banner-dots");
  const section = qs("#banner-section");

  if (!track || !dots) return;

  track.innerHTML = "";
  dots.innerHTML = "";

  if (!state.banners.length) {
    hide(section);
    return;
  }

  if (state.settings?.layout?.showBannerSlider !== false) {
    show(section);
  }

  state.bannerIndex = 0;

  for (const [index, banner] of state.banners.entries()) {
    const slide = document.createElement("div");
    slide.className = "banner-slide";

    const image = document.createElement("img");
    setImage(image, banner.imageUrl, BRAND.logoUrl);
    image.alt = banner.title || "";
    slide.append(image);

    if (banner.title) {
      const title = document.createElement("h3");
      title.className = "banner-title";
      title.textContent = banner.title;
      slide.append(title);
    }

    slide.addEventListener("click", () => {
      if (banner.linkUrl) openExternalLink(banner.linkUrl);
    });

    track.append(slide);

    const dot = document.createElement("button");
    dot.className = `banner-dot${index === 0 ? " active" : ""}`;
    dot.type = "button";
    dot.setAttribute("aria-label", `${index + 1}`);
    dot.addEventListener("click", () => goToBanner(index));
    dots.append(dot);
  }

  updateBannerTransform();
  startBannerAutoSlide();
}

function updateBannerTransform() {
  const track = qs("#banner-track");

  if (!track) return;

  track.style.transform = `translateX(-${state.bannerIndex * 100}%)`;

  for (const [index, dot] of qsa("#banner-dots .banner-dot").entries()) {
    dot.classList.toggle("active", index === state.bannerIndex);
  }
}

function goToBanner(index) {
  if (!state.banners.length) return;

  state.bannerIndex = (index + state.banners.length) % state.banners.length;
  updateBannerTransform();
  startBannerAutoSlide();
}

function startBannerAutoSlide() {
  clearInterval(state.bannerTimer);

  if (state.banners.length < 2) return;

  state.bannerTimer = setInterval(() => {
    goToBanner(state.bannerIndex + 1);
  }, 3500);
}

function pauseBannerAutoSlide() {
  clearInterval(state.bannerTimer);
}

/* -------------------------------------------------------------------------- */
/* Floating promos                                                            */
/* -------------------------------------------------------------------------- */

function renderFloaters() {
  const container = qs("#floating-promos");

  if (!container) return;

  container.innerHTML = "";

  if (state.settings?.layout?.showFloatingPromos === false) return;

  let visibleIndex = 0;

  for (const floater of state.floaters) {
    const sessionKey = `mms-club-floater-closed-${floater.id}`;

    try {
      if (sessionStorage.getItem(sessionKey) === "1") continue;
    } catch {
      // Ignore storage errors; floater still shows.
    }

    const element = document.createElement("div");
    element.className = "floater";
    placeFloater(element, floater.position, visibleIndex);
    visibleIndex += 1;

    const image = document.createElement("img");
    setImage(image, floater.imageUrl, BRAND.logoUrl);
    image.alt = "";
    element.append(image);

    element.addEventListener("click", (event) => {
      if (event.target.closest(".floater-close")) return;
      if (floater.linkUrl) openExternalLink(floater.linkUrl);
    });

    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "floater-close";
    closeButton.setAttribute("aria-label", t("close"));
    closeButton.textContent = "×";

    closeButton.addEventListener("click", (event) => {
      event.stopPropagation();

      try {
        sessionStorage.setItem(sessionKey, "1");
      } catch {
        // Ignore storage errors.
      }

      element.remove();
    });

    element.append(closeButton);
    container.append(element);
  }
}

/* -------------------------------------------------------------------------- */
/* Home: links                                                                */
/* -------------------------------------------------------------------------- */

function completionDone(kind, itemId) {
  const key = `${state.uid}_${kind}_${itemId}`;
  return state.taskCompletions.get(key)?.done === true;
}

function completionRecord(kind, itemId) {
  const key = `${state.uid}_${kind}_${itemId}`;
  return state.taskCompletions.get(key) || null;
}

function filteredSortedLinks() {
  const needle = state.linkQuery.trim().toLowerCase();

  let rows = state.links.filter((link) => {
    if (!needle) return true;
    return String(link.title || "").toLowerCase().includes(needle);
  });

  rows = rows.filter((link) => {
    if (!link.publishAt) return true;
    return new Date(link.publishAt).getTime() <= Date.now();
  });

  rows = rows.filter((link) => {
    if (!link.expireAt) return true;
    return new Date(link.expireAt).getTime() > Date.now();
  });

  if (state.linkSort === "latest") {
    rows.sort(
      (a, b) =>
        new Date(b.createdAt || 0).getTime() -
        new Date(a.createdAt || 0).getTime()
    );
  } else {
    rows.sort((a, b) => Number(b.unlockCount || 0) - Number(a.unlockCount || 0));
  }

  return rows;
}

function renderLinks() {
  const grid = qs("#link-grid");
  const skeleton = qs("#home-skeleton");
  const empty = qs("#links-empty");
  const template = qs("#link-card-template");

  if (!grid || !template) return;

  hide(skeleton);

  const rows = filteredSortedLinks();

  grid.innerHTML = "";

  if (!rows.length) {
    hide(grid);
    show(empty);
    return;
  }

  hide(empty);
  show(grid);

  for (const link of rows) {
    const node = template.content.firstElementChild.cloneNode(true);

    const thumbnail = node.querySelector(".link-thumbnail");
    setImage(thumbnail, link.thumbnailUrl, BRAND.logoUrl);
    thumbnail.alt = link.title || "";

    const episodeBadge = node.querySelector(".episode-badge");

    if (link.episodeBadge) {
      episodeBadge.hidden = false;
      episodeBadge.textContent = link.episodeBadge;
    }

    setText(node.querySelector(".link-title"), link.title || "");

    const unlocked = completionDone("link", link.id);
    const lock = node.querySelector(".link-lock");
    lock.textContent = unlocked ? "🔓" : "🔒";
    lock.classList.toggle("unlocked", unlocked);

    const dotsContainer = node.querySelector(".task-progress-dots");
    const requiredTasks = Array.isArray(link.requiredTasks) ? link.requiredTasks : [];

    for (const taskId of requiredTasks) {
      const dot = document.createElement("span");
      dot.classList.toggle("done", completionDone("task", taskId));
      dotsContainer.append(dot);
    }

    node.addEventListener("click", () => openLinkSheet(link));

    grid.append(node);
  }
}

/* -------------------------------------------------------------------------- */
/* Link bottom sheet                                                          */
/* -------------------------------------------------------------------------- */

function openLinkSheet(link) {
  state.activeLink = link;

  setImage(qs("#link-sheet-banner"), link.bannerUrl || link.thumbnailUrl, BRAND.logoUrl);
  setText(qs("#link-sheet-title"), link.title || "");
  setText(qs("#link-sheet-description"), link.description || "");

  const episodeChip = qs("#link-sheet-episode");

  if (link.episodeBadge) {
    episodeChip.hidden = false;
    setText(episodeChip, link.episodeBadge);
  } else {
    episodeChip.hidden = true;
  }

  const taskList = qs("#link-sheet-task-list");
  taskList.innerHTML = "";

  const requiredTasks = Array.isArray(link.requiredTasks) ? link.requiredTasks : [];
  const taskListEmpty = qs("#requiredTasks-empty");

  if (!requiredTasks.length) {
    const emptyLine = document.createElement("p");
    emptyLine.textContent = t("noRequiredTasks");
    taskList.append(emptyLine);
  }

  for (const taskId of requiredTasks) {
    const task = state.partnerTasks.find((item) => item.id === taskId);
    const row = document.createElement("div");
    row.className = "sheet-required-task";

    const label = document.createElement("span");
    label.textContent = task?.title || taskId;

    const status = document.createElement("span");
    const done = completionDone("task", taskId);
    status.textContent = done ? `✅ ${t("completed")}` : "•";

    row.append(label, status);
    taskList.append(row);
  }

  const allDone = requiredTasks.every((taskId) => completionDone("task", taskId));
  const unlocked = completionDone("link", link.id);

  const unlockButton = qs("#unlock-link-button");
  const getFileButton = qs("#get-file-button");
  const openLinkButton = qs("#open-unlocked-link-button");

  toggle(unlockButton, !unlocked);
  unlockButton.disabled = !allDone;

  toggle(getFileButton, unlocked && Boolean(link.fileCode));
  toggle(openLinkButton, unlocked && !link.fileCode);

  unlockButton.onclick = () => handleUnlockLink(link);

  getFileButton.onclick = () => {
    const botUsername = String(state.settings?.botUsername || "").replace(/^@/, "");

    if (!botUsername || !link.fileCode) {
      toast(t("fileUnavailable"), "error");
      return;
    }

    openExternalLink(`https://t.me/${botUsername}?start=${link.fileCode}`);
  };

  openLinkButton.onclick = async () => {
    try {
      const result = await callApi("linkUnlock", { linkId: link.id });

      if (result.unlockUrl) {
        openExternalLink(result.unlockUrl);
      } else {
        toast(t("fileUnavailable"), "error");
      }
    } catch (error) {
      toast(error.message, "error");
    }
  };

  openOverlay(qs("#link-sheet-overlay"), () => closeLinkSheet());
  pauseBannerAutoSlide();
}

function closeLinkSheet() {
  closeOverlay(qs("#link-sheet-overlay"));
  state.activeLink = null;
  startBannerAutoSlide();
}

async function handleUnlockLink(link) {
  const button = qs("#unlock-link-button");
  setButtonBusy(button, true, t("processing"));

  try {
    const result = await callApi("linkUnlock", { linkId: link.id });

    confettiBurst(button);
    toast(t("unlocked"), "success");

    if (result.fileCode) {
      const botUsername = String(state.settings?.botUsername || "").replace(/^@/, "");

      if (botUsername) {
        openExternalLink(`https://t.me/${botUsername}?start=${result.fileCode}`);
      }
    } else if (result.unlockUrl) {
      openExternalLink(result.unlockUrl);
    }

    openLinkSheet(link);
  } catch (error) {
    if (error.code === "TASKS_INCOMPLETE") {
      toast(t("tasksIncomplete"), "error");
    } else {
      toast(error.message, "error");
    }
  } finally {
    setButtonBusy(button, false);
  }
}

/* -------------------------------------------------------------------------- */
/* Earn: partner tasks                                                       */
/* -------------------------------------------------------------------------- */

function renderPartnerTasks() {
  const list = qs("#partner-task-list");
  const empty = qs("#partner-tasks-empty");
  const countChip = qs("#partner-task-count");
  const template = qs("#task-card-template");

  if (!list || !template) return;

  list.innerHTML = "";
  setText(countChip, state.partnerTasks.length);

  if (!state.partnerTasks.length) {
    show(empty);
    return;
  }

  hide(empty);

  for (const task of state.partnerTasks) {
    const node = template.content.firstElementChild.cloneNode(true);
    const done = completionDone("task", task.id);
    const record = completionRecord("task", task.id);

    node.classList.toggle("done", done);
    setText(node.querySelector(".task-title"), task.title || "");
    setText(node.querySelector(".task-description"), task.description || "");

    const timeMeta = node.querySelector(".task-time");
    const rewardMeta = node.querySelector(".task-reward");

    setText(
      rewardMeta,
      `+${formatNumber(task.reward || 0)} ${state.settings?.coinLabel || t("coins")}`
    );

    const action = node.querySelector(".task-action");

    if (done) {
      setText(timeMeta, t("completed"));
      setText(action, t("completed"));
      action.disabled = true;
    } else if (record?.startedAt && !record.done) {
      const minSeconds = Number(task.minSeconds || 0);
      const startedAtMs = new Date(record.startedAt).getTime();
      const remaining = Math.ceil((startedAtMs + minSeconds * 1000 - Date.now()) / 1000);

      if (remaining > 0) {
        setText(timeMeta, t("waitSeconds", { seconds: remaining }));
        setText(action, t("waitSeconds", { seconds: remaining }));
        action.disabled = true;

        setTimeout(() => renderPartnerTasks(), 1000);
      } else {
        setText(timeMeta, t("minimumSeconds", { seconds: minSeconds }));
        setText(action, t("claim"));
        action.onclick = () => handleTaskClaim(task, action);
      }
    } else {
      setText(
        timeMeta,
        task.minSeconds
          ? t("minimumSeconds", { seconds: task.minSeconds })
          : ""
      );
      setText(action, t("start"));
      action.onclick = () => handleTaskStart(task, action);
    }

    list.append(node);
  }
}

async function handleTaskStart(task, button) {
  setButtonBusy(button, true, t("processing"));

  try {
    if (task.linkUrl) {
      openExternalLink(task.linkUrl);
    }

    await callApi("taskStart", { taskId: task.id });
    toast(t("taskStarted"), "info");
  } catch (error) {
    toast(error.message, "error");
  } finally {
    setButtonBusy(button, false);
    renderPartnerTasks();
  }
}

async function handleTaskClaim(task, button) {
  setButtonBusy(button, true, t("processing"));

  try {
    const result = await callApi("taskClaim", { taskId: task.id });

    confettiBurst(button);
    toast(t("rewardAdded", { amount: formatNumber(result.reward) }), "success");
  } catch (error) {
    if (error.code === "TASK_TOO_SOON") {
      toast(t("taskTooSoon"), "error");
    } else if (error.code === "TASK_ALREADY_DONE") {
      toast(t("taskAlreadyDone"), "info");
    } else {
      toast(error.message, "error");
    }
  } finally {
    setButtonBusy(button, false);
  }
}

/* -------------------------------------------------------------------------- */
/* Earn: verification tasks                                                  */
/* -------------------------------------------------------------------------- */

function renderVerificationTasks() {
  const list = qs("#verification-task-list");
  const empty = qs("#verification-tasks-empty");
  const countChip = qs("#verification-task-count");
  const template = qs("#task-card-template");

  if (!list || !template) return;

  list.innerHTML = "";
  setText(countChip, state.verificationTasks.length);

  if (!state.verificationTasks.length) {
    show(empty);
    return;
  }

  hide(empty);

  for (const task of state.verificationTasks) {
    const node = template.content.firstElementChild.cloneNode(true);
    const done = completionDone("verify", task.id);

    node.classList.toggle("done", done);
    setText(node.querySelector(".task-title"), task.title || "");
    setText(node.querySelector(".task-description"), task.description || "");
    setText(node.querySelector(".task-time"), "");

    setText(
      node.querySelector(".task-reward"),
      `+${formatNumber(task.reward || 0)} ${state.settings?.coinLabel || t("coins")}`
    );

    const action = node.querySelector(".task-action");

    if (done) {
      setText(action, t("completed"));
      action.disabled = true;
    } else {
      setText(action, t("verify"));
      action.onclick = () => openVerificationSheet(task);
    }

    list.append(node);
  }
}

function openVerificationSheet(task) {
  state.activeVerification = task;

  setText(qs("#verification-sheet-title"), task.title || "");
  setText(qs("#verification-sheet-description"), task.description || "");
  qs("#verification-code").value = "";

  const openLinkButton = qs("#open-verification-link");
  toggle(openLinkButton, Boolean(task.linkUrl));

  openLinkButton.onclick = () => {
    if (task.linkUrl) openExternalLink(task.linkUrl);
  };

  openOverlay(qs("#verification-sheet-overlay"), () => closeVerificationSheet());
}

function closeVerificationSheet() {
  closeOverlay(qs("#verification-sheet-overlay"));
  state.activeVerification = null;
}

async function handleVerifySubmit(event) {
  event.preventDefault();

  const task = state.activeVerification;

  if (!task) return;

  const code = qs("#verification-code").value.trim();

  if (!code) {
    toast(t("codeRequired"), "error");
    return;
  }

  const button = qs("#verify-task-button");
  setButtonBusy(button, true, t("processing"));

  try {
    const result = await callApi("verify", { taskId: task.id, code });

    confettiBurst(button);
    toast(t("rewardAdded", { amount: formatNumber(result.reward) }), "success");
    closeVerificationSheet();
  } catch (error) {
    if (error.code === "CODE_WRONG") {
      toast(t("codeWrong"), "error");
    } else if (error.code === "CODE_EXPIRED") {
      toast(t("codeExpired"), "error");
    } else {
      toast(error.message, "error");
    }
  } finally {
    setButtonBusy(button, false);
  }
}

/* -------------------------------------------------------------------------- */
/* Earn: rewarded ads                                                        */
/* -------------------------------------------------------------------------- */

const loadedAdScripts = new Set();

function renderAdProviderStatus() {
  const reward = Number(state.settings?.rewards?.adSet || 0);
  const adsPerSet = Number(state.settings?.rewards?.adsPerSet || 2);
  const dailyLimit = Number(state.settings?.rewards?.dailyAdSets || 0);

  setText(qs("#ad-reward-value"), formatNumber(reward));
  setText(qs("#ad-coin-label"), state.settings?.coinLabel || t("coins"));
  setText(qs("#ad-daily-limit"), formatNumber(dailyLimit));
  setText(qs("#ad-sets-today"), formatNumber(state.user?.adSetsToday || 0));

  const watchButton = qs("#watch-ad-button");

  if (!state.videoAds.length) {
    watchButton.disabled = true;
    setText(qs("#ad-provider-status"), t("noAdsAvailable"));
  } else {
    watchButton.disabled = state.adBusy;
    setText(qs("#ad-provider-status"), "");
  }

  updateAdStepperVisual(0, adsPerSet);
}

function updateAdStepperVisual(step, total) {
  const steps = qsa("#ad-stepper .ad-step");
  const lines = qsa("#ad-stepper .ad-step-line");

  for (const [index, element] of steps.entries()) {
    if (index === steps.length - 1) {
      element.classList.toggle("done", step >= total);
      element.classList.remove("active");
      continue;
    }

    element.classList.toggle("done", index < step);
    element.classList.toggle("active", index === step);
  }

  for (const [index, line] of lines.entries()) {
    line.classList.toggle("done", index < step);
  }
}

async function ensureProviderScript(provider) {
  const url = String(provider.sdkUrl || "").trim();

  if (!url || loadedAdScripts.has(provider.id)) return;

  await new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = url;
    script.async = true;

    script.onload = () => {
      loadedAdScripts.add(provider.id);
      resolve();
    };

    script.onerror = () => reject(new Error("sdk-load-failed"));

    document.head.append(script);
  });
}

async function showProviderAd(provider) {
  await ensureProviderScript(provider);

  if (provider.id === "adsgram") {
    if (!globalThis.Adsgram) {
      throw new Error("sdk-not-loaded");
    }

    if (!globalThis.__mmsClubAdsgram) {
      globalThis.__mmsClubAdsgram = globalThis.Adsgram.init({
        blockId: provider.providerId
      });
    }

    return globalThis.__mmsClubAdsgram.show();
  }

  const functionName = String(provider.functionName || "").trim();
  const callable = functionName ? globalThis[functionName] : null;

  if (typeof callable === "function") {
    return callable();
  }

  if (provider.id === "gigapub" && globalThis.GigaPub?.showAd) {
    return globalThis.GigaPub.showAd(provider.providerId);
  }

  throw new Error("sdk-function-missing");
}

async function handleWatchAd() {
  if (state.adBusy) return;

  const providers = state.videoAds.filter((item) => item.enabled !== false);

  if (!providers.length) {
    toast(t("noAdsAvailable"), "error");
    return;
  }

  state.adBusy = true;

  const button = qs("#watch-ad-button");
  setButtonBusy(button, true, t("loadingAd"));

  try {
    for (const provider of providers) {
      try {
        await runAdProviderFlow(provider);
        return;
      } catch {
        // Try the next provider in order.
      }
    }

    toast(t("noAdsAvailable"), "error");
  } finally {
    state.adBusy = false;
    setButtonBusy(button, false);
    renderAdProviderStatus();
  }
}

async function runAdProviderFlow(provider) {
  const clientCallbackMode = provider.clientCallbackMode !== false;

  if (!clientCallbackMode) {
    await showProviderAd(provider);

    setText(
      qs("#ad-provider-status"),
      t("adVerifying")
    );

    await waitForPostbackReward();
    return;
  }

  const session = await callApi("adStart", { provider: provider.id });
  const adsPerSet = Number(session.adsPerSet || 1);

  await showProviderAd(provider);

  const result = await callApi("adComplete", {
    sessionId: session.sessionId
  });

  updateAdStepperVisual(result.step, result.total || adsPerSet);

  if (result.rewarded) {
    confettiBurst(qs("#watch-ad-button"));
    toast(t("rewardAdded", { amount: formatNumber(result.reward) }), "success");
    updateAdStepperVisual(0, adsPerSet);
  } else {
    toast(
      t("stepProgress", { current: result.step, total: result.total }),
      "info"
    );
  }
}

function waitForPostbackReward(timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    const startBalance = Number(state.user?.balance || 0);
    const startedAt = Date.now();

    const interval = setInterval(() => {
      const currentBalance = Number(state.user?.balance || 0);

      if (currentBalance > startBalance) {
        clearInterval(interval);
        confettiBurst(qs("#watch-ad-button"));
        toast(t("rewardAdded", { amount: currentBalance - startBalance }), "success");
        resolve(true);
        return;
      }

      if (Date.now() - startedAt > timeoutMs) {
        clearInterval(interval);
        toast(t("adNotCompleted"), "error");
        reject(new Error("postback-timeout"));
      }
    }, 1500);
  });
}

/* -------------------------------------------------------------------------- */
/* Refer                                                                      */
/* -------------------------------------------------------------------------- */

function renderReferralLink() {
  const input = qs("#referral-link");
  const botUsername = String(state.settings?.botUsername || "").replace(/^@/, "");
  const telegramId = state.user?.tgId;

  if (!input) return;

  if (!botUsername || !telegramId) {
    input.value = "";
    return;
  }

  input.value = `https://t.me/${botUsername}?startapp=r_${telegramId}`;
}

function renderMilestones() {
  const container = qs("#milestone-list");

  if (!container) return;

  container.innerHTML = "";

  if (!state.milestones.length) {
    const empty = document.createElement("p");
    empty.textContent = t("noMilestones");
    container.append(empty);
    return;
  }

  const referralCount = Number(state.user?.referralCount || 0);
  const sorted = [...state.milestones].sort(
    (a, b) => Number(a.target || 0) - Number(b.target || 0)
  );

  for (const milestone of sorted) {
    const row = document.createElement("div");
    row.className = "milestone-item";

    const done = referralCount >= Number(milestone.target || 0);
    row.classList.toggle("done", done);

    const dot = document.createElement("div");
    dot.className = "milestone-dot";
    dot.textContent = done ? "✓" : String(milestone.target || "");

    const copy = document.createElement("div");
    const title = document.createElement("p");
    title.className = "milestone-title";
    title.textContent = t("milestoneTarget", { count: milestone.target || 0 });

    const subtitle = document.createElement("p");
    subtitle.className = "milestone-subtitle";
    subtitle.textContent = t("milestoneBonus", {
      amount: formatNumber(milestone.bonus || 0)
    });

    copy.append(title, subtitle);

    const status = document.createElement("span");
    status.textContent = done ? t("achieved") : "";

    row.append(dot, copy, status);
    container.append(row);
  }
}

function renderReferrals() {
  const list = qs("#referral-list");
  const empty = qs("#referrals-empty");

  if (!list) return;

  list.innerHTML = "";

  const qualified = state.referrals.filter((item) => item.status === "released").length;
  const pending = state.referrals.filter((item) => item.status === "pending").length;

  setText(qs("#qualified-referrals"), formatNumber(qualified));
  setText(qs("#pending-referrals"), formatNumber(pending));

  if (!state.referrals.length) {
    show(empty);
    return;
  }

  hide(empty);

  for (const referral of state.referrals) {
    const row = document.createElement("article");
    row.className = "referral-row glass-card";

    const copy = document.createElement("p");
    copy.textContent = t("referredMember");

    const small = document.createElement("small");
    small.textContent =
      referral.status === "released"
        ? t("qualified")
        : t("pending");

    row.append(copy, small);
    list.append(row);
  }
}

async function handleCopyReferral() {
  const input = qs("#referral-link");
  const copied = await copyText(input.value);

  toast(copied ? t("copied") : t("copyFailed"), copied ? "success" : "error");
}

function handleShareReferral() {
  const input = qs("#referral-link");

  if (!input.value) {
    toast(t("referralNotConfigured"), "error");
    return;
  }

  const shareText = encodeURIComponent(t("referralShareText"));
  const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(input.value)}&text=${shareText}`;

  openExternalLink(shareUrl);
}

/* -------------------------------------------------------------------------- */
/* Profile                                                                    */
/* -------------------------------------------------------------------------- */

function renderProfile() {
  if (!state.user) return;

  setImage(qs("#profile-avatar"), state.user.photoUrl, BRAND.logoUrl);
  setText(qs("#profile-name"), state.user.firstName || t("user"));

  setText(
    qs("#profile-username"),
    state.user.username ? `@${state.user.username}` : "—"
  );

  setText(qs("#profile-telegram-id"), state.user.tgId || "—");
  animateNumber(qs("#profile-balance-value"), state.user.balance || 0);
  setText(qs("#profile-coin-label"), state.settings?.coinLabel || t("coins"));
}

function renderWithdrawalMethods() {
  const select = qs("#withdrawal-method");

  if (!select) return;

  const methods = state.settings?.withdrawal?.methods || [];
  select.innerHTML = "";

  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = t("selectMethod");
  select.append(placeholder);

  for (const method of methods) {
    const option = document.createElement("option");
    option.value = method;
    option.textContent = method;
    select.append(option);
  }
}

function renderWithdrawalLimits() {
  const minimum = Number(state.settings?.withdrawal?.minimum || 0);
  const maximum = Number(state.settings?.withdrawal?.maximum || 0);
  const note = qs("#withdrawal-range-note");
  const amountInput = qs("#withdrawal-amount");
  const virtualNote = qs("#virtual-coin-note");

  setText(
    note,
    maximum > 0
      ? t("withdrawalRange", { minimum, maximum })
      : t("minimumWithdrawal", { minimum })
  );

  if (amountInput) {
    amountInput.min = String(Math.max(1, minimum));
  }

  setText(
    virtualNote,
    state.settings?.withdrawal?.note || t("virtualCoinNote")
  );
}

function renderWithdrawalRequirements() {
  if (!state.user) return;

  const referralsTarget = Number(state.settings?.withdrawal?.requiredReferrals || 0);
  const unlocksTarget = Number(state.settings?.withdrawal?.requiredUnlocks || 0);
  const tasksTarget = Number(state.settings?.withdrawal?.requiredTasksToday || 0);

  setText(qs("#requirement-referrals-current"), state.user.referralCount || 0);
  setText(qs("#requirement-referrals-target"), referralsTarget);
  setProgressFill(qs("#requirement-referrals-fill"), state.user.referralCount || 0, referralsTarget);

  setText(qs("#requirement-unlocks-current"), state.user.unlockCount || 0);
  setText(qs("#requirement-unlocks-target"), unlocksTarget);
  setProgressFill(qs("#requirement-unlocks-fill"), state.user.unlockCount || 0, unlocksTarget);

  setText(qs("#requirement-tasks-current"), state.user.tasksToday || 0);
  setText(qs("#requirement-tasks-target"), tasksTarget);
  setProgressFill(qs("#requirement-tasks-fill"), state.user.tasksToday || 0, tasksTarget);
}

function renderWithdrawalHistory() {
  const list = qs("#withdrawal-list");
  const empty = qs("#withdrawals-empty");
  const template = qs("#withdrawal-card-template");

  if (!list || !template) return;

  list.innerHTML = "";

  if (!state.withdrawals.length) {
    show(empty);
    return;
  }

  hide(empty);

  for (const item of state.withdrawals) {
    const node = template.content.firstElementChild.cloneNode(true);

    setText(
      node.querySelector(".withdrawal-amount"),
      `${formatNumber(item.amount)} ${state.settings?.coinLabel || t("coins")}`
    );

    const statusChip = node.querySelector(".status-chip");
    statusChip.classList.add(`status-${item.status}`);

    setText(
      statusChip,
      item.status === "approved"
        ? t("approved")
        : item.status === "rejected"
          ? t("rejected")
          : t("pending")
    );

    setText(node.querySelector(".withdrawal-method"), item.method || "");
    setText(
      node.querySelector(".withdrawal-date"),
      formatDate(item.createdAt, getLanguage()) || t("unknownDate")
    );

    const note = node.querySelector(".withdrawal-note");

    if (item.adminNote) {
      note.hidden = false;
      setText(note, `${t("adminNote")}: ${item.adminNote}`);
    }

    setText(
      node.querySelector(".virtual-coin-note"),
      state.settings?.withdrawal?.note || t("virtualCoinNote")
    );

    list.append(node);
  }
}

async function handleWithdrawalSubmit(event) {
  event.preventDefault();

  const method = qs("#withdrawal-method").value;
  const wallet = qs("#withdrawal-wallet").value.trim();
  const amount = Number(qs("#withdrawal-amount").value);

  if (!method) {
    toast(t("selectMethod"), "error");
    return;
  }

  if (!wallet || wallet.length < 3) {
    toast(t("walletInvalid"), "error");
    return;
  }

  if (!Number.isInteger(amount) || amount <= 0) {
    toast(t("invalidAmount"), "error");
    return;
  }

  if (amount > Number(state.user?.balance || 0)) {
    toast(t("insufficientCoins"), "error");
    return;
  }

  const confirmed = await confirmDialog({
    title: t("submitRequest"),
    message: t("confirmWithdrawal", { amount: formatNumber(amount) }),
    confirmText: t("confirm"),
    cancelText: t("cancel")
  });

  if (!confirmed) return;

  const button = qs("#withdrawal-submit");
  setButtonBusy(button, true, t("processing"));

  try {
    await callApi("withdrawRequest", { method, wallet, amount });

    toast(t("withdrawalSubmitted"), "success");
    qs("#withdrawal-form").reset();
    renderWithdrawalMethods();
  } catch (error) {
    toast(error.message, "error");
  } finally {
    setButtonBusy(button, false);
  }
}

/* -------------------------------------------------------------------------- */
/* Notifications                                                             */
/* -------------------------------------------------------------------------- */

function renderNotificationBadge() {
  const badge = qs("#notification-badge");

  if (!badge) return;

  const count = state.notifications.length;

  if (count > 0) {
    show(badge);
    setText(badge, count > 9 ? "9+" : count);
  } else {
    hide(badge);
  }
}

function renderNotificationList() {
  const list = qs("#notification-list");
  const empty = qs("#notifications-empty");

  if (!list) return;

  list.innerHTML = "";

  if (!state.notifications.length) {
    show(empty);
    return;
  }

  hide(empty);

  for (const item of state.notifications) {
    const row = document.createElement("article");
    row.className = "glass-card";
    row.style.padding = "12px";

    const title = document.createElement("p");
    title.style.fontWeight = "900";
    title.textContent = item.title || "";

    const body = document.createElement("p");
    body.textContent = item.body || "";

    row.append(title, body);
    list.append(row);
  }
}

/* -------------------------------------------------------------------------- */
/* Navigation                                                                 */
/* -------------------------------------------------------------------------- */

function switchTab(tabName) {
  if (state.activeTab === tabName) return;

  const previousIndex = ["home", "earn", "refer", "profile"].indexOf(state.activeTab);
  const nextIndex = ["home", "earn", "refer", "profile"].indexOf(tabName);
  const direction = nextIndex > previousIndex ? 14 : -14;

  state.activeTab = tabName;

  for (const panel of qsa(".tab-panel")) {
    const isTarget = panel.dataset.tabPanel === tabName;
    panel.hidden = !isTarget;

    if (isTarget) {
      panel.style.setProperty("--tab-x", `${direction}px`);
      panel.classList.remove("is-leaving");
      void panel.offsetWidth;
      panel.style.animation = "none";
      void panel.offsetWidth;
      panel.style.animation = "";
    }
  }

  for (const navItem of qsa(".nav-item")) {
    const active = navItem.dataset.tab === tabName;
    navItem.classList.toggle("active", active);
    navItem.setAttribute("aria-selected", String(active));
  }

  const index = nextIndex === -1 ? 0 : nextIndex;
  const highlight = qs("#navigation-highlight");

  if (highlight) {
    highlight.style.transform = `translateX(${index * 100}%)`;
  }

  hapticImpact("light");
}

/* -------------------------------------------------------------------------- */
/* Event wiring                                                               */
/* -------------------------------------------------------------------------- */

function wireEvents() {
  for (const navItem of qsa(".nav-item")) {
    navItem.addEventListener("click", () => switchTab(navItem.dataset.tab));
  }

  qs("#profile-shortcut")?.addEventListener("click", () => switchTab("profile"));

  qs("#close-announcement")?.addEventListener("click", () => {
    hide(qs("#announcement-card"));
  });

  qs("#link-search")?.addEventListener("input", (event) => {
    state.linkQuery = event.target.value;
    renderLinks();
  });

  qs("#trending-filter")?.addEventListener("click", () => setLinkSort("trending"));
  qs("#latest-filter")?.addEventListener("click", () => setLinkSort("latest"));

  qs("#banner-previous")?.addEventListener("click", () => goToBanner(state.bannerIndex - 1));
  qs("#banner-next")?.addEventListener("click", () => goToBanner(state.bannerIndex + 1));

  const bannerSlider = qs("#banner-slider");

  if (bannerSlider) {
    bannerSlider.addEventListener("pointerdown", pauseBannerAutoSlide);
    bannerSlider.addEventListener("pointerup", startBannerAutoSlide);
    bannerSlider.addEventListener("pointerleave", startBannerAutoSlide);
  }

  qs("#close-link-sheet")?.addEventListener("click", closeLinkSheet);
  qs("#close-verification-sheet")?.addEventListener("click", closeVerificationSheet);
  qs("#verification-form")?.addEventListener("submit", handleVerifySubmit);

  qs("#watch-ad-button")?.addEventListener("click", handleWatchAd);

  qs("#copy-referral-button")?.addEventListener("click", handleCopyReferral);
  qs("#share-referral-button")?.addEventListener("click", handleShareReferral);

  qs("#withdrawal-form")?.addEventListener("submit", handleWithdrawalSubmit);

  qs("#language-select")?.addEventListener("change", async (event) => {
    setLanguage(event.target.value);
    renderAll();

    try {
      await callApi("setLanguage", { language: event.target.value });
    } catch {
      // Language still changes locally even if the server call fails.
    }

    toast(t("languageSaved"), "success");
  });

  qs("#language-select").value = getLanguage();

  qs("#support-link")?.addEventListener("click", (event) => {
    const url = event.currentTarget.dataset.url;

    if (!url) {
      event.preventDefault();
      toast(t("supportUnavailable"), "error");
      return;
    }

    event.preventDefault();
    openExternalLink(url);
  });

  qs("#refresh-app-button")?.addEventListener("click", () => {
    globalThis.location.reload();
  });

  qs("#notification-button")?.addEventListener("click", () => {
    renderNotificationList();
    openOverlay(qs("#notifications-overlay"), () => closeNotifications());
  });

  qs("#close-notifications")?.addEventListener("click", closeNotifications);

  onLanguageChange(() => {
    applyTranslations(document);
    renderAll();
  });
}

function setLinkSort(sort) {
  state.linkSort = sort;

  qs("#trending-filter")?.classList.toggle("active", sort === "trending");
  qs("#latest-filter")?.classList.toggle("active", sort === "latest");

  renderLinks();
}

function closeNotifications() {
  closeOverlay(qs("#notifications-overlay"));
}

/* -------------------------------------------------------------------------- */
/* Entry point                                                                */
/* -------------------------------------------------------------------------- */

wireEvents();

document.addEventListener("DOMContentLoaded", () => {
  main().catch((error) => {
    showSplashError(error?.message || t("requestFailed"));
  });
});

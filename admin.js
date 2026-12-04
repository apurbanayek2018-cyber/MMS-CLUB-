/*
 * MMS CLUB: admin panel logic.
 *
 * Admins sign in with Firebase email/password.
 * Reads use the Firebase Web SDK (onSnapshot), allowed by firestore.rules
 * for any signed-in admin. Writes always go through POST /api with an
 * Authorization: Bearer <Firebase ID token> header; Firestore rules never
 * allow a direct client write to protected collections.
 */

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";

import {
  getAuth,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

import {
  getFirestore,
  doc,
  getDoc,
  onSnapshot,
  collection,
  query,
  where,
  orderBy,
  limit as fsLimit,
  getDocs
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

import { firebaseConfig, API, BRAND } from "/firebase-config.js";

/* -------------------------------------------------------------------------- */
/* Firebase                                                                   */
/* -------------------------------------------------------------------------- */

const firebaseApp = initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);
const db = getFirestore(firebaseApp);

/* -------------------------------------------------------------------------- */
/* DOM helpers                                                                */
/* -------------------------------------------------------------------------- */

function qs(selector, root = document) {
  return root.querySelector(selector);
}

function qsa(selector, root = document) {
  return [...root.querySelectorAll(selector)];
}

function show(element) {
  if (element) element.hidden = false;
}

function hide(element) {
  if (element) element.hidden = true;
}

function setText(element, value) {
  if (element) element.textContent = String(value ?? "");
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));
}

function formatNumber(value) {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(
    Number(value || 0)
  );
}

function formatDate(value) {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

let toastCounter = 0;

function toast(message, type = "info") {
  const region = qs("#toast-region");

  if (!region) return;

  const item = document.createElement("div");
  item.className = `toast ${type}`;
  item.id = `toast-${Date.now()}-${toastCounter += 1}`;
  item.textContent = String(message || "");

  region.append(item);

  setTimeout(() => item.remove(), type === "error" ? 5200 : 3200);
}

function setButtonBusy(button, busy, label = "") {
  if (!button) return;

  if (busy) {
    if (!button.dataset.originalText) {
      button.dataset.originalText = button.textContent;
    }

    button.disabled = true;
    if (label) button.textContent = label;
  } else {
    button.disabled = false;

    if (button.dataset.originalText) {
      button.textContent = button.dataset.originalText;
      delete button.dataset.originalText;
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Confirmation dialog                                                       */
/* -------------------------------------------------------------------------- */

function confirmBox({ title = "Confirm", message = "", danger = true } = {}) {
  const overlay = qs("#confirm-overlay");
  const titleElement = qs("#confirm-title");
  const messageElement = qs("#confirm-message");
  const accept = qs("#confirm-accept");
  const cancel = qs("#confirm-cancel");

  setText(titleElement, title);
  setText(messageElement, message);
  accept.classList.toggle("btn-danger", danger);
  accept.classList.toggle("btn-success", !danger);

  show(overlay);

  return new Promise((resolve) => {
    const cleanup = (value) => {
      hide(overlay);
      accept.removeEventListener("click", onAccept);
      cancel.removeEventListener("click", onCancel);
      overlay.removeEventListener("click", onOverlay);
      resolve(value);
    };

    const onAccept = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onOverlay = (event) => {
      if (event.target === overlay) cleanup(false);
    };

    accept.addEventListener("click", onAccept);
    cancel.addEventListener("click", onCancel);
    overlay.addEventListener("click", onOverlay);
  });
}

/* -------------------------------------------------------------------------- */
/* API helper                                                                 */
/* -------------------------------------------------------------------------- */

class ApiError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

async function callApi(action, payload = {}) {
  const firebaseUser = auth.currentUser;

  if (!firebaseUser) {
    throw new ApiError("You are signed out. Sign in again.", "AUTH_REQUIRED");
  }

  const idToken = await firebaseUser.getIdToken();

  let response;

  try {
    response = await fetch(API, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify({ action, ...payload })
    });
  } catch {
    throw new ApiError("The server could not be reached.", "NETWORK_ERROR");
  }

  let body;

  try {
    body = await response.json();
  } catch {
    throw new ApiError("The server sent an invalid response.", "INVALID_RESPONSE");
  }

  if (!response.ok || body?.ok !== true) {
    throw new ApiError(
      body?.error?.message || "The request failed.",
      body?.error?.code || "REQUEST_FAILED"
    );
  }

  return body;
}

/* -------------------------------------------------------------------------- */
/* State                                                                     */
/* -------------------------------------------------------------------------- */

const state = {
  role: "support",
  email: "",
  currentModule: "dashboard",
  moduleUnsubscribers: []
};

function clearModuleListeners() {
  for (const unsubscribe of state.moduleUnsubscribers) {
    try {
      unsubscribe();
    } catch {
      // Ignore cleanup errors.
    }
  }

  state.moduleUnsubscribers = [];
}

function track(unsubscribe) {
  state.moduleUnsubscribers.push(unsubscribe);
}

/* -------------------------------------------------------------------------- */
/* Login                                                                     */
/* -------------------------------------------------------------------------- */

qs("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();

  const email = qs("#login-email").value.trim();
  const password = qs("#login-password").value;
  const errorBox = qs("#login-error");
  const submitButton = qs("#login-submit");

  hide(errorBox);
  setButtonBusy(submitButton, true, "Signing in…");

  try {
    await signInWithEmailAndPassword(auth, email, password);
  } catch {
    setText(errorBox, "Incorrect email or password.");
    show(errorBox);
    setButtonBusy(submitButton, false);
    return;
  }

  setButtonBusy(submitButton, false);
});

qs("#logout-button").addEventListener("click", async () => {
  clearModuleListeners();
  await signOut(auth);
});

onAuthStateChanged(auth, async (firebaseUser) => {
  if (!firebaseUser) {
    hide(qs("#admin-app"));
    show(qs("#login-screen"));
    return;
  }

  try {
    const result = await callApi("admin.me", {});

    state.role = result.admin.role;
    state.email = result.admin.email || firebaseUser.email || "";

    setText(qs("#admin-email"), state.email);
    setText(qs("#admin-role"), state.role);

    applyRoleVisibility();

    hide(qs("#login-screen"));
    show(qs("#admin-app"));

    switchModule("dashboard");
  } catch (error) {
    const errorBox = qs("#login-error");
    setText(
      errorBox,
      error.code === "NOT_ADMIN"
        ? "This account is not an MMS CLUB administrator."
        : error.message
    );
    show(errorBox);
    await signOut(auth);
  }
});

function applyRoleVisibility() {
  for (const button of qsa(".nav-btn[data-module]")) {
    const roles = String(button.dataset.roles || "").split(",");
    button.hidden = !roles.includes(state.role);
  }
}

/* -------------------------------------------------------------------------- */
/* Navigation                                                                 */
/* -------------------------------------------------------------------------- */

const MODULE_TITLES = {
  dashboard: "Dashboard",
  setup: "Setup checklist",
  settings: "Settings",
  adproviders: "Ad providers",
  layout: "App layout",
  texts: "App texts",
  users: "Users",
  withdrawals: "Withdrawals",
  links: "Viral links",
  partner_tasks: "Partner tasks",
  verification_tasks: "Verification tasks",
  banners: "Banners",
  floaters: "Floating GIFs",
  milestones: "Milestones",
  notifications: "Notifications",
  files: "Bot files",
  transactions: "Transactions",
  referrals: "Referrals",
  completions: "Task completions",
  auditlog: "Audit log",
  admins: "Admin roles"
};

for (const button of qsa(".nav-btn[data-module]")) {
  button.addEventListener("click", () => {
    switchModule(button.dataset.module);
    qs("#sidebar").classList.remove("open");
  });
}

qs("#menu-toggle").addEventListener("click", () => {
  qs("#sidebar").classList.toggle("open");
});

function switchModule(name) {
  state.currentModule = name;
  clearModuleListeners();

  for (const button of qsa(".nav-btn[data-module]")) {
    button.classList.toggle("active", button.dataset.module === name);
  }

  setText(qs("#module-title"), MODULE_TITLES[name] || name);

  const root = qs("#module-root");
  root.innerHTML = "";

  const renderer = MODULE_RENDERERS[name];

  if (typeof renderer === "function") {
    renderer(root);
  } else {
    root.innerHTML = `<div class="card empty">Module not available.</div>`;
  }
}

/* -------------------------------------------------------------------------- */
/* Generic form modal                                                        */
/* -------------------------------------------------------------------------- */

function fieldHtml(field, value) {
  const id = `f-${field.key}`;
  const label = `<span>${escapeHtml(field.label)}</span>`;

  if (field.type === "checkbox") {
    return `
      <label class="check wide" for="${id}">
        <input type="checkbox" id="${id}" name="${field.key}" ${value ? "checked" : ""}>
        ${escapeHtml(field.label)}
      </label>
    `;
  }

  if (field.type === "textarea") {
    return `
      <label class="field ${field.wide ? "wide" : ""}">
        ${label}
        <textarea id="${id}" name="${field.key}">${escapeHtml(value || "")}</textarea>
        ${field.help ? `<small>${escapeHtml(field.help)}</small>` : ""}
      </label>
    `;
  }

  if (field.type === "select") {
    const options = (field.options || [])
      .map((option) => {
        const optionValue = typeof option === "object" ? option.value : option;
        const optionLabel = typeof option === "object" ? option.label : option;
        const selected = String(value ?? field.default ?? "") === String(optionValue);

        return `<option value="${escapeHtml(optionValue)}" ${selected ? "selected" : ""}>${escapeHtml(optionLabel)}</option>`;
      })
      .join("");

    return `
      <label class="field ${field.wide ? "wide" : ""}">
        ${label}
        <select id="${id}" name="${field.key}">${options}</select>
      </label>
    `;
  }

  const inputType = field.type === "number" ? "number" : field.type === "url" ? "url" : "text";

  return `
    <label class="field ${field.wide ? "wide" : ""}">
      ${label}
      <input
        type="${inputType}"
        id="${id}"
        name="${field.key}"
        value="${escapeHtml(value ?? field.default ?? "")}"
        ${field.step ? `step="${field.step}"` : ""}
      >
      ${field.help ? `<small>${escapeHtml(field.help)}</small>` : ""}
    </label>
  `;
}

function readFieldValue(field, root) {
  const element = root.querySelector(`[name="${field.key}"]`);

  if (!element) return field.default ?? "";

  if (field.type === "checkbox") return element.checked;
  if (field.type === "number") return element.value === "" ? 0 : Number(element.value);

  if (field.type === "tags") {
    return String(element.value || "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }

  return element.value.trim();
}

let activeFormSubmit = null;

qs("#modal-form").addEventListener("submit", async (event) => {
  event.preventDefault();

  if (typeof activeFormSubmit === "function") {
    await activeFormSubmit();
  }
});

qs("#form-close").addEventListener("click", closeFormModal);
qs("#form-cancel").addEventListener("click", closeFormModal);

function closeFormModal() {
  hide(qs("#form-overlay"));
  activeFormSubmit = null;
}

function openFormModal({
  title,
  fields,
  data = {},
  tagFields = [],
  onSubmit
}) {
  setText(qs("#form-title"), title);
  hide(qs("#form-error"));

  const body = qs("#form-body");
  body.innerHTML = `<div class="form-grid">${fields
    .map((field) =>
      fieldHtml(field, tagFields.includes(field.key) && Array.isArray(data[field.key])
        ? data[field.key].join(",")
        : data[field.key])
    )
    .join("")}</div>`;

  show(qs("#form-overlay"));

  activeFormSubmit = async () => {
    const result = {};

    for (const field of fields) {
      result[field.key] = tagFields.includes(field.key)
        ? readFieldValue({ ...field, type: "tags" }, body)
        : readFieldValue(field, body);
    }

    const saveButton = qs("#form-save");
    setButtonBusy(saveButton, true, "Saving…");

    try {
      await onSubmit(result);
      closeFormModal();
    } catch (error) {
      const errorBox = qs("#form-error");
      setText(errorBox, error.message || "The request failed.");
      show(errorBox);
    } finally {
      setButtonBusy(saveButton, false);
    }
  };
}

/* -------------------------------------------------------------------------- */
/* Generic realtime collection list                                          */
/* -------------------------------------------------------------------------- */

function listenCollection(name, callback, { limitValue = 300 } = {}) {
  const unsubscribe = onSnapshot(
    query(collection(db, name), fsLimit(limitValue)),
    (snapshot) => {
      const rows = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));

      rows.sort((a, b) => {
        const orderDiff = Number(a.order || 0) - Number(b.order || 0);
        if (orderDiff !== 0) return orderDiff;

        return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
      });

      callback(rows);
    },
    () => callback([])
  );

  track(unsubscribe);
}

/* -------------------------------------------------------------------------- */
/* Generic CRUD module                                                       */
/* -------------------------------------------------------------------------- */

function renderCrudModule(root, config) {
  root.innerHTML = `
    <div class="card">
      <div class="toolbar">
        <input class="input grow" id="crud-search" type="search" placeholder="Search by title">
        <button class="btn btn-primary" id="crud-add">+ Add new</button>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Title</th>
              <th>Order</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody id="crud-rows"></tbody>
        </table>
      </div>

      <div class="empty" id="crud-empty" hidden>No items yet.</div>
    </div>
  `;

  let rows = [];
  let searchTerm = "";

  const titleKey = config.titleField || "title";

  function renderRows() {
    const body = qs("#crud-rows", root);
    const empty = qs("#crud-empty", root);
    body.innerHTML = "";

    const filtered = rows.filter((row) =>
      !searchTerm || String(row[titleKey] || "").toLowerCase().includes(searchTerm)
    );

    if (!filtered.length) {
      show(empty);
      return;
    }

    hide(empty);

    for (const row of filtered) {
      const tr = document.createElement("tr");

      tr.innerHTML = `
        <td>${escapeHtml(row[titleKey] || row.code || row.id)}</td>
        <td>${escapeHtml(row.order ?? "—")}</td>
        <td><span class="chip ${row.enabled === false ? "chip-red" : "chip-green"}">${row.enabled === false ? "Disabled" : "Enabled"}</span></td>
        <td>
          <div class="actions">
            <button class="btn btn-small" data-action="edit">Edit</button>
            <button class="btn btn-small" data-action="toggle">${row.enabled === false ? "Enable" : "Disable"}</button>
            <button class="btn btn-small btn-danger" data-action="delete">Delete</button>
          </div>
        </td>
      `;

      tr.querySelector('[data-action="edit"]').addEventListener("click", () => openEdit(row));
      tr.querySelector('[data-action="toggle"]').addEventListener("click", () => toggleEnabled(row));
      tr.querySelector('[data-action="delete"]').addEventListener("click", () => deleteRow(row));

      body.append(tr);
    }
  }

  async function openEdit(row) {
    let secretData = {};

    if (config.secretCollection && row?.id) {
      try {
        const snapshot = await getDoc(doc(db, config.secretCollection, row.id));
        if (snapshot.exists()) secretData = snapshot.data();
      } catch {
        // Keep secretData empty if the read fails.
      }
    }

    openFormModal({
      title: row ? `Edit: ${row[titleKey] || row.id}` : "Add new",
      fields: config.fields,
      data: { ...row, ...secretData },
      tagFields: config.tagFields || [],
      onSubmit: async (values) => {
        await callApi("admin.content.upsert", {
          collection: config.collection,
          id: row?.id || "",
          data: values
        });

        toast("Saved.", "success");
      }
    });
  }

  async function toggleEnabled(row) {
    try {
      await callApi("admin.content.upsert", {
        collection: config.collection,
        id: row.id,
        data: { enabled: row.enabled === false }
      });

      toast("Updated.", "success");
    } catch (error) {
      toast(error.message, "error");
    }
  }

  async function deleteRow(row) {
    const confirmed = await confirmBox({
      title: "Delete item",
      message: `Delete "${row[titleKey] || row.id}"? This cannot be undone.`
    });

    if (!confirmed) return;

    try {
      await callApi("admin.content.delete", {
        collection: config.collection,
        id: row.id
      });

      toast("Deleted.", "success");
    } catch (error) {
      toast(error.message, "error");
    }
  }

  qs("#crud-add", root).addEventListener("click", () => openEdit(null));

  qs("#crud-search", root).addEventListener("input", (event) => {
    searchTerm = event.target.value.trim().toLowerCase();
    renderRows();
  });

  listenCollection(config.collection, (nextRows) => {
    rows = nextRows;
    renderRows();
  });
}

/* -------------------------------------------------------------------------- */
/* Module: Dashboard                                                         */
/* -------------------------------------------------------------------------- */

function renderDashboard(root) {
  root.innerHTML = `
    <div class="stat-grid" id="dashboard-stats">
      <div class="stat"><span>Total users</span><strong id="stat-totalUsers">0</strong></div>
      <div class="stat"><span>Total referrals</span><strong id="stat-totalReferrals">0</strong></div>
      <div class="stat"><span>Total tasks</span><strong id="stat-totalTasks">0</strong></div>
      <div class="stat"><span>Total unlocks</span><strong id="stat-totalUnlocks">0</strong></div>
      <div class="stat"><span>Total ads</span><strong id="stat-totalAds">0</strong></div>
      <div class="stat"><span>Coins issued</span><strong id="stat-coinsIssued">0</strong></div>
      <div class="stat"><span>Pending withdrawals</span><strong id="stat-pendingWithdrawals">0</strong></div>
      <div class="stat"><span>Approved withdrawals</span><strong id="stat-approvedWithdrawals">0</strong></div>
      <div class="stat"><span>Rejected withdrawals</span><strong id="stat-rejectedWithdrawals">0</strong></div>
    </div>
    <div class="card">
      <h3>Welcome</h3>
      <p class="muted">Signed in as ${escapeHtml(state.email)}, role: ${escapeHtml(state.role)}.</p>
    </div>
  `;

  const unsubscribe = onSnapshot(
    doc(db, "stats", "totals"),
    (snapshot) => {
      const data = snapshot.exists() ? snapshot.data() : {};

      setText(qs("#stat-totalUsers", root), formatNumber(data.totalUsers));
      setText(qs("#stat-totalReferrals", root), formatNumber(data.totalReferrals));
      setText(qs("#stat-totalTasks", root), formatNumber(data.totalTasks));
      setText(qs("#stat-totalUnlocks", root), formatNumber(data.totalUnlocks));
      setText(qs("#stat-totalAds", root), formatNumber(data.totalAds));
      setText(qs("#stat-coinsIssued", root), formatNumber(data.coinsIssued));
      setText(qs("#stat-pendingWithdrawals", root), formatNumber(data.pendingWithdrawals));
      setText(qs("#stat-approvedWithdrawals", root), formatNumber(data.approvedWithdrawals));
      setText(qs("#stat-rejectedWithdrawals", root), formatNumber(data.rejectedWithdrawals));
    },
    () => {}
  );

  track(unsubscribe);
}

/* -------------------------------------------------------------------------- */
/* Module: Setup checklist                                                   */
/* -------------------------------------------------------------------------- */

async function renderSetup(root) {
  root.innerHTML = `<div class="card"><p class="muted">Checking…</p></div>`;

  const checks = [];

  try {
    const response = await fetch(API, { method: "GET" });
    const health = await response.json();

    checks.push(["Server reachable", true]);
    checks.push(["BOT_TOKEN set", Boolean(health.hasBot)]);
    checks.push(["Firebase private key set", Boolean(health.hasKey)]);
    checks.push(["Firebase API key set", Boolean(health.hasApiKey)]);
    checks.push(["Firebase client email set", Boolean(health.hasClientEmail)]);
    checks.push(["Firebase project ID set", Boolean(health.hasProjectId)]);
    checks.push(["AD_SECRET set", Boolean(health.hasAdSecret)]);
    checks.push(["TG_WEBHOOK_SECRET set", Boolean(health.hasWebhookSecret)]);
    checks.push(["IP_SALT set", Boolean(health.hasIpSalt)]);
  } catch {
    checks.push(["Server reachable", false]);
  }

  try {
    const settingsSnapshot = await getDoc(doc(db, "settings", "app"));
    const settings = settingsSnapshot.exists() ? settingsSnapshot.data() : null;

    checks.push(["Settings saved", Boolean(settings)]);
    checks.push(["Bot username set", Boolean(settings?.botUsername)]);
  } catch {
    checks.push(["Settings saved", false]);
  }

  try {
    const adsSnapshot = await getDocs(
      query(collection(db, "video_ads"), where("enabled", "==", true), fsLimit(1))
    );
    checks.push(["At least one ad provider enabled", !adsSnapshot.empty]);
  } catch {
    checks.push(["At least one ad provider enabled", false]);
  }

  try {
    const taskSnapshot = await getDocs(
      query(collection(db, "partner_tasks"), fsLimit(1))
    );
    checks.push(["At least one partner task exists", !taskSnapshot.empty]);
  } catch {
    checks.push(["At least one partner task exists", false]);
  }

  try {
    const linkSnapshot = await getDocs(
      query(collection(db, "viral_links"), fsLimit(1))
    );
    checks.push(["At least one viral link exists", !linkSnapshot.empty]);
  } catch {
    checks.push(["At least one viral link exists", false]);
  }

  root.innerHTML = `
    <div class="card">
      <h3>Setup checklist</h3>
      ${checks
        .map(
          ([label, ok]) => `
        <div class="check-row">
          <span>${escapeHtml(label)}</span>
          <span class="chip ${ok ? "chip-green" : "chip-red"}">${ok ? "OK" : "Missing"}</span>
        </div>
      `
        )
        .join("")}
    </div>
  `;
}

/* -------------------------------------------------------------------------- */
/* Module: Settings                                                          */
/* -------------------------------------------------------------------------- */

function renderSettings(root) {
  root.innerHTML = `<div class="card"><p class="muted">Loading…</p></div>`;

  const unsubscribe = onSnapshot(
    doc(db, "settings", "app"),
    (snapshot) => {
      const data = snapshot.exists() ? snapshot.data() : {};
      paintSettingsForm(root, data);
    },
    () => {}
  );

  track(unsubscribe);
}

function paintSettingsForm(root, data) {
  const colors = data.colors || {};
  const rewards = data.rewards || {};
  const withdrawal = data.withdrawal || {};

  root.innerHTML = `
    <form id="settings-form">
      <div class="card">
        <h3>General</h3>
        <div class="form-grid">
          <label class="field"><span>App name</span><input class="input" name="name" value="${escapeHtml(data.name || "MMS CLUB")}"></label>
          <label class="field"><span>Bot username</span><input class="input" name="botUsername" value="${escapeHtml(data.botUsername || "")}"></label>
          <label class="field"><span>Coin label</span><input class="input" name="coinLabel" value="${escapeHtml(data.coinLabel || "Coins")}"></label>
          <label class="field"><span>Support link</span><input class="input" name="supportUrl" value="${escapeHtml(data.supportUrl || "")}"></label>
          <label class="field wide"><span>Announcement</span><textarea name="announcement">${escapeHtml(data.announcement || "")}</textarea></label>
        </div>
      </div>

      <div class="card">
        <h3>Rewards</h3>
        <div class="form-grid">
          <label class="field"><span>Referral reward</span><input class="input" type="number" name="rewards.referral" value="${Number(rewards.referral || 20)}"></label>
          <label class="field"><span>Ad set reward</span><input class="input" type="number" name="rewards.adSet" value="${Number(rewards.adSet || 20)}"></label>
          <label class="field"><span>Ads per set</span><input class="input" type="number" name="rewards.adsPerSet" value="${Number(rewards.adsPerSet || 2)}"></label>
          <label class="field"><span>Daily ad sets limit</span><input class="input" type="number" name="rewards.dailyAdSets" value="${Number(rewards.dailyAdSets || 5)}"></label>
        </div>
      </div>

      <div class="card">
        <h3>Withdrawal</h3>
        <div class="form-grid">
          <label class="field"><span>Methods (comma separated)</span><input class="input" name="withdrawal.methods" value="${escapeHtml((withdrawal.methods || []).join(","))}"></label>
          <label class="field"><span>Minimum</span><input class="input" type="number" name="withdrawal.minimum" value="${Number(withdrawal.minimum || 100)}"></label>
          <label class="field"><span>Maximum (0 = no limit)</span><input class="input" type="number" name="withdrawal.maximum" value="${Number(withdrawal.maximum || 0)}"></label>
          <label class="field"><span>Required referrals</span><input class="input" type="number" name="withdrawal.requiredReferrals" value="${Number(withdrawal.requiredReferrals || 15)}"></label>
          <label class="field"><span>Required unlocks</span><input class="input" type="number" name="withdrawal.requiredUnlocks" value="${Number(withdrawal.requiredUnlocks || 20)}"></label>
          <label class="field"><span>Required tasks today</span><input class="input" type="number" name="withdrawal.requiredTasksToday" value="${Number(withdrawal.requiredTasksToday || 30)}"></label>
          <label class="field wide"><span>Note shown with every request</span><textarea name="withdrawal.note">${escapeHtml(withdrawal.note || "Coins are virtual. Approval does not transfer real money.")}</textarea></label>
        </div>
      </div>

      <div class="card">
        <h3>Appearance</h3>
        <div class="form-grid">
          <label class="field"><span>Logo URL</span><input class="input" name="logoUrl" value="${escapeHtml(data.logoUrl || BRAND.logoUrl)}"></label>
          <label class="field"><span>Primary colour</span><input class="input" name="colors.primary" value="${escapeHtml(colors.primary || "#ff2d8f")}"></label>
          <label class="field"><span>Accent colour</span><input class="input" name="colors.accent" value="${escapeHtml(colors.accent || "#e8123c")}"></label>
          <label class="field"><span>Gold colour</span><input class="input" name="colors.gold" value="${escapeHtml(colors.gold || "#ffc933")}"></label>
          <label class="field"><span>Background colour</span><input class="input" name="colors.background" value="${escapeHtml(colors.background || "#0a0208")}"></label>
        </div>
      </div>

      <button class="btn btn-primary" id="settings-save" type="submit">Save all settings</button>
    </form>
  `;

  qs("#settings-form", root).addEventListener("submit", async (event) => {
    event.preventDefault();

    const form = event.target;
    const button = qs("#settings-save", root);
    setButtonBusy(button, true, "Saving…");

    const payload = {
      name: form.name.value.trim(),
      botUsername: form.botUsername.value.trim().replace(/^@/, ""),
      coinLabel: form.coinLabel.value.trim(),
      supportUrl: form.supportUrl.value.trim(),
      announcement: form.announcement.value.trim(),
      logoUrl: form.logoUrl.value.trim(),
      colors: {
        primary: form["colors.primary"].value.trim(),
        accent: form["colors.accent"].value.trim(),
        gold: form["colors.gold"].value.trim(),
        background: form["colors.background"].value.trim()
      },
      rewards: {
        referral: Number(form["rewards.referral"].value || 0),
        adSet: Number(form["rewards.adSet"].value || 0),
        adsPerSet: Math.max(1, Number(form["rewards.adsPerSet"].value || 1)),
        dailyAdSets: Number(form["rewards.dailyAdSets"].value || 0)
      },
      withdrawal: {
        methods: form["withdrawal.methods"].value
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
        minimum: Number(form["withdrawal.minimum"].value || 1),
        maximum: Number(form["withdrawal.maximum"].value || 0),
        requiredReferrals: Number(form["withdrawal.requiredReferrals"].value || 0),
        requiredUnlocks: Number(form["withdrawal.requiredUnlocks"].value || 0),
        requiredTasksToday: Number(form["withdrawal.requiredTasksToday"].value || 0),
        note: form["withdrawal.note"].value.trim()
      }
    };

    try {
      await callApi("admin.settings", { doc: "app", settings: payload });
      toast("Settings saved.", "success");
    } catch (error) {
      toast(error.message, "error");
    } finally {
      setButtonBusy(button, false);
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Module: Ad providers                                                     */
/* -------------------------------------------------------------------------- */

const AD_PROVIDER_IDS = ["adsgram", "monetag", "gigapub"];

function renderAdProviders(root) {
  root.innerHTML = AD_PROVIDER_IDS.map(
    (id) => `
      <div class="card" id="adprovider-card-${id}">
        <h3>${id}</h3>
        <p class="muted">Loading…</p>
      </div>
    `
  ).join("");

  for (const id of AD_PROVIDER_IDS) {
    const unsubscribe = onSnapshot(
      doc(db, "video_ads", id),
      (snapshot) => {
        paintAdProviderCard(root, id, snapshot.exists() ? snapshot.data() : {});
      },
      () => {}
    );

    track(unsubscribe);
  }
}

function paintAdProviderCard(root, id, data) {
  const card = qs(`#adprovider-card-${id}`, root);

  if (!card) return;

  const postbackUrl = `${location.origin}/adreward?secret=YOUR_AD_SECRET&provider=${id}&userid={userid}&txid={txid}`;

  card.innerHTML = `
    <h3>${id} <span class="chip ${data.enabled === false ? "chip-red" : "chip-green"}">${data.enabled === false ? "Disabled" : "Enabled"}</span></h3>

    <form id="adprovider-form-${id}">
      <div class="form-grid">
        <label class="check wide">
          <input type="checkbox" name="enabled" ${data.enabled === false ? "" : "checked"}>
          Enabled
        </label>
        <label class="field"><span>Provider block/zone/project ID</span><input class="input" name="providerId" value="${escapeHtml(data.providerId || "")}"></label>
        <label class="field"><span>SDK script URL</span><input class="input" name="sdkUrl" value="${escapeHtml(data.sdkUrl || "")}"></label>
        <label class="field"><span>SDK function name (if any)</span><input class="input" name="functionName" value="${escapeHtml(data.functionName || "")}"></label>
        <label class="field"><span>Order (lower tries first)</span><input class="input" type="number" name="order" value="${Number(data.order ?? AD_PROVIDER_IDS.indexOf(id))}"></label>
        <label class="field"><span>Reward per set</span><input class="input" type="number" name="reward" value="${Number(data.reward || 20)}"></label>
        <label class="field"><span>Ads per set</span><input class="input" type="number" name="adsPerSet" value="${Number(data.adsPerSet || 2)}"></label>
        <label class="field"><span>Daily reward limit</span><input class="input" type="number" name="dailyLimit" value="${Number(data.dailyLimit || 5)}"></label>
        <label class="check wide">
          <input type="checkbox" name="clientCallbackMode" ${data.clientCallbackMode === false ? "" : "checked"}>
          Pay on client callback (turn OFF only if this provider sends a server postback)
        </label>
      </div>

      <div class="field" style="margin-top:12px">
        <span>Postback URL template (paste your own AD_SECRET from Cloudflare)</span>
        <input class="input" readonly value="${escapeHtml(postbackUrl)}">
      </div>

      <button class="btn btn-primary" type="submit" style="margin-top:12px">Save ${id}</button>
    </form>
  `;

  qs(`#adprovider-form-${id}`, card).addEventListener("submit", async (event) => {
    event.preventDefault();

    const form = event.target;
    const button = form.querySelector('button[type="submit"]');
    setButtonBusy(button, true, "Saving…");

    const payload = {
      enabled: form.enabled.checked,
      providerId: form.providerId.value.trim(),
      sdkUrl: form.sdkUrl.value.trim(),
      functionName: form.functionName.value.trim(),
      order: Number(form.order.value || 0),
      reward: Number(form.reward.value || 0),
      adsPerSet: Math.max(1, Number(form.adsPerSet.value || 1)),
      dailyLimit: Number(form.dailyLimit.value || 0),
      clientCallbackMode: form.clientCallbackMode.checked
    };

    try {
      await callApi("admin.content.upsert", {
        collection: "video_ads",
        id,
        data: payload
      });

      toast(`${id} saved.`, "success");
    } catch (error) {
      toast(error.message, "error");
    } finally {
      setButtonBusy(button, false);
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Module: App layout                                                       */
/* -------------------------------------------------------------------------- */

function renderLayout(root) {
  root.innerHTML = `<div class="card"><p class="muted">Loading…</p></div>`;

  const unsubscribe = onSnapshot(
    doc(db, "settings", "app"),
    (snapshot) => {
      const data = snapshot.exists() ? snapshot.data() : {};
      paintLayoutForm(root, data);
    },
    () => {}
  );

  track(unsubscribe);
}

function paintLayoutForm(root, data) {
  const layout = data.layout || {};
  const tabs = layout.tabs || {};

  root.innerHTML = `
    <form id="layout-form" class="card">
      <h3>Home sections</h3>
      <label class="check-row"><span>Banner slider</span><input type="checkbox" name="showBannerSlider" ${layout.showBannerSlider !== false ? "checked" : ""}></label>
      <label class="check-row"><span>Stat tiles</span><input type="checkbox" name="showStats" ${layout.showStats !== false ? "checked" : ""}></label>
      <label class="check-row"><span>Search and Trending / Latest switch</span><input type="checkbox" name="showSearch" ${layout.showSearch !== false ? "checked" : ""}></label>
      <label class="check-row"><span>Floating GIF promos</span><input type="checkbox" name="showFloatingPromos" ${layout.showFloatingPromos !== false ? "checked" : ""}></label>

      <h3 style="margin-top:18px">Tabs</h3>
      <label class="check-row"><span>Home tab</span><input type="checkbox" name="tab.home" ${tabs.home !== false ? "checked" : ""}></label>
      <label class="check-row"><span>Earn tab</span><input type="checkbox" name="tab.earn" ${tabs.earn !== false ? "checked" : ""}></label>
      <label class="check-row"><span>Refer tab</span><input type="checkbox" name="tab.refer" ${tabs.refer !== false ? "checked" : ""}></label>
      <label class="check-row"><span>Profile tab</span><input type="checkbox" name="tab.profile" ${tabs.profile !== false ? "checked" : ""}></label>

      <button class="btn btn-primary" id="layout-save" type="submit" style="margin-top:16px">Save layout</button>
    </form>
  `;

  qs("#layout-form", root).addEventListener("submit", async (event) => {
    event.preventDefault();

    const form = event.target;
    const button = qs("#layout-save", root);
    setButtonBusy(button, true, "Saving…");

    try {
      await callApi("admin.settings", {
        doc: "app",
        settings: {
          layout: {
            showBannerSlider: form.showBannerSlider.checked,
            showStats: form.showStats.checked,
            showSearch: form.showSearch.checked,
            showFloatingPromos: form.showFloatingPromos.checked,
            tabs: {
              home: form["tab.home"].checked,
              earn: form["tab.earn"].checked,
              refer: form["tab.refer"].checked,
              profile: form["tab.profile"].checked
            }
          }
        }
      });

      toast("Layout saved.", "success");
    } catch (error) {
      toast(error.message, "error");
    } finally {
      setButtonBusy(button, false);
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Module: App texts                                                         */
/* -------------------------------------------------------------------------- */

async function renderTexts(root) {
  root.innerHTML = `<div class="card"><p class="muted">Loading text keys…</p></div>`;

  const { getDefaultTexts } = await import("/i18n.js");
  const defaults = getDefaultTexts();

  const unsubscribe = onSnapshot(
    doc(db, "settings", "ui"),
    (snapshot) => {
      const stored = snapshot.exists() ? snapshot.data() : {};
      paintTextsEditor(root, defaults, stored.texts || {});
    },
    () => paintTextsEditor(root, defaults, {})
  );

  track(unsubscribe);
}

function paintTextsEditor(root, defaults, overrides) {
  const keys = Object.keys(defaults).sort();

  root.innerHTML = `
    <div class="card">
      <div class="toolbar">
        <input class="input grow" id="text-filter" type="search" placeholder="Filter text keys">
        <button class="btn btn-primary" id="texts-save" type="button">Save text overrides</button>
      </div>

      <p class="muted" style="margin-bottom:12px">
        Empty fields keep the built-in text. These labels update live in the user app.
      </p>

      <form id="texts-form">
        <div id="texts-list"></div>
      </form>
    </div>
  `;

  const list = qs("#texts-list", root);
  let filter = "";

  function renderRows() {
    list.innerHTML = "";

    for (const key of keys) {
      if (filter && !key.toLowerCase().includes(filter)) continue;

      const item = overrides[key] || {};
      const fallback = defaults[key];

      const card = document.createElement("div");
      card.className = "card";
      card.style.marginBottom = "10px";

      card.innerHTML = `
        <h3>${escapeHtml(key)}</h3>
        <div class="form-grid">
          <label class="field">
            <span>English</span>
            <textarea name="${escapeHtml(key)}.en" placeholder="${escapeHtml(fallback.en || "")}">${escapeHtml(item.en || "")}</textarea>
          </label>
          <label class="field">
            <span>বাংলা</span>
            <textarea name="${escapeHtml(key)}.bn" placeholder="${escapeHtml(fallback.bn || "")}">${escapeHtml(item.bn || "")}</textarea>
          </label>
          <label class="field">
            <span>हिन्दी</span>
            <textarea name="${escapeHtml(key)}.hi" placeholder="${escapeHtml(fallback.hi || "")}">${escapeHtml(item.hi || "")}</textarea>
          </label>
        </div>
      `;

      list.append(card);
    }

    if (!list.children.length) {
      list.innerHTML = `<div class="empty">No matching text keys.</div>`;
    }
  }

  qs("#text-filter", root).addEventListener("input", (event) => {
    filter = event.target.value.trim().toLowerCase();
    renderRows();
  });

  qs("#texts-save", root).addEventListener("click", async () => {
    const button = qs("#texts-save", root);
    setButtonBusy(button, true, "Saving…");

    const form = qs("#texts-form", root);
    const formData = new FormData(form);
    const next = {};

    for (const key of keys) {
      const en = String(formData.get(`${key}.en`) || "").trim();
      const bn = String(formData.get(`${key}.bn`) || "").trim();
      const hi = String(formData.get(`${key}.hi`) || "").trim();

      if (en || bn || hi) {
        next[key] = { en, bn, hi };
      }
    }

    try {
      await callApi("admin.settings", {
        doc: "ui",
        settings: { texts: next }
      });

      toast("App texts saved.", "success");
    } catch (error) {
      toast(error.message, "error");
    } finally {
      setButtonBusy(button, false);
    }
  });

  renderRows();
}

/* -------------------------------------------------------------------------- */
/* Module: Users                                                             */
/* -------------------------------------------------------------------------- */

function renderUsers(root) {
  root.innerHTML = `
    <div class="card">
      <div class="toolbar">
        <input class="input grow" id="user-search" type="search" placeholder="Search by name, username, Telegram ID or UID">
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>User</th>
              <th>Telegram ID</th>
              <th>Balance</th>
              <th>Referrals</th>
              <th>Unlocks</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody id="users-rows"></tbody>
        </table>
      </div>

      <div class="empty" id="users-empty" hidden>No users found.</div>
    </div>
  `;

  let rows = [];
  let search = "";

  function renderRows() {
    const body = qs("#users-rows", root);
    const empty = qs("#users-empty", root);
    body.innerHTML = "";

    const filtered = rows.filter((user) => {
      const haystack = [
        user.uid,
        user.firstName,
        user.lastName,
        user.username,
        user.tgId
      ].join(" ").toLowerCase();

      return !search || haystack.includes(search);
    });

    if (!filtered.length) {
      show(empty);
      return;
    }

    hide(empty);

    for (const user of filtered) {
      const tr = document.createElement("tr");

      tr.innerHTML = `
        <td>
          <strong>${escapeHtml([user.firstName, user.lastName].filter(Boolean).join(" ") || "User")}</strong><br>
          <span class="muted">@${escapeHtml(user.username || "—")}</span><br>
          <span class="muted">${escapeHtml(user.uid)}</span>
        </td>
        <td>${escapeHtml(user.tgId || "—")}</td>
        <td>${formatNumber(user.balance)} / reserved ${formatNumber(user.reservedBalance)}</td>
        <td>${formatNumber(user.referralCount)}</td>
        <td>${formatNumber(user.unlockCount)}</td>
        <td><span class="chip ${user.blocked ? "chip-red" : "chip-green"}">${user.blocked ? "Blocked" : "Active"}</span></td>
        <td>
          <div class="actions">
            <button class="btn btn-small" data-action="view">View</button>
            <button class="btn btn-small" data-action="adjust">Adjust coins</button>
            <button class="btn btn-small ${user.blocked ? "btn-success" : "btn-danger"}" data-action="block">${user.blocked ? "Unblock" : "Block"}</button>
          </div>
        </td>
      `;

      tr.querySelector('[data-action="view"]').addEventListener("click", () => openUserDetails(user));
      tr.querySelector('[data-action="adjust"]').addEventListener("click", () => openCoinAdjust(user));
      tr.querySelector('[data-action="block"]').addEventListener("click", () => setUserBlocked(user));

      body.append(tr);
    }
  }

  qs("#user-search", root).addEventListener("input", (event) => {
    search = event.target.value.trim().toLowerCase();
    renderRows();
  });

  listenCollection("users", (nextRows) => {
    rows = nextRows.sort(
      (a, b) =>
        new Date(b.lastActiveAt || b.createdAt || 0).getTime() -
        new Date(a.lastActiveAt || a.createdAt || 0).getTime()
    );

    renderRows();
  });
}

async function openUserDetails(user) {
  const [transactions, referrals] = await Promise.all([
    getDocs(query(collection(db, "transactions"), where("uid", "==", user.uid), fsLimit(15))),
    getDocs(query(collection(db, "referrals"), where("referrerUid", "==", user.uid), fsLimit(15)))
  ]);

  const txRows = transactions.docs.map((item) => item.data());
  const referralRows = referrals.docs.map((item) => item.data());

  openFormModal({
    title: `User: ${user.firstName || user.uid}`,
    fields: [
      { key: "summary", label: "Summary", type: "textarea", wide: true }
    ],
    data: {
      summary: [
        `UID: ${user.uid}`,
        `Telegram ID: ${user.tgId || "—"}`,
        `Username: @${user.username || "—"}`,
        `Balance: ${formatNumber(user.balance)} coins`,
        `Reserved: ${formatNumber(user.reservedBalance)} coins`,
        `Total earned: ${formatNumber(user.totalEarned)} coins`,
        `Completed tasks: ${formatNumber(user.completedTasks)}`,
        `Unlocks: ${formatNumber(user.unlockCount)}`,
        `Qualified referrals: ${formatNumber(user.referralCount)}`,
        `Pending referrals: ${formatNumber(user.pendingReferralCount)}`,
        "",
        "Recent transactions:",
        ...txRows.map((tx) => `${tx.type || "tx"} | ${tx.amount || 0} | ${formatDate(tx.createdAt)}`),
        "",
        "Recent referrals:",
        ...referralRows.map((ref) => `${ref.referredUid || ref.uid || "user"} | ${ref.status || "pending"} | ${formatDate(ref.createdAt)}`)
      ].join("\n")
    },
    onSubmit: async () => closeFormModal()
  });

  qs("#form-save").hidden = true;
}

function openCoinAdjust(user) {
  qs("#form-save").hidden = false;

  openFormModal({
    title: `Adjust coins: ${user.firstName || user.uid}`,
    fields: [
      { key: "amount", label: "Amount (positive or negative)", type: "number" },
      { key: "reason", label: "Reason", type: "textarea", wide: true }
    ],
    data: { amount: 0, reason: "" },
    onSubmit: async (values) => {
      await callApi("admin.users.adjustCoins", {
        uid: user.uid,
        amount: Number(values.amount),
        reason: values.reason
      });

      toast("Coins adjusted.", "success");
    }
  });
}

async function setUserBlocked(user) {
  const blocked = !user.blocked;
  const confirmed = await confirmBox({
    title: blocked ? "Block user" : "Unblock user",
    message: `${blocked ? "Block" : "Unblock"} ${user.firstName || user.uid}?`,
    danger: blocked
  });

  if (!confirmed) return;

  try {
    await callApi("admin.users.setBlocked", {
      uid: user.uid,
      blocked
    });

    toast(blocked ? "User blocked." : "User unblocked.", "success");
  } catch (error) {
    toast(error.message, "error");
  }
}

/* -------------------------------------------------------------------------- */
/* Module: Withdrawals                                                       */
/* -------------------------------------------------------------------------- */

function renderWithdrawals(root) {
  root.innerHTML = `
    <div class="card">
      <div class="toolbar">
        <select class="input" id="withdrawal-filter">
          <option value="">All statuses</option>
          <option value="pending">Pending</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
        </select>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>User</th>
              <th>Telegram ID</th>
              <th>Coins</th>
              <th>Method</th>
              <th>Wallet</th>
              <th>Date</th>
              <th>Status</th>
              <th>Admin note</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody id="withdrawal-rows"></tbody>
        </table>
      </div>

      <div class="empty" id="withdrawal-empty" hidden>No withdrawal requests.</div>
    </div>
  `;

  let rows = [];
  let statusFilter = "";

  function renderRows() {
    const body = qs("#withdrawal-rows", root);
    const empty = qs("#withdrawal-empty", root);
    body.innerHTML = "";

    const filtered = rows.filter((row) => !statusFilter || row.status === statusFilter);

    if (!filtered.length) {
      show(empty);
      return;
    }

    hide(empty);

    for (const row of filtered) {
      const pending = row.status === "pending";
      const tr = document.createElement("tr");

      tr.innerHTML = `
        <td><strong>${escapeHtml(row.name || "User")}</strong><br><span class="muted">@${escapeHtml(row.username || "—")}</span></td>
        <td>${escapeHtml(row.tgId || "—")}</td>
        <td>${formatNumber(row.amount)}</td>
        <td>${escapeHtml(row.method || "—")}</td>
        <td>${escapeHtml(row.wallet || "—")}</td>
        <td>${formatDate(row.createdAt)}</td>
        <td><span class="chip ${row.status === "approved" ? "chip-green" : row.status === "rejected" ? "chip-red" : ""}">${escapeHtml(row.status || "pending")}</span></td>
        <td>${escapeHtml(row.adminNote || "—")}</td>
        <td>
          <div class="actions">
            ${
              pending && state.role !== "support"
                ? `
                  <button class="btn btn-small btn-success" data-action="approve">Approve</button>
                  <button class="btn btn-small btn-danger" data-action="reject">Reject</button>
                `
                : `<span class="muted">—</span>`
            }
          </div>
        </td>
      `;

      tr.querySelector('[data-action="approve"]')?.addEventListener("click", () => reviewWithdrawal(row, "approved"));
      tr.querySelector('[data-action="reject"]')?.addEventListener("click", () => reviewWithdrawal(row, "rejected"));

      body.append(tr);
    }
  }

  qs("#withdrawal-filter", root).addEventListener("change", (event) => {
    statusFilter = event.target.value;
    renderRows();
  });

  listenCollection("withdrawals", (nextRows) => {
    rows = nextRows.sort(
      (a, b) =>
        new Date(b.createdAt || 0).getTime() -
        new Date(a.createdAt || 0).getTime()
    );

    renderRows();
  });
}

function reviewWithdrawal(row, decision) {
  openFormModal({
    title: decision === "approved" ? "Approve request" : "Reject request",
    fields: [
      {
        key: "note",
        label: "Admin note shown to the user",
        type: "textarea",
        wide: true,
        help: "Use neutral wording. Do not say money was sent."
      }
    ],
    data: {
      note: decision === "approved"
        ? "Your request was approved."
        : "Your request was rejected."
    },
    onSubmit: async (values) => {
      await callApi("admin.withdrawals.decide", {
        requestId: row.id,
        decision,
        note: values.note
      });

      toast(`Request ${decision}.`, "success");
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Module configs                                                            */
/* -------------------------------------------------------------------------- */

const CRUD_CONFIGS = {
  links: {
    collection: "viral_links",
    secretCollection: "link_secrets",
    titleField: "title",
    tagFields: ["requiredTasks"],
    fields: [
      { key: "title", label: "Title" },
      { key: "description", label: "Description", type: "textarea", wide: true },
      { key: "thumbnailUrl", label: "Thumbnail URL", type: "url" },
      { key: "bannerUrl", label: "Banner URL", type: "url" },
      { key: "episodeBadge", label: "Episode badge" },
      { key: "requiredTasks", label: "Required partner task IDs (comma separated)", wide: true },
      { key: "unlockUrl", label: "Hidden unlock URL", type: "url", wide: true },
      { key: "fileCode", label: "Linked bot file code" },
      { key: "order", label: "Order", type: "number" },
      { key: "enabled", label: "Enabled", type: "checkbox", default: true }
    ]
  },

  partner_tasks: {
    collection: "partner_tasks",
    fields: [
      { key: "title", label: "Title" },
      { key: "description", label: "Description", type: "textarea", wide: true },
      { key: "linkUrl", label: "Task link URL", type: "url", wide: true },
      { key: "reward", label: "Reward", type: "number", default: 20 },
      { key: "minSeconds", label: "Minimum seconds before claim", type: "number", default: 15 },
      { key: "order", label: "Order", type: "number" },
      { key: "enabled", label: "Enabled", type: "checkbox", default: true }
    ]
  },

  verification_tasks: {
    collection: "verification_tasks",
    secretCollection: "task_codes",
    fields: [
      { key: "title", label: "Title" },
      { key: "description", label: "Description", type: "textarea", wide: true },
      { key: "linkUrl", label: "Task link URL", type: "url", wide: true },
      { key: "reward", label: "Reward", type: "number", default: 20 },
      { key: "code", label: "Hidden verification code" },
      { key: "expiresAt", label: "Code expiry ISO datetime (optional)", help: "Example: 2026-12-31T18:00:00Z" },
      { key: "order", label: "Order", type: "number" },
      { key: "enabled", label: "Enabled", type: "checkbox", default: true }
    ]
  },

  banners: {
    collection: "banners",
    fields: [
      { key: "title", label: "Title" },
      { key: "imageUrl", label: "Image URL", type: "url", wide: true },
      { key: "linkUrl", label: "Click URL", type: "url", wide: true },
      { key: "order", label: "Order", type: "number" },
      { key: "enabled", label: "Enabled", type: "checkbox", default: true }
    ]
  },

  floaters: {
    collection: "floaters",
    fields: [
      { key: "title", label: "Name" },
      { key: "imageUrl", label: "GIF / image URL", type: "url", wide: true },
      { key: "linkUrl", label: "Click URL", type: "url", wide: true },
      {
        key: "position",
        label: "Position",
        type: "select",
        options: ["bottom-right", "bottom-left", "middle-right", "middle-left"],
        default: "bottom-right"
      },
      { key: "order", label: "Order", type: "number" },
      { key: "enabled", label: "Enabled", type: "checkbox", default: true }
    ]
  },

  milestones: {
    collection: "milestones",
    titleField: "target",
    fields: [
      { key: "target", label: "Referral target", type: "number" },
      { key: "bonus", label: "Bonus coins", type: "number" },
      { key: "order", label: "Order", type: "number" },
      { key: "enabled", label: "Enabled", type: "checkbox", default: true }
    ]
  },

  notifications: {
    collection: "notifications",
    fields: [
      { key: "title", label: "Title" },
      { key: "body", label: "Message", type: "textarea", wide: true },
      { key: "url", label: "Optional URL", type: "url", wide: true },
      { key: "order", label: "Order", type: "number" },
      { key: "enabled", label: "Enabled", type: "checkbox", default: true }
    ]
  },

  files: {
    collection: "files",
    titleField: "code",
    fields: [
      { key: "code", label: "Code / document ID", help: "If adding manually, also use this as the document ID." },
      { key: "title", label: "Title" },
      {
        key: "type",
        label: "Type",
        type: "select",
        options: ["video", "document", "photo", "animation", "audio"],
        default: "video"
      },
      { key: "fileId", label: "Telegram file_id", type: "textarea", wide: true },
      { key: "caption", label: "Caption", type: "textarea", wide: true },
      { key: "linkId", label: "Linked viral link ID (optional)" },
      { key: "protectContent", label: "Protect content", type: "checkbox" },
      { key: "downloads", label: "Downloads", type: "number", default: 0 },
      { key: "enabled", label: "Enabled", type: "checkbox", default: true }
    ]
  }
};

function renderCrudFromConfig(name) {
  return (root) => renderCrudModule(root, CRUD_CONFIGS[name]);
}

/* -------------------------------------------------------------------------- */
/* Read-only record modules                                                  */
/* -------------------------------------------------------------------------- */

function renderRecordModule(root, config) {
  root.innerHTML = `
    <div class="card">
      <div class="toolbar">
        <input class="input grow" id="record-search" type="search" placeholder="Filter visible rows">
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              ${config.columns.map((column) => `<th>${escapeHtml(column.label)}</th>`).join("")}
            </tr>
          </thead>
          <tbody id="record-rows"></tbody>
        </table>
      </div>

      <div class="empty" id="record-empty" hidden>No records.</div>
    </div>
  `;

  let rows = [];
  let search = "";

  function renderRows() {
    const body = qs("#record-rows", root);
    const empty = qs("#record-empty", root);
    body.innerHTML = "";

    const filtered = rows.filter((row) => {
      const haystack = Object.values(row).join(" ").toLowerCase();
      return !search || haystack.includes(search);
    });

    if (!filtered.length) {
      show(empty);
      return;
    }

    hide(empty);

    for (const row of filtered) {
      const tr = document.createElement("tr");

      tr.innerHTML = config.columns
        .map((column) => {
          const value = typeof column.value === "function"
            ? column.value(row)
            : row[column.key];

          return `<td>${escapeHtml(value ?? "—")}</td>`;
        })
        .join("");

      body.append(tr);
    }
  }

  qs("#record-search", root).addEventListener("input", (event) => {
    search = event.target.value.trim().toLowerCase();
    renderRows();
  });

  listenCollection(config.collection, (nextRows) => {
    rows = nextRows.sort(
      (a, b) =>
        new Date(b.createdAt || b.doneAt || b.updatedAt || 0).getTime() -
        new Date(a.createdAt || a.doneAt || a.updatedAt || 0).getTime()
    );

    renderRows();
  }, { limitValue: 500 });
}

const RECORD_CONFIGS = {
  transactions: {
    collection: "transactions",
    columns: [
      { label: "User", key: "uid" },
      { label: "Type", key: "type" },
      { label: "Amount", value: (row) => formatNumber(row.amount) },
      { label: "Created", value: (row) => formatDate(row.createdAt) }
    ]
  },
  referrals: {
    collection: "referrals",
    columns: [
      { label: "Referrer", key: "referrerUid" },
      { label: "Referred", key: "referredUid" },
      { label: "Status", key: "status" },
      { label: "Tasks", key: "qualifyingTasks" },
      { label: "Created", value: (row) => formatDate(row.createdAt) }
    ]
  },
  completions: {
    collection: "task_completions",
    columns: [
      { label: "User", key: "uid" },
      { label: "Kind", key: "kind" },
      { label: "Item", key: "itemId" },
      { label: "Done", value: (row) => row.done ? "Yes" : "No" },
      { label: "Done at", value: (row) => formatDate(row.doneAt) }
    ]
  },
  auditlog: {
    collection: "admin_logs",
    columns: [
      { label: "Admin", key: "uid" },
      { label: "Action", key: "action" },
      { label: "Target", key: "targetId" },
      { label: "Created", value: (row) => formatDate(row.createdAt) }
    ]
  }
};

function renderRecordFromConfig(name) {
  return (root) => renderRecordModule(root, RECORD_CONFIGS[name]);
}

/* -------------------------------------------------------------------------- */
/* Module: Admin roles                                                       */
/* -------------------------------------------------------------------------- */

function renderAdmins(root) {
  if (state.role !== "super") {
    root.innerHTML = `<div class="card empty">Only super admins can manage admin roles.</div>`;
    return;
  }

  root.innerHTML = `
    <div class="card">
      <div class="toolbar">
        <button class="btn btn-primary" id="admin-add">+ Add admin</button>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Firebase UID</th>
              <th>Email</th>
              <th>Name</th>
              <th>Role</th>
              <th>Telegram ID</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody id="admin-rows"></tbody>
        </table>
      </div>

      <div class="empty" id="admin-empty" hidden>No admins.</div>
    </div>
  `;

  let rows = [];

  function renderRows() {
    const body = qs("#admin-rows", root);
    const empty = qs("#admin-empty", root);
    body.innerHTML = "";

    if (!rows.length) {
      show(empty);
      return;
    }

    hide(empty);

    for (const admin of rows) {
      const tr = document.createElement("tr");

      tr.innerHTML = `
        <td>${escapeHtml(admin.id)}</td>
        <td>${escapeHtml(admin.email || "—")}</td>
        <td>${escapeHtml(admin.name || "—")}</td>
        <td><span class="chip">${escapeHtml(admin.role || "super")}</span></td>
        <td>${escapeHtml(admin.tgId || "—")}</td>
        <td><span class="chip ${admin.enabled === false ? "chip-red" : "chip-green"}">${admin.enabled === false ? "Disabled" : "Enabled"}</span></td>
        <td>
          <div class="actions">
            <button class="btn btn-small" data-action="edit">Edit</button>
            <button class="btn btn-small btn-danger" data-action="delete">Delete</button>
          </div>
        </td>
      `;

      tr.querySelector('[data-action="edit"]').addEventListener("click", () => openAdminForm(admin));
      tr.querySelector('[data-action="delete"]').addEventListener("click", () => deleteAdmin(admin));

      body.append(tr);
    }
  }

  qs("#admin-add", root).addEventListener("click", () => openAdminForm(null));

  listenCollection("admins", (nextRows) => {
    rows = nextRows;
    renderRows();
  }, { limitValue: 100 });
}

function openAdminForm(admin) {
  openFormModal({
    title: admin ? `Edit admin: ${admin.email || admin.id}` : "Add admin",
    fields: [
      { key: "uid", label: "Firebase UID" },
      { key: "email", label: "Email" },
      { key: "name", label: "Name" },
      {
        key: "role",
        label: "Role",
        type: "select",
        options: ["super", "manager", "support"],
        default: "support"
      },
      { key: "tgId", label: "Telegram numeric ID" },
      { key: "enabled", label: "Enabled", type: "checkbox", default: true }
    ],
    data: {
      uid: admin?.id || "",
      email: admin?.email || "",
      name: admin?.name || "",
      role: admin?.role || "support",
      tgId: admin?.tgId || "",
      enabled: admin?.enabled !== false
    },
    onSubmit: async (values) => {
      await callApi("admin.admins.upsert", {
        uid: values.uid,
        email: values.email,
        name: values.name,
        role: values.role,
        tgId: values.tgId,
        enabled: values.enabled
      });

      toast("Admin saved.", "success");
    }
  });
}

async function deleteAdmin(admin) {
  const confirmed = await confirmBox({
    title: "Delete admin",
    message: `Remove ${admin.email || admin.id} from admins?`
  });

  if (!confirmed) return;

  try {
    await callApi("admin.admins.delete", {
      uid: admin.id
    });

    toast("Admin deleted.", "success");
  } catch (error) {
    toast(error.message, "error");
  }
}

/* -------------------------------------------------------------------------- */
/* Module router                                                             */
/* -------------------------------------------------------------------------- */

const MODULE_RENDERERS = {
  dashboard: renderDashboard,
  setup: renderSetup,
  settings: renderSettings,
  adproviders: renderAdProviders,
  layout: renderLayout,
  texts: renderTexts,
  users: renderUsers,
  withdrawals: renderWithdrawals,

  links: renderCrudFromConfig("links"),
  partner_tasks: renderCrudFromConfig("partner_tasks"),
  verification_tasks: renderCrudFromConfig("verification_tasks"),
  banners: renderCrudFromConfig("banners"),
  floaters: renderCrudFromConfig("floaters"),
  milestones: renderCrudFromConfig("milestones"),
  notifications: renderCrudFromConfig("notifications"),
  files: renderCrudFromConfig("files"),

  transactions: renderRecordFromConfig("transactions"),
  referrals: renderRecordFromConfig("referrals"),
  completions: renderRecordFromConfig("completions"),
  auditlog: renderRecordFromConfig("auditlog"),

  admins: renderAdmins
};

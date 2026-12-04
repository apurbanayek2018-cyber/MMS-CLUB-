/*
 * MMS CLUB
 * Workers-compatible Firebase/Firestore REST client.
 *
 * No firebase-admin package is used.
 * This file runs in the Cloudflare Workers runtime.
 *
 * Required environment variables:
 *   FB_PROJECT_ID
 *   FB_CLIENT_EMAIL
 *   FB_PRIVATE_KEY
 *   FB_API_KEY
 *
 * Optional test endpoint overrides:
 *   GOOGLE_TOKEN_URL
 *   FIRESTORE_BASE_URL
 *   IDENTITY_TOOLKIT_BASE_URL
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const DEFAULT_TOKEN_URL = "https://oauth2.googleapis.com/token";
const DEFAULT_FIRESTORE_BASE = "https://firestore.googleapis.com/v1";
const DEFAULT_IDENTITY_BASE = "https://identitytoolkit.googleapis.com/v1";

const DATASTORE_SCOPE = "https://www.googleapis.com/auth/datastore";
const CUSTOM_TOKEN_AUDIENCE =
  "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit";

const tokenCache = new Map();

/* -------------------------------------------------------------------------- */
/* Basic helpers                                                              */
/* -------------------------------------------------------------------------- */

export class AppError extends Error {
  constructor(message, status = 500, code = "INTERNAL_ERROR", details = null) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function assertEnv(env) {
  const required = [
    "FB_PROJECT_ID",
    "FB_CLIENT_EMAIL",
    "FB_PRIVATE_KEY",
    "FB_API_KEY"
  ];

  const missing = required.filter((name) => !String(env?.[name] || "").trim());

  if (missing.length) {
    throw new AppError(
      `Missing server configuration: ${missing.join(", ")}`,
      500,
      "MISSING_SERVER_CONFIG"
    );
  }
}

export function nowIso() {
  return new Date().toISOString();
}

export function randomId(length = 20) {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);

  let value = "";

  for (let i = 0; i < length; i += 1) {
    value += alphabet[bytes[i] % alphabet.length];
  }

  return value;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function base64UrlEncode(input) {
  let bytes;

  if (typeof input === "string") {
    bytes = encoder.encode(input);
  } else if (input instanceof ArrayBuffer) {
    bytes = new Uint8Array(input);
  } else if (ArrayBuffer.isView(input)) {
    bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  } else {
    throw new TypeError("Unsupported base64 input.");
  }

  let binary = "";
  const chunkSize = 0x8000;

  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }

  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export function base64UrlDecode(value) {
  const normalized = String(value)
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(String(value).length / 4) * 4, "=");

  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes;
}

function pemToArrayBuffer(pem) {
  const normalized = String(pem || "")
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");

  if (!normalized) {
    throw new AppError(
      "Firebase private key is empty.",
      500,
      "MISSING_PRIVATE_KEY"
    );
  }

  let binary;

  try {
    binary = atob(normalized);
  } catch {
    throw new AppError(
      "Firebase private key is not valid PEM.",
      500,
      "INVALID_PRIVATE_KEY"
    );
  }

  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes.buffer;
}

async function importPrivateKey(privateKey) {
  try {
    return await crypto.subtle.importKey(
      "pkcs8",
      pemToArrayBuffer(privateKey),
      {
        name: "RSASSA-PKCS1-v1_5",
        hash: "SHA-256"
      },
      false,
      ["sign"]
    );
  } catch {
    throw new AppError(
      "Firebase private key could not be imported.",
      500,
      "PRIVATE_KEY_IMPORT_FAILED"
    );
  }
}

async function signJwt(env, payload, header = null) {
  assertEnv(env);

  const jwtHeader = header || {
    alg: "RS256",
    typ: "JWT"
  };

  const encodedHeader = base64UrlEncode(JSON.stringify(jwtHeader));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const unsignedToken = `${encodedHeader}.${encodedPayload}`;

  const key = await importPrivateKey(env.FB_PRIVATE_KEY);
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    encoder.encode(unsignedToken)
  );

  return `${unsignedToken}.${base64UrlEncode(signature)}`;
}

async function parseResponse(response) {
  const text = await response.text();

  let body = null;

  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text };
    }
  }

  return body;
}

function errorMessage(body, fallback) {
  return (
    body?.error?.message ||
    body?.error?.status ||
    body?.message ||
    body?.raw ||
    fallback
  );
}

function normalizeDocumentPath(path) {
  const clean = String(path || "")
    .trim()
    .replace(/^\/+/, "")
    .replace(/\/+$/, "")
    .replace(/\/{2,}/g, "/");

  if (!clean) {
    throw new AppError(
      "A Firestore document path is required.",
      500,
      "INVALID_DOCUMENT_PATH"
    );
  }

  return clean;
}

function normalizeCollectionPath(path) {
  return normalizeDocumentPath(path);
}

function splitDocumentPath(path) {
  const segments = normalizeDocumentPath(path).split("/");

  if (segments.length % 2 !== 0) {
    throw new AppError(
      `Invalid document path: ${path}`,
      500,
      "INVALID_DOCUMENT_PATH"
    );
  }

  return segments;
}

function splitCollectionPath(path) {
  const segments = normalizeCollectionPath(path).split("/");

  if (segments.length % 2 === 0) {
    throw new AppError(
      `Invalid collection path: ${path}`,
      500,
      "INVALID_COLLECTION_PATH"
    );
  }

  return segments;
}

function firestoreBase(env) {
  return String(env.FIRESTORE_BASE_URL || DEFAULT_FIRESTORE_BASE).replace(
    /\/+$/,
    ""
  );
}

function identityBase(env) {
  return String(
    env.IDENTITY_TOOLKIT_BASE_URL || DEFAULT_IDENTITY_BASE
  ).replace(/\/+$/, "");
}

function tokenUrl(env) {
  return String(env.GOOGLE_TOKEN_URL || DEFAULT_TOKEN_URL);
}

export function databaseRoot(env) {
  assertEnv(env);

  return `${firestoreBase(env)}/projects/${encodeURIComponent(
    env.FB_PROJECT_ID
  )}/databases/(default)`;
}

export function documentsRoot(env) {
  return `${databaseRoot(env)}/documents`;
}

export function fullDocumentName(env, path) {
  return `${documentsRoot(env)}/${normalizeDocumentPath(path)}`;
}

function shortDocumentPath(env, documentName) {
  const prefix = `${documentsRoot(env)}/`;

  if (!String(documentName || "").startsWith(prefix)) {
    return String(documentName || "");
  }

  return String(documentName).slice(prefix.length);
}

/* -------------------------------------------------------------------------- */
/* Firestore value conversion                                                 */
/* -------------------------------------------------------------------------- */

function isPlainObject(value) {
  if (!value || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function toFirestoreValue(value) {
  if (value === null || value === undefined) {
    return { nullValue: null };
  }

  if (value instanceof Date) {
    return { timestampValue: value.toISOString() };
  }

  if (typeof value === "string") {
    return { stringValue: value };
  }

  if (typeof value === "boolean") {
    return { booleanValue: value };
  }

  if (typeof value === "bigint") {
    return { integerValue: value.toString() };
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new AppError(
        "Firestore cannot store a non-finite number.",
        500,
        "INVALID_NUMBER"
      );
    }

    if (Number.isSafeInteger(value)) {
      return { integerValue: String(value) };
    }

    return { doubleValue: value };
  }

  if (Array.isArray(value)) {
    return {
      arrayValue: {
        values: value.map((item) => toFirestoreValue(item))
      }
    };
  }

  if (value instanceof Uint8Array) {
    let binary = "";

    for (const byte of value) {
      binary += String.fromCharCode(byte);
    }

    return { bytesValue: btoa(binary) };
  }

  if (isPlainObject(value)) {
    return {
      mapValue: {
        fields: toFirestoreFields(value)
      }
    };
  }

  throw new AppError(
    `Unsupported Firestore value type: ${typeof value}`,
    500,
    "UNSUPPORTED_VALUE"
  );
}

export function toFirestoreFields(object) {
  if (!isPlainObject(object)) {
    throw new AppError(
      "Firestore fields must come from a plain object.",
      500,
      "INVALID_FIELDS"
    );
  }

  const fields = {};

  for (const [key, value] of Object.entries(object)) {
    if (value !== undefined) {
      fields[key] = toFirestoreValue(value);
    }
  }

  return fields;
}

export function fromFirestoreValue(value) {
  if (!value || typeof value !== "object") {
    return null;
  }

  if ("nullValue" in value) return null;
  if ("stringValue" in value) return value.stringValue;
  if ("booleanValue" in value) return value.booleanValue;
  if ("timestampValue" in value) return value.timestampValue;
  if ("referenceValue" in value) return value.referenceValue;
  if ("bytesValue" in value) return value.bytesValue;
  if ("geoPointValue" in value) return value.geoPointValue;

  if ("integerValue" in value) {
    const integer = Number(value.integerValue);
    return Number.isSafeInteger(integer) ? integer : value.integerValue;
  }

  if ("doubleValue" in value) {
    return Number(value.doubleValue);
  }

  if ("arrayValue" in value) {
    return (value.arrayValue.values || []).map(fromFirestoreValue);
  }

  if ("mapValue" in value) {
    return fromFirestoreFields(value.mapValue.fields || {});
  }

  return null;
}

export function fromFirestoreFields(fields = {}) {
  const object = {};

  for (const [key, value] of Object.entries(fields || {})) {
    object[key] = fromFirestoreValue(value);
  }

  return object;
}

export function decodeDocument(env, document) {
  if (!document) return null;

  return {
    id: String(document.name || "").split("/").pop(),
    path: shortDocumentPath(env, document.name),
    createTime: document.createTime || null,
    updateTime: document.updateTime || null,
    ...fromFirestoreFields(document.fields || {})
  };
}

/* -------------------------------------------------------------------------- */
/* Google OAuth and custom Firebase token                                     */
/* -------------------------------------------------------------------------- */

export async function getAccessToken(env, forceRefresh = false) {
  assertEnv(env);

  const cacheKey = `${env.FB_PROJECT_ID}:${env.FB_CLIENT_EMAIL}`;
  const cached = tokenCache.get(cacheKey);
  const currentSeconds = Math.floor(Date.now() / 1000);

  if (
    !forceRefresh &&
    cached &&
    cached.token &&
    cached.expiresAt > currentSeconds + 60
  ) {
    return cached.token;
  }

  const issuedAt = currentSeconds;
  const expiresAt = issuedAt + 3600;

  const assertion = await signJwt(env, {
    iss: env.FB_CLIENT_EMAIL,
    scope: DATASTORE_SCOPE,
    aud: tokenUrl(env),
    iat: issuedAt,
    exp: expiresAt
  });

  let response;

  try {
    response = await fetch(tokenUrl(env), {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion
      })
    });
  } catch {
    throw new AppError(
      "Could not reach the Google token service.",
      502,
      "TOKEN_SERVICE_UNREACHABLE"
    );
  }

  const body = await parseResponse(response);

  if (!response.ok || !body?.access_token) {
    throw new AppError(
      errorMessage(body, "Google access token request failed."),
      502,
      "ACCESS_TOKEN_FAILED"
    );
  }

  const lifetime = Math.max(60, Number(body.expires_in || 3600));

  tokenCache.set(cacheKey, {
    token: body.access_token,
    expiresAt: currentSeconds + lifetime
  });

  return body.access_token;
}

export async function createCustomToken(env, uid, additionalClaims = {}) {
  assertEnv(env);

  const normalizedUid = String(uid || "").trim();

  if (!normalizedUid || normalizedUid.length > 128) {
    throw new AppError(
      "Invalid Firebase user ID.",
      400,
      "INVALID_UID"
    );
  }

  if (!isPlainObject(additionalClaims)) {
    throw new AppError(
      "Custom token claims must be an object.",
      500,
      "INVALID_CUSTOM_CLAIMS"
    );
  }

  const issuedAt = Math.floor(Date.now() / 1000);

  return signJwt(env, {
    iss: env.FB_CLIENT_EMAIL,
    sub: env.FB_CLIENT_EMAIL,
    aud: CUSTOM_TOKEN_AUDIENCE,
    iat: issuedAt,
    exp: issuedAt + 3600,
    uid: normalizedUid,
    claims: additionalClaims
  });
}

export async function verifyFirebaseIdToken(env, idToken) {
  assertEnv(env);

  const token = String(idToken || "").trim();

  if (!token) {
    throw new AppError(
      "Firebase ID token is required.",
      401,
      "AUTH_REQUIRED"
    );
  }

  const url = `${identityBase(
    env
  )}/accounts:lookup?key=${encodeURIComponent(env.FB_API_KEY)}`;

  let response;

  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({ idToken: token })
    });
  } catch {
    throw new AppError(
      "Firebase authentication service is unreachable.",
      502,
      "AUTH_SERVICE_UNREACHABLE"
    );
  }

  const body = await parseResponse(response);

  if (!response.ok || !Array.isArray(body?.users) || !body.users[0]) {
    throw new AppError(
      errorMessage(body, "Firebase session is invalid or expired."),
      401,
      "INVALID_ID_TOKEN"
    );
  }

  const user = body.users[0];

  return {
    uid: user.localId,
    email: user.email || null,
    emailVerified: Boolean(user.emailVerified),
    disabled: Boolean(user.disabled),
    displayName: user.displayName || null,
    raw: user
  };
}

/* -------------------------------------------------------------------------- */
/* Authorized Firestore requests                                              */
/* -------------------------------------------------------------------------- */

async function firestoreFetch(
  env,
  url,
  options = {},
  retryAuthentication = true
) {
  const accessToken = await getAccessToken(env);

  let response;

  try {
    response = await fetch(url, {
      ...options,
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
        ...(options.headers || {})
      }
    });
  } catch {
    throw new AppError(
      "Firestore service is unreachable.",
      502,
      "FIRESTORE_UNREACHABLE"
    );
  }

  if (response.status === 401 && retryAuthentication) {
    await getAccessToken(env, true);
    return firestoreFetch(env, url, options, false);
  }

  const body = await parseResponse(response);

  if (!response.ok) {
    const statusName = body?.error?.status || "FIRESTORE_ERROR";
    const statusCode =
      response.status >= 400 && response.status <= 599
        ? response.status
        : 500;

    throw new AppError(
      errorMessage(body, "Firestore request failed."),
      statusCode,
      statusName,
      body
    );
  }

  return body;
}

/* -------------------------------------------------------------------------- */
/* Direct document operations                                                 */
/* -------------------------------------------------------------------------- */

export async function getDocument(env, path) {
  const url = fullDocumentName(env, path);

  try {
    const body = await firestoreFetch(env, url, {
      method: "GET"
    });

    return decodeDocument(env, body);
  } catch (error) {
    if (error instanceof AppError && error.status === 404) {
      return null;
    }

    throw error;
  }
}

export async function createDocument(
  env,
  collectionPath,
  data,
  documentId = null
) {
  splitCollectionPath(collectionPath);

  const collectionUrl = `${documentsRoot(env)}/${normalizeCollectionPath(
    collectionPath
  )}`;

  const url = new URL(collectionUrl);

  if (documentId) {
    url.searchParams.set("documentId", String(documentId));
  }

  const body = await firestoreFetch(env, url.toString(), {
    method: "POST",
    body: JSON.stringify({
      fields: toFirestoreFields(data)
    })
  });

  return decodeDocument(env, body);
}

export async function setDocument(
  env,
  path,
  data,
  {
    merge = false,
    updateMask = null,
    exists = null,
    updateTime = null
  } = {}
) {
  splitDocumentPath(path);

  const url = new URL(fullDocumentName(env, path));

  let fields = [];

  if (Array.isArray(updateMask)) {
    fields = updateMask.filter(Boolean);
  } else if (merge) {
    fields = Object.keys(data || {});
  }

  for (const fieldPath of fields) {
    url.searchParams.append("updateMask.fieldPaths", fieldPath);
  }

  if (typeof exists === "boolean") {
    url.searchParams.set("currentDocument.exists", String(exists));
  }

  if (updateTime) {
    url.searchParams.set("currentDocument.updateTime", updateTime);
  }

  const body = await firestoreFetch(env, url.toString(), {
    method: "PATCH",
    body: JSON.stringify({
      fields: toFirestoreFields(data)
    })
  });

  return decodeDocument(env, body);
}

export async function updateDocument(env, path, data, options = {}) {
  return setDocument(env, path, data, {
    ...options,
    merge: true
  });
}

export async function deleteDocument(
  env,
  path,
  { exists = null, updateTime = null } = {}
) {
  splitDocumentPath(path);

  const url = new URL(fullDocumentName(env, path));

  if (typeof exists === "boolean") {
    url.searchParams.set("currentDocument.exists", String(exists));
  }

  if (updateTime) {
    url.searchParams.set("currentDocument.updateTime", updateTime);
  }

  await firestoreFetch(env, url.toString(), {
    method: "DELETE"
  });

  return true;
}

/* -------------------------------------------------------------------------- */
/* Batch get and queries                                                      */
/* -------------------------------------------------------------------------- */

export async function batchGetDocuments(
  env,
  paths,
  { transaction = null } = {}
) {
  const documents = [...new Set(paths.map((path) => normalizeDocumentPath(path)))];

  if (!documents.length) {
    return new Map();
  }

  const request = {
    documents: documents.map((path) => fullDocumentName(env, path))
  };

  if (transaction) {
    request.transaction = transaction;
  }

  const body = await firestoreFetch(
    env,
    `${databaseRoot(env)}/documents:batchGet`,
    {
      method: "POST",
      body: JSON.stringify(request)
    }
  );

  const result = new Map();

  for (const entry of Array.isArray(body) ? body : []) {
    if (entry.found) {
      const document = decodeDocument(env, entry.found);
      result.set(document.path, document);
    } else if (entry.missing) {
      result.set(shortDocumentPath(env, entry.missing), null);
    }
  }

  for (const path of documents) {
    if (!result.has(path)) {
      result.set(path, null);
    }
  }

  return result;
}

function encodeQueryValue(value) {
  return toFirestoreValue(value);
}

function buildFieldFilter(filter) {
  if (!filter) return null;

  if (filter.and && Array.isArray(filter.and)) {
    return {
      compositeFilter: {
        op: "AND",
        filters: filter.and.map(buildFieldFilter).filter(Boolean)
      }
    };
  }

  if (filter.or && Array.isArray(filter.or)) {
    return {
      compositeFilter: {
        op: "OR",
        filters: filter.or.map(buildFieldFilter).filter(Boolean)
      }
    };
  }

  if (filter.unary) {
    return {
      unaryFilter: {
        field: {
          fieldPath: filter.field
        },
        op: filter.unary
      }
    };
  }

  return {
    fieldFilter: {
      field: {
        fieldPath: filter.field
      },
      op: filter.op || "EQUAL",
      value: encodeQueryValue(filter.value)
    }
  };
}

export async function runQuery(
  env,
  {
    collection,
    parent = "",
    where = null,
    orderBy = [],
    limit = null,
    offset = null,
    startAt = null,
    endAt = null,
    transaction = null
  }
) {
  splitCollectionPath(collection);

  const collectionSegments = normalizeCollectionPath(collection).split("/");
  const collectionId = collectionSegments.pop();
  const inferredParent = collectionSegments.join("/");
  const parentPath = parent
    ? normalizeDocumentPath(parent)
    : inferredParent;

  const structuredQuery = {
    from: [
      {
        collectionId,
        allDescendants: false
      }
    ]
  };

  const filter = buildFieldFilter(where);

  if (filter) {
    structuredQuery.where = filter;
  }

  if (Array.isArray(orderBy) && orderBy.length) {
    structuredQuery.orderBy = orderBy.map((entry) => ({
      field: {
        fieldPath: entry.field
      },
      direction: entry.direction || "ASCENDING"
    }));
  }

  if (Number.isInteger(limit) && limit > 0) {
    structuredQuery.limit = limit;
  }

  if (Number.isInteger(offset) && offset >= 0) {
    structuredQuery.offset = offset;
  }

  if (startAt) {
    structuredQuery.startAt = {
      before: Boolean(startAt.before),
      values: (startAt.values || []).map(encodeQueryValue)
    };
  }

  if (endAt) {
    structuredQuery.endAt = {
      before: Boolean(endAt.before),
      values: (endAt.values || []).map(encodeQueryValue)
    };
  }

  const request = {
    structuredQuery
  };

  if (transaction) {
    request.transaction = transaction;
  }

  const parentUrl = parentPath
    ? `${documentsRoot(env)}/${parentPath}`
    : documentsRoot(env);

  const body = await firestoreFetch(env, `${parentUrl}:runQuery`, {
    method: "POST",
    body: JSON.stringify(request)
  });

  const rows = [];

  for (const item of Array.isArray(body) ? body : []) {
    if (item.document) {
      rows.push(decodeDocument(env, item.document));
    }
  }

  return rows;
}

/* -------------------------------------------------------------------------- */
/* Firestore transaction write builder                                        */
/* -------------------------------------------------------------------------- */

function sanitizeFieldPath(fieldPath) {
  const value = String(fieldPath || "").trim();

  if (!value) {
    throw new AppError(
      "A Firestore field path is required.",
      500,
      "INVALID_FIELD_PATH"
    );
  }

  return value;
}

function clonePlain(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function mergeObjects(target, source) {
  for (const [key, value] of Object.entries(source || {})) {
    target[key] = clonePlain(value);
  }

  return target;
}

class TransactionBuilder {
  constructor(env, transactionId) {
    this.env = env;
    this.transactionId = transactionId;
    this.operations = new Map();
    this.readStarted = false;
  }

  operation(path) {
    const normalizedPath = normalizeDocumentPath(path);

    if (!this.operations.has(normalizedPath)) {
      this.operations.set(normalizedPath, {
        path: normalizedPath,
        data: {},
        updateMask: new Set(),
        transforms: new Map(),
        replace: false,
        exists: null,
        updateTime: null
      });
    }

    return this.operations.get(normalizedPath);
  }

  async get(path) {
    this.readStarted = true;

    const documents = await batchGetDocuments(this.env, [path], {
      transaction: this.transactionId
    });

    return documents.get(normalizeDocumentPath(path)) ?? null;
  }

  async getMany(paths) {
    this.readStarted = true;

    return batchGetDocuments(this.env, paths, {
      transaction: this.transactionId
    });
  }

  async query(options) {
    this.readStarted = true;

    return runQuery(this.env, {
      ...options,
      transaction: this.transactionId
    });
  }

  set(path, data, { merge = false, exists = null, updateTime = null } = {}) {
    const operation = this.operation(path);

    if (operation.delete) {
      throw new AppError(
        `Cannot update and delete the same document: ${path}`,
        500,
        "CONFLICTING_TRANSACTION_WRITE"
      );
    }

    mergeObjects(operation.data, data);

    if (merge) {
      for (const field of Object.keys(data || {})) {
        operation.updateMask.add(field);
      }
    } else {
      operation.updateMask.clear();
      operation.replace = true;
    }

    if (typeof exists === "boolean") operation.exists = exists;
    if (updateTime) operation.updateTime = updateTime;

    return this;
  }

  update(path, data, { exists = true, updateTime = null } = {}) {
    const operation = this.operation(path);

    if (operation.delete) {
      throw new AppError(
        `Cannot update and delete the same document: ${path}`,
        500,
        "CONFLICTING_TRANSACTION_WRITE"
      );
    }

    mergeObjects(operation.data, data);

        if (!operation.replace) {
      for (const field of Object.keys(data || {})) {
        operation.updateMask.add(field);
      }
    }

    if (typeof exists === "boolean" && operation.exists === null) {
      operation.exists = exists;
    }
    if (updateTime) operation.updateTime = updateTime;

    return this;
  }

  delete(path, { exists = null, updateTime = null } = {}) {
    const operation = this.operation(path);

    operation.delete = true;
    operation.data = {};
    operation.updateMask.clear();
    operation.transforms.clear();

    if (typeof exists === "boolean") operation.exists = exists;
    if (updateTime) operation.updateTime = updateTime;

    return this;
  }

  increment(path, fieldPath, amount) {
    if (!Number.isFinite(amount)) {
      throw new AppError(
        "Increment amount must be a finite number.",
        500,
        "INVALID_INCREMENT"
      );
    }

    const operation = this.operation(path);

    if (operation.delete) {
      throw new AppError(
        `Cannot transform and delete the same document: ${path}`,
        500,
        "CONFLICTING_TRANSACTION_WRITE"
      );
    }

    const field = sanitizeFieldPath(fieldPath);
    const existing = operation.transforms.get(field);

    if (existing?.type === "increment") {
      existing.amount += amount;
    } else if (existing) {
      throw new AppError(
        `Conflicting transforms for ${field}.`,
        500,
        "CONFLICTING_TRANSFORM"
      );
    } else {
      operation.transforms.set(field, {
        type: "increment",
        amount
      });
    }

    return this;
  }

  serverTimestamp(path, fieldPath) {
    const operation = this.operation(path);

    if (operation.delete) {
      throw new AppError(
        `Cannot transform and delete the same document: ${path}`,
        500,
        "CONFLICTING_TRANSACTION_WRITE"
      );
    }

    const field = sanitizeFieldPath(fieldPath);
    const existing = operation.transforms.get(field);

    if (existing && existing.type !== "serverTimestamp") {
      throw new AppError(
        `Conflicting transforms for ${field}.`,
        500,
        "CONFLICTING_TRANSFORM"
      );
    }

    operation.transforms.set(field, {
      type: "serverTimestamp"
    });

    return this;
  }

  arrayUnion(path, fieldPath, values) {
    const operation = this.operation(path);
    const field = sanitizeFieldPath(fieldPath);
    const list = Array.isArray(values) ? values : [values];
    const existing = operation.transforms.get(field);

    if (existing?.type === "arrayUnion") {
      existing.values.push(...list);
    } else if (existing) {
      throw new AppError(
        `Conflicting transforms for ${field}.`,
        500,
        "CONFLICTING_TRANSFORM"
      );
    } else {
      operation.transforms.set(field, {
        type: "arrayUnion",
        values: [...list]
      });
    }

    return this;
  }

  arrayRemove(path, fieldPath, values) {
    const operation = this.operation(path);
    const field = sanitizeFieldPath(fieldPath);
    const list = Array.isArray(values) ? values : [values];
    const existing = operation.transforms.get(field);

    if (existing?.type === "arrayRemove") {
      existing.values.push(...list);
    } else if (existing) {
      throw new AppError(
        `Conflicting transforms for ${field}.`,
        500,
        "CONFLICTING_TRANSFORM"
      );
    } else {
      operation.transforms.set(field, {
        type: "arrayRemove",
        values: [...list]
      });
    }

    return this;
  }

  buildWrites() {
    const writes = [];

    for (const operation of this.operations.values()) {
      const currentDocument = {};

      if (typeof operation.exists === "boolean") {
        currentDocument.exists = operation.exists;
      }

      if (operation.updateTime) {
        currentDocument.updateTime = operation.updateTime;
      }

      if (operation.delete) {
        const write = {
          delete: fullDocumentName(this.env, operation.path)
        };

        if (Object.keys(currentDocument).length) {
          write.currentDocument = currentDocument;
        }

        writes.push(write);
        continue;
      }

      const write = {
        update: {
          name: fullDocumentName(this.env, operation.path),
          fields: toFirestoreFields(operation.data)
        }
      };

            if (operation.updateMask.size) {
        write.updateMask = {
          fieldPaths: [...operation.updateMask]
        };
      } else if (!operation.replace) {
        // Transform-only write (increment/timestamp): keep other fields.
        write.updateMask = { fieldPaths: [] };
      }
      if (operation.transforms.size) {
        write.updateTransforms = [];

        for (const [fieldPath, transform] of operation.transforms.entries()) {
          if (transform.type === "increment") {
            write.updateTransforms.push({
              fieldPath,
              increment: toFirestoreValue(transform.amount)
            });
          }

          if (transform.type === "serverTimestamp") {
            write.updateTransforms.push({
              fieldPath,
              setToServerValue: "REQUEST_TIME"
            });
          }

          if (transform.type === "arrayUnion") {
            write.updateTransforms.push({
              fieldPath,
              appendMissingElements: {
                values: transform.values.map(toFirestoreValue)
              }
            });
          }

          if (transform.type === "arrayRemove") {
            write.updateTransforms.push({
              fieldPath,
              removeAllFromArray: {
                values: transform.values.map(toFirestoreValue)
              }
            });
          }
        }
      }

      if (Object.keys(currentDocument).length) {
        write.currentDocument = currentDocument;
      }

      writes.push(write);
    }

    return writes;
  }
}

/* -------------------------------------------------------------------------- */
/* Transactions                                                               */
/* -------------------------------------------------------------------------- */

export async function beginTransaction(env) {
  const body = await firestoreFetch(
    env,
    `${databaseRoot(env)}/documents:beginTransaction`,
    {
      method: "POST",
      body: JSON.stringify({
        options: {
          readWrite: {}
        }
      })
    }
  );

  if (!body?.transaction) {
    throw new AppError(
      "Firestore did not return a transaction ID.",
      502,
      "TRANSACTION_START_FAILED"
    );
  }

  return body.transaction;
}

export async function rollbackTransaction(env, transaction) {
  if (!transaction) return;

  try {
    await firestoreFetch(
      env,
      `${databaseRoot(env)}/documents:rollback`,
      {
        method: "POST",
        body: JSON.stringify({ transaction })
      }
    );
  } catch {
    // Rollback failure is intentionally ignored.
    // The original transaction error remains more useful.
  }
}

export async function commitTransaction(env, transaction, writes) {
  return firestoreFetch(
    env,
    `${databaseRoot(env)}/documents:commit`,
    {
      method: "POST",
      body: JSON.stringify({
        transaction,
        writes
      })
    }
  );
}

function isRetryableTransactionError(error) {
  if (!(error instanceof AppError)) return false;

  return (
    error.code === "ABORTED" ||
    error.code === "FAILED_PRECONDITION" ||
    error.status === 409
  );
}

export async function runTransaction(
  env,
  handler,
  {
    maxAttempts = 5,
    initialDelayMs = 80
  } = {}
) {
  if (typeof handler !== "function") {
    throw new AppError(
      "Transaction handler must be a function.",
      500,
      "INVALID_TRANSACTION_HANDLER"
    );
  }

  let lastError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let transaction = null;

    try {
      transaction = await beginTransaction(env);
      const builder = new TransactionBuilder(env, transaction);
      const result = await handler(builder, attempt);
      const writes = builder.buildWrites();

      const commit = await commitTransaction(env, transaction, writes);

      return {
        result,
        commit,
        attempts: attempt
      };
    } catch (error) {
      lastError = error;

      if (transaction) {
        await rollbackTransaction(env, transaction);
      }

      if (
        !isRetryableTransactionError(error) ||
        attempt >= maxAttempts
      ) {
        throw error;
      }

      const jitter = Math.floor(Math.random() * initialDelayMs);
      const delay =
        initialDelayMs * Math.pow(2, attempt - 1) + jitter;

      await sleep(delay);
    }
  }

  throw lastError || new AppError(
    "Firestore transaction failed.",
    500,
    "TRANSACTION_FAILED"
  );
}

/* -------------------------------------------------------------------------- */
/* Non-transactional commit helper                                            */
/* -------------------------------------------------------------------------- */

export async function commitWrites(env, build) {
  const builder = new TransactionBuilder(env, null);

  if (typeof build === "function") {
    await build(builder);
  } else {
    throw new AppError(
      "Commit builder must be a function.",
      500,
      "INVALID_COMMIT_BUILDER"
    );
  }

  const writes = builder.buildWrites();

  if (!writes.length) {
    return {
      writeResults: [],
      commitTime: null
    };
  }

  return firestoreFetch(
    env,
    `${databaseRoot(env)}/documents:commit`,
    {
      method: "POST",
      body: JSON.stringify({ writes })
    }
  );
}

/* -------------------------------------------------------------------------- */
/* Admin authorization                                                        */
/* -------------------------------------------------------------------------- */

export function normalizeAdminRole(role) {
  const value = String(role || "admin").toLowerCase();

  if (value === "admin" || value === "super") return "super";
  if (value === "manager") return "manager";
  if (value === "support") return "support";

  return "support";
}

export async function getAdmin(env, uid) {
  const admin = await getDocument(env, `admins/${uid}`);

  if (!admin) return null;

  return {
    ...admin,
    role: normalizeAdminRole(admin.role)
  };
}

export async function requireAdmin(
  env,
  firebaseUser,
  allowedRoles = ["super", "manager", "support"]
) {
  if (!firebaseUser?.uid) {
    throw new AppError(
      "Admin authentication is required.",
      401,
      "AUTH_REQUIRED"
    );
  }

  if (firebaseUser.disabled) {
    throw new AppError(
      "This Firebase account is disabled.",
      403,
      "ACCOUNT_DISABLED"
    );
  }

  const admin = await getAdmin(env, firebaseUser.uid);

  if (!admin) {
    throw new AppError(
      "This account is not an MMS CLUB administrator.",
      403,
      "NOT_ADMIN"
    );
  }

  if (admin.enabled === false) {
    throw new AppError(
      "This administrator account is disabled.",
      403,
      "ADMIN_DISABLED"
    );
  }

  if (!allowedRoles.includes(admin.role)) {
    throw new AppError(
      "Your administrator role cannot perform this action.",
      403,
      "ADMIN_PERMISSION_DENIED"
    );
  }

  return admin;
}

/* -------------------------------------------------------------------------- */
/* HTTP authentication helpers                                                */
/* -------------------------------------------------------------------------- */

export function bearerToken(request) {
  const authorization = String(
    request?.headers?.get("authorization") || ""
  ).trim();

  const match = authorization.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

export async function authenticateRequest(env, request) {
  const token = bearerToken(request);

  if (!token) {
    throw new AppError(
      "Authentication is required.",
      401,
      "AUTH_REQUIRED"
    );
  }

  return verifyFirebaseIdToken(env, token);
}

export async function authenticateAdminRequest(
  env,
  request,
  allowedRoles = ["super", "manager", "support"]
) {
  const firebaseUser = await authenticateRequest(env, request);
  const admin = await requireAdmin(env, firebaseUser, allowedRoles);

  return {
    firebaseUser,
    admin
  };
}

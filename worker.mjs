// Bank Statement Converter — the site's own Worker.
// Serves the built pages from ASSETS and answers the /api routes the plan
// declares: usage counting, Stripe checkout/portal/webhook, the pricing
// contract read (GET /api/pay/plan), Google sign-in (with a graceful
// not-configured fallback while the owner's keys are not on the Worker yet)
// and the contact form's storage.

import { verifyStripeSignature, processStripeEvent, probeMatches } from "./backend/payments.mjs";
import { handleShipsiteAuth } from "./lib/shipsite-auth.mjs";
import { handleShipsiteRelay } from "./lib/shipsite-relay.mjs";

const PLANS = {
  free: { name: "Free", price_usd: 0, period: "day", monthly_pages: 3, daily_pages: 3, max_pages_per_file: 4, max_batch_files: 1, scanned: false, formats: ["xlsx", "csv"] },
  "pack-200": { name: "200-page pack", price_usd: 19, period: "once", monthly_pages: 200, max_pages_per_file: 30, max_batch_files: 20, scanned: true, formats: ["xlsx", "csv", "qbo", "ofx"], months_valid: 12 },
  "plus": { name: "Plus", price_usd: 15, period: "month", monthly_pages: 500, max_pages_per_file: 30, max_batch_files: 20, scanned: true, formats: ["xlsx", "csv", "qbo", "ofx"] },
  "plus-annual": { name: "Plus (yearly)", price_usd: 150, period: "year", monthly_pages: 500, max_pages_per_file: 30, max_batch_files: 20, scanned: true, formats: ["xlsx", "csv", "qbo", "ofx"] },
  "studio": { name: "Studio", price_usd: 29, period: "month", monthly_pages: 1500, max_pages_per_file: 50, max_batch_files: 50, scanned: true, formats: ["xlsx", "csv", "qbo", "ofx"] },
  "studio-annual": { name: "Studio (yearly)", price_usd: 290, period: "year", monthly_pages: 1500, max_pages_per_file: 50, max_batch_files: 50, scanned: true, formats: ["xlsx", "csv", "qbo", "ofx"] },
};

// Stripe price ids are filled in after the products are created; checkout
// answers 302 to /pricing/?checkout=not_configured until each price exists.
function priceFor(env, plan) {
  const map = {
    "pack-200": env.STRIPE_PRICE_PACK200,
    "plus": env.STRIPE_PRICE_PLUS,
    "plus-annual": env.STRIPE_PRICE_PLUS_ANNUAL,
    "studio": env.STRIPE_PRICE_STUDIO,
    "studio-annual": env.STRIPE_PRICE_STUDIO_ANNUAL,
  };
  return map[plan] ?? null;
}

const json = (data, status = 200, headers = {}) => {
  const h = new Headers(headers);
  h.set("Content-Type", "application/json");
  return new Response(JSON.stringify(data), { status, headers: h });
};

const nowIso = () => new Date().toISOString();
const todayUtc = () => new Date().toISOString().slice(0, 10);
const monthUtc = () => new Date().toISOString().slice(0, 7);

function setCookie(headers, name, value, maxAge) {
  headers.append(
    "Set-Cookie",
    `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`,
  );
}

function cookieValue(request, name) {
  const raw = request.headers.get("Cookie") ?? "";
  for (const part of raw.split(/;\s*/)) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq) === name) return part.slice(eq + 1);
  }
  return null;
}

async function ensureScope(request, headers, db) {
  // The scope cookie is the only value a visitor can forge, so it is the only
  // one validated; a scope_id read from our own sessions table is trusted.
  const cookieScope = cookieValue(request, "bsc_scope");
  let scope = cookieScope && /^[a-f0-9-]{16,64}$/.test(cookieScope) ? cookieScope : null;
  if (!scope) {
    const session = cookieValue(request, "bsc_session");
    if (session && db) {
      const row = await dbOne(db, "SELECT scope_id FROM sessions WHERE id = ? AND expires_at > ?", [session, nowIso()]).catch(() => null);
      if (row?.scope_id) scope = row.scope_id;
    }
  }
  if (!scope) {
    scope = crypto.randomUUID();
    setCookie(headers, "bsc_scope", scope, 60 * 60 * 24 * 400);
  }
  return scope;
}

async function dbRun(db, sql, params = []) {
  return db.prepare(sql).bind(...params).run();
}
async function dbOne(db, sql, params = []) {
  return db.prepare(sql).bind(...params).first();
}
async function dbAll(db, sql, params = []) {
  const res = await db.prepare(sql).bind(...params).all();
  return res.results ?? [];
}

async function activeOrders(db, scope) {
  return dbAll(db, "SELECT * FROM orders WHERE scope_id = ? AND status = 'active' AND (period_end IS NULL OR period_end > ?)", [scope, nowIso()]);
}

function resolveTier(orders) {
  const now = nowIso();
  for (const o of orders) {
    if (o.kind === "subscription" && o.period_end && o.period_end > now) return o.tier;
  }
  for (const o of orders) {
    if (o.kind === "pack" && o.period_end && o.period_end > now) return o.tier;
  }
  return "free";
}

async function currentUsage(db, scope) {
  const orders = await activeOrders(db, scope);
  const tier = resolveTier(orders);
  const plan = PLANS[tier] ?? PLANS.free;
  if (tier.startsWith("pack")) {
    const packOrders = orders.filter((o) => o.tier === tier && o.kind === "pack");
    let used = 0;
    for (const o of packOrders) {
      const row = await dbOne(db, "SELECT pages FROM usage_rows WHERE scope_id = ? AND period = ?", [scope, `pack:${o.id}`]);
      used += row?.pages ?? 0;
    }
    return { tier, plan, limit: plan.monthly_pages, used, remaining: Math.max(0, plan.monthly_pages - used), period: "pack" };
  }
  const period = tier === "free" ? todayUtc() : monthUtc();
  const row = await dbOne(db, "SELECT pages FROM usage_rows WHERE scope_id = ? AND period = ?", [scope, period]);
  const used = row?.pages ?? 0;
  return { tier, plan, limit: plan.monthly_pages, used, remaining: Math.max(0, plan.monthly_pages - used), period };
}

async function addPages(db, scope, tier, n) {
  let period = todayUtc();
  if (tier === "free") period = todayUtc();
  else if (tier.startsWith("pack")) period = "pack";
  else period = monthUtc();
  if (tier.startsWith("pack")) {
    const orders = await activeOrders(db, scope);
    const packOrder = orders.find((o) => o.tier === tier && o.kind === "pack");
    if (!packOrder) return { ok: false, remaining: 0 };
    period = `pack:${packOrder.id}`;
  }
  await dbRun(
    db,
    "INSERT INTO usage_rows (scope_id, period, pages, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (scope_id, period) DO UPDATE SET pages = pages + excluded.pages, updated_at = excluded.updated_at",
    [scope, period, n, nowIso()],
  );
  return { ok: true };
}

function stripeKey(env) {
  // The preview takes test payments; production charges with the live keys.
  if (env.SHIPSITE_ENVIRONMENT === "production") return env.PAYMENT_SECRET_KEY ?? null;
  return env.PAYMENT_TEST_SECRET_KEY ?? env.PAYMENT_SECRET_KEY ?? null;
}

async function stripeApi(key, path, params, method = "POST") {
  const body = params instanceof URLSearchParams ? params : params ? new URLSearchParams(params) : null;
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      ...(method === "POST" && body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body: method === "POST" && body ? body.toString() : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}


function fallbackUsage() {
  const plan = PLANS.free;
  return { tier: "free", plan, limit: plan.monthly_pages, used: 0, remaining: plan.monthly_pages, period: todayUtc() };
}

// A D1 hiccup (missing table, transient error) must never 500 the page: the tool
// falls back to the free tier's defaults, which is the honest state for a
// visitor with no stored history.
async function safeUsage(db, scope) {
  try {
    return await currentUsage(db, scope);
  } catch {
    return fallbackUsage();
  }
}

async function handleUsage(request, env, headers, scope) {
  const db = env.DB;
  if (!db) return json({ tier: "free", pages_remaining: PLANS.free.monthly_pages, pages_used: 0, pages_limit: PLANS.free.monthly_pages, period: todayUtc(), max_pages_per_file: PLANS.free.max_pages_per_file, max_batch_files: PLANS.free.max_batch_files, formats: PLANS.free.formats }, 200, headers);
  if (request.method === "GET") {
    const u = await safeUsage(db, scope);
    return json({ tier: u.tier, pages_remaining: u.remaining, pages_used: u.used, pages_limit: u.limit, period: u.period, max_pages_per_file: u.plan.max_pages_per_file, max_batch_files: u.plan.max_batch_files, formats: u.plan.formats }, 200, headers);
  }
  if (request.method === "POST") {
    const body = await request.json().catch(() => null);
    const pages = Number(body?.pages);
    if (!Number.isFinite(pages) || pages < 0 || pages > 2000) return json({ error: "bad_pages" }, 400, headers);
    // A D1 hiccup must never 500 the page: a visitor with no stored history
    // counts against the free tier's defaults, like GET's fallback.
    try {
      const u = await currentUsage(db, scope);
      if (u.remaining < pages) {
        return json({ error: "free_limit", pages_remaining: u.remaining, pages_limit: u.limit, tier: u.tier }, 402, headers);
      }
      await addPages(db, scope, u.tier, pages);
      const after = await currentUsage(db, scope);
      return json({ pages_remaining: after.remaining, pages_used: after.used, pages_limit: after.limit, tier: after.tier }, 200, headers);
    } catch {
      return json({ pages_remaining: Math.max(0, PLANS.free.monthly_pages - pages), pages_used: pages, pages_limit: PLANS.free.monthly_pages, tier: "free" }, 200, headers);
    }
  }
  return json({ error: "method" }, 405, headers);
}

async function handleContact(request, env, headers) {
  if (request.method !== "POST") return json({ error: "method" }, 405, headers);
  const db = env.DB;
  if (!db) return json({ error: "db_missing" }, 500, headers);
  const body = await request.json().catch(() => null);
  const email = String(body?.email ?? "").trim();
  const message = String(body?.message ?? "").trim();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "bad_email" }, 400, headers);
  if (!message || message.length > 10000) return json({ error: "bad_message" }, 400, headers);
  const id = "msg_" + Array.from(crypto.getRandomValues(new Uint8Array(8)))
    .map((b) => b.toString(16).padStart(2, "0")).join("");
  const payload = JSON.stringify({ name: String(body?.name ?? "").trim(), email, message });
  const res = await dbRun(
    db,
    "INSERT INTO shipsite_contact_messages (id, path, payload, email, message, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [id, "/contact/", payload, email, message, request.headers.get("User-Agent") ?? "", nowIso()],
  );
  return json({ stored: true, id }, 200, headers);
}

// The funnel's own steps, stored so the site can count real results. The kit
// sends { name, path, props, sid }; only the plan's event names are kept, and
// an automated browser's events (probe: 1) never count as a visitor's step.
const EVENT_NAMES = new Set(["page_view", "task_start", "task_complete", "export", "paywall_shown", "cta_click", "checkout_opened", "checkout_error", "checkout_auth_required"]);
// Payments are real: only the Worker's own code writes these four (an evs_ id
// below), so a page cannot claim a payment it did not make.
const WORKER_ONLY_EVENTS = new Set(["purchase", "refund", "checkout_started", "checkout_completed"]);

function eventId(prefix) {
  return prefix + Array.from(crypto.getRandomValues(new Uint8Array(8)))
    .map((b) => b.toString(16).padStart(2, "0")).join("");
}

// The Worker's own version for server-written event rows: only this binding is
// trusted. A browser claim of a version is never copied into a row.
const SHIPSITE_EVENT_VERSION_RE = /^ver_[a-zA-Z0-9_.-]{1,124}$/;
function validatedEventVersion(env) {
  const raw = env?.SHIPSITE_EVENT_VERSION;
  return typeof raw === "string" && SHIPSITE_EVENT_VERSION_RE.test(raw) ? raw : undefined;
}

// One funnel row straight into shipsite_events with an evs_ id: the checkout
// route records the payment page opening (checkout_started) and every failure
// (checkout_error), the webhook records the payment (checkout_completed).
async function recordFunnelEvent(db, name, props, path, request, env) {
  if (!db) return;
  const probe = request?.headers?.get("x-shipsite-probe") ? 1 : 0;
  // Server events carry the Worker's own validated version when it is bound;
  // an absent or malformed binding simply leaves the field out.
  const tagged = { ...(props ?? {}) };
  const version = validatedEventVersion(env);
  if (version) tagged.site_version_id = version;
  try {
    await dbRun(
      db,
      "INSERT INTO shipsite_events (id, name, probe, props, path, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      [eventId("evs_"), name, probe, JSON.stringify(tagged), path ?? "", nowIso()],
    );
  } catch { /* a D1 hiccup never breaks a checkout */ }
}

async function handleEvents(request, env, headers) {
  if (request.method !== "POST") return json({ error: "method" }, 405, headers);
  const db = env.DB;
  if (!db) return new Response(null, { status: 204, headers });
  const body = await request.json().catch(() => null);
  const name = typeof body?.name === "string" ? body.name : "";
  // Payments are the Worker's own record: a page claiming one is refused.
  if (WORKER_ONLY_EVENTS.has(name)) return json({ error: "reserved_event" }, 400, headers);
  if (!EVENT_NAMES.has(name)) return new Response(null, { status: 204, headers });
  const probe = body?.props?.probe === 1 ? 1 : 0;
  const attempt = typeof body?.props?.attempt_id === "string" ? body.props.attempt_id : "";
  const id = "evt_" + Array.from(crypto.getRandomValues(new Uint8Array(8)))
    .map((b) => b.toString(16).padStart(2, "0")).join("");
  // A browser may stamp the row only with the rendered version this Worker's own
  // build declares, never a version it made up: validated env wins, and a bad
  // or absent claim is dropped instead of being written through.
  const claimed = typeof body?.props?.site_version_id === "string"
    ? validatedEventVersion({ SHIPSITE_EVENT_VERSION: body.props.site_version_id })
    : "";
  const envVersion = validatedEventVersion({ SHIPSITE_EVENT_VERSION: env.SHIPSITE_EVENT_VERSION });
  const rendered = claimed && claimed === envVersion ? claimed : envVersion;
  if (rendered) body.props.site_version_id = rendered;
  else delete body.props.site_version_id;
  try {
    await dbRun(
      db,
      "INSERT INTO shipsite_events (id, name, probe, props, path, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      [id, name, probe, JSON.stringify(body?.props ?? {}), typeof body?.path === "string" ? body.path : "", nowIso()],
    );
  } catch { /* a D1 hiccup never turns a measurement ping into an error */ }
  return new Response(null, { status: 204, headers });
}

// The trust line beside the offer: this week's real counts, nothing invented.
async function handleStats(request, env, headers) {
  if (request.method !== "GET") return json({ error: "method" }, 405, headers);
  const since = new Date(Date.now() - 7 * 864e5).toISOString();
  let visits = 0;
  let results = 0;
  const db = env.DB;
  if (db) {
    try {
      const v = await dbOne(db, "SELECT COUNT(*) AS n FROM shipsite_events WHERE name = 'page_view' AND probe = 0 AND created_at >= ?", [since]);
      const r = await dbOne(db, "SELECT COUNT(DISTINCT COALESCE(NULLIF(json_extract(props, '$.attempt_id'), ''), printf('%s:%d', created_at, id))) AS n FROM shipsite_events WHERE name = 'task_complete' AND probe = 0 AND created_at >= ?", [since]);
      visits = Number(v?.n ?? 0);
      results = Number(r?.n ?? 0);
    } catch { /* zeros are the honest answer when the counter is down */ }
  }
  return json({ since, visits_7d: visits, results_7d: results }, 200, headers);
}

// SHA-256 hex of a cookie token, matching how lib/shipsite-auth.mjs writes
// shipsite_sessions.token_hash.
async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Shared Stripe fulfillment for a verified event: no signature or relay secret
// check in here. The direct webhook verifies STRIPE_WEBHOOK_SECRET, the relay
// is verified by handleShipsiteRelay; both land here, deduplicated by Stripe
// event id in payment_events (and by order effect), and { received: true }
// answers only after the DB writes commit. false means the caller must not
// claim receipt.
async function fulfillStripeEvent(event, env, source = "relay") {
  const db = env.DB;
  if (!event || typeof event !== "object" || !db) return false;
  const result = await processStripeEvent(event, {
    db,
    env,
    source,
    plans: PLANS,
    priceFor,
    recordFunnel: recordFunnelEvent,
    eventPath: source === "direct" ? "/api/pay/webhook" : "/api/pay/relay",
  });
  return result.status === 200 && result.body?.received === true ? { received: true } : false;
}

// The platform broker's session table, created on demand so /api/auth/me and
// logout answer correctly even before the broker ever ran on this database.
// Columns match lib/shipsite-auth.mjs's own CREATE TABLE.
async function ensureShipsiteSessions(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS shipsite_sessions (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL,
    user_sub TEXT NOT NULL,
    user_email TEXT,
    expires_at TEXT NOT NULL
  )`).run();
}

async function handleAuth(path, request, env, headers, origin) {
  const clientId = env.GOOGLE_CLIENT_ID ?? null;
  const db = env.DB;
  if (path === "/api/auth/config") {
    const ready = Boolean(clientId);
    return json({ provider: "google", configured: ready, sign_in_ready: ready }, 200, headers);
  }
  if (path === "/api/auth/google/start") {
    if (!clientId) return Response.redirect(`${origin}/?sign_in=google_auth_not_configured`, 302);
    // The page the visitor signs in from rides in the CSRF state: only a
    // same-origin path is honoured at the callback, never an off-site URL.
    const startUrl = new URL(request.url);
    const rawReturn = startUrl.searchParams.get("returnTo") ?? "";
    const returnPath = rawReturn.startsWith("/") && !rawReturn.startsWith("//") ? rawReturn : "";
    const state = btoa(JSON.stringify({ n: crypto.randomUUID(), r: returnPath }))
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: `${origin}/api/auth/google/callback`,
      response_type: "code",
      scope: "openid email",
      state,
      prompt: "select_account",
    });
    return Response.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`, 302);
  }
  if (path === "/api/auth/google/callback") {
    if (!clientId || !env.GOOGLE_CLIENT_SECRET || !db) return Response.redirect(`${origin}/?sign_in=google_auth_not_configured`, 302);
    const url = new URL(request.url);
    const code = url.searchParams.get("code");
    if (!code) return Response.redirect(`${origin}/?sign_in=failed`, 302);
    let returnPath = "";
    try {
      const rawState = (url.searchParams.get("state") ?? "").replace(/-/g, "+").replace(/_/g, "/");
      const state = JSON.parse(atob(rawState));
      if (typeof state.r === "string" && state.r.startsWith("/") && !state.r.startsWith("//")) returnPath = state.r;
    } catch { returnPath = ""; }
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: `${origin}/api/auth/google/callback`,
        grant_type: "authorization_code",
      }),
    });
    const token = await tokenRes.json().catch(() => ({}));
    const idToken = token.id_token?.split(".")[1];
    let email = null;
    if (idToken) {
      try {
        email = JSON.parse(atob(idToken.replace(/-/g, "+").replace(/_/g, "/"))).email ?? null;
      } catch { email = null; }
    }
    if (!email) return Response.redirect(`${origin}/?sign_in=failed`, 302);
    // Guest purchases stay recoverable: an order stores the customer email
    // (webhook and return both write it), so on sign-in the account adopts
    // the scope that email paid under and moves those orders onto it.
    const claimed = db
      ? await dbOne(db, "SELECT scope_id FROM orders WHERE email = ? ORDER BY created_at DESC LIMIT 1", [email])
      : null;
    const scope = claimed?.scope_id || cookieValue(request, "bsc_scope") || crypto.randomUUID();
    if (db && claimed?.scope_id) {
      await dbRun(db, "UPDATE orders SET scope_id = ? WHERE email = ? AND scope_id != ?", [scope, email, scope]);
    }
    const session = crypto.randomUUID();
    await dbRun(db, "INSERT INTO sessions (id, scope_id, email, provider, created_at, expires_at) VALUES (?, ?, ?, 'google', ?, ?)", [
      session, scope, email, nowIso(), new Date(Date.now() + 30 * 864e5).toISOString(),
    ]);
    setCookie(headers, "bsc_session", session, 60 * 60 * 24 * 30);
    setCookie(headers, "bsc_scope", scope, 60 * 60 * 24 * 400);
    // The readable hint the header's account area asks /api/auth/me from.
    setCookie(headers, "shipsite_session_hint", "1", 60 * 60 * 24 * 30);
    const resHeaders = new Headers(headers);
    const back = returnPath || "/";
    resHeaders.set("Location", `${origin}${back}${back.includes("?") ? "&" : "?"}sign_in=ok`);
    return new Response(null, { status: 302, headers: resHeaders });
  }
  if (path === "/api/auth/me") {
    // Two session stores: the site's direct Google login (sessions, keyed by
    // raw id) and the platform broker's shipsite_sessions (keyed by the
    // SHA-256 of the shipsite_session cookie token). Either alone signs the
    // visitor in; an unexpired row in the other keeps older sessions valid.
    const brokerToken = cookieValue(request, "shipsite_session");
    if (brokerToken && db) {
      if (db) { try { await ensureShipsiteSessions(db); } catch { /* table on demand may fail offline; fall through */ } }
    try {
      const brow = await dbOne(db, "SELECT user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash = ?", [
          await sha256Hex(brokerToken),
        ]);
        if (brow && brow.expires_at > nowIso()) {
          const email = brow.user_email;
          const claimed = await dbOne(db, "SELECT scope_id FROM orders WHERE email = ? ORDER BY created_at DESC LIMIT 1", [email]).catch(() => null);
          const u = await currentUsage(db, claimed?.scope_id || brow.user_sub || email);
          return json({
            signedIn: true, signed_in: true, email,
            user: { email, name: email ? email.split("@")[0] : null, picture: null },
            plan: u.tier, subscription: u.tier !== "free" && u.tier !== "pack-200",
            tier: u.tier, pages_remaining: u.remaining,
          }, 200, headers);
        }
      } catch { /* shipsite_sessions may not exist yet; the direct store decides */ }
    }
    const session = cookieValue(request, "bsc_session");
    if (!session || !db) return json({ signedIn: false }, 401, headers);
    const row = await dbOne(db, "SELECT email, scope_id, expires_at FROM sessions WHERE id = ?", [session]);
    if (!row || row.expires_at < nowIso()) return json({ signedIn: false }, 401, headers);
    // The session's scope is the one sign-in verified; the visitor-forgeable
    // bsc_scope cookie never overrides it, so a paid entitlement follows the
    // account onto another device where the cookie is absent or stale.
    const u = await currentUsage(db, row.scope_id);
    return json({
      signedIn: true, signed_in: true, email: row.email,
      user: { email: row.email, name: null, picture: null },
      plan: u.tier, subscription: u.tier !== "free" && u.tier !== "pack-200",
      tier: u.tier, pages_remaining: u.remaining,
    }, 200, headers);
  }
  if (path === "/api/auth/logout") {
    // Both session stores sign out: the direct Google login row and, when the
    // broker was bound, the platform's shipsite_sessions row.
    const session = cookieValue(request, "bsc_session");
    if (session && db) await dbRun(db, "DELETE FROM sessions WHERE id = ?", [session]);
    const brokerToken = cookieValue(request, "shipsite_session");
    if (brokerToken && db) {
      try {
      await ensureShipsiteSessions(db);
        await dbRun(db, "DELETE FROM shipsite_sessions WHERE token_hash = ?", [await sha256Hex(brokerToken)]);
      } catch { /* table may not exist when the broker was never bound */ }
    }
    const browser = (request.headers.get("sec-fetch-mode") || "").toLowerCase() === "navigate"
      || (request.headers.get("accept") || "").includes("text/html");
    setCookie(headers, "bsc_session", "", 0);
    setCookie(headers, "shipsite_session", "", 0);
    setCookie(headers, "shipsite_session_hint", "", 0);
    if (browser) return new Response(null, { status: 303, headers: { Location: "/", ...Object.fromEntries(headers) } });
    return json({ signed_in: false, signedIn: false }, 200, headers);
  }
  return json({ error: "not_found" }, 404, headers);
}

async function handlePay(path, request, env, headers, origin) {
  const url = new URL(request.url);
  const key = stripeKey(env);
  const bound = Boolean(key);
  const mode = key?.startsWith("sk_live_") || key?.startsWith("rk_live_") ? "live" : "test";
  const db = env.DB;

  if (path === "/api/pay/status") {
    const products = ["pack-200", "plus", "plus-annual", "studio", "studio-annual"].filter((p) => priceFor(env, p));
    return json({ keysBound: bound, mode, project: env.SHIPSITE_PROJECT_ID ?? null, products }, 200, headers);
  }

  if (path === "/api/pay/plan") {
    const headersOut = new Headers(headers);
    let scope = null;
    try {
      scope = db ? await ensureScope(request, headersOut, db) : null;
    } catch {
      scope = null;
    }
    const u = db && scope ? await safeUsage(db, scope) : null;
    const plans = Object.fromEntries(
      Object.entries(PLANS).map(([tier, p]) => [
        tier,
        {
          tier,
          name: p.name,
          price_usd: p.price_usd,
          period: p.period,
          monthly_pages: p.monthly_pages,
          ...(p.daily_pages ? { daily_pages: p.daily_pages } : {}),
          max_pages_per_file: p.max_pages_per_file,
          max_batch_files: p.max_batch_files,
          scanned: p.scanned,
          formats: p.formats,
          ...(tier.startsWith("pack") ? { pack_pages_remaining: u && u.tier === tier ? u.remaining : null, months_valid: p.months_valid } : {}),
        },
      ]),
    );
    // Every caller sees the limits of their own plan — a signed-out visitor
    // is on the free plan, so its limits (never null) answer with the usage
    // row when there is one, and with the free plan's own numbers when not.
    const tier = u && PLANS[u.tier] ? u.tier : "free";
    const own = PLANS[tier];
    const current = {
      tier,
      pages_remaining: u ? u.remaining : own.daily_pages ?? own.monthly_pages,
      monthly_pages: own.monthly_pages,
      daily_pages: own.daily_pages ?? null,
      max_pages_per_file: own.max_pages_per_file,
      max_batch_files: own.max_batch_files,
      scanned: own.scanned,
      formats: own.formats,
    };
    return json({ plans, current }, 200, headersOut);
  }

  if (path === "/api/pay/checkout") {
    const plan = url.searchParams.get("plan") ?? "";
    if (!PLANS[plan]) {
      await recordFunnelEvent(db, "checkout_error", { reason: "invalid_plan", plan }, "/pricing/", request, env);
      return json({ error: "unknown_plan", plan }, 400, headers);
    }
    if (!bound || !priceFor(env, plan)) {
      await recordFunnelEvent(db, "checkout_error", { reason: "not_configured", plan }, "/pricing/", request, env);
      return json({ error: "not_configured", plan }, 400, headers);
    }
    const headersOut = new Headers(headers);
    const scope = await ensureScope(request, headersOut, db);
    // Guest checkout for every plan, the same for the $19 pack and the Plus
    // subscription: Stripe's hosted checkout collects the email itself, and
    // /api/pay/return and the webhook key the order to the checkout scope.
    // The account is adopted from that email on the visitor's first sign-in
    // (see /api/auth/google/*), so paying never needs a sign-in first.
    const isSubscription = PLANS[plan].period !== "once";
    // Record the funnel step the owner asked for: every checkout open that
    // reaches the Worker (checkout_started), and the sign-in request the
    // portal path makes for a signed-out owner of a subscription.
    await recordFunnelEvent(db, "checkout_started", { plan, provider: "stripe" }, "/pricing/", request, env);
    // Plus's first month $9 intro: a first-time-only promotion code, applied
    // only when this visitor has never paid (Stripe also enforces the
    // first-time restriction itself).
    const paidBefore = isSubscription && db
      ? (await dbOne(db, "SELECT id FROM orders WHERE scope_id = ? AND status = 'active' LIMIT 1", [scope])) !== null
      : false;
    const priceId = priceFor(env, plan);
    // A stable local order id stamped on the session, the subscription and the
    // PaymentIntent, and stored as a pending row: the webhook (direct or relay)
    // can then verify the order and its expected amount before granting.
    const orderId = "ord_" + crypto.randomUUID().replace(/-/g, "").slice(0, 24);
    const now = nowIso();
    let buyerEmail = null;
    const signInSession = cookieValue(request, "bsc_session");
    if (signInSession && db) {
      const row = await dbOne(db, "SELECT email FROM sessions WHERE id = ? AND expires_at > ?", [signInSession, now]).catch(() => null);
      buyerEmail = row?.email ?? null;
    }
    try {
      if (!db) throw new Error("db_missing");
      await dbRun(
        db,
        "INSERT INTO orders (id, scope_id, email, tier, kind, amount_usd, provider, provider_ref, status, period_start, period_end, created_at, project_id, price_id, currency, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'stripe', NULL, 'pending', NULL, NULL, ?, ?, ?, 'usd', ?)",
        [orderId, scope, buyerEmail, plan, isSubscription ? "subscription" : "pack", PLANS[plan].price_usd, now, env.SHIPSITE_PROJECT_ID ?? null, priceId, now],
      );
    } catch {
      await recordFunnelEvent(db, "checkout_error", { reason: "order_store_failed", plan }, "/pricing/", request, env);
      return Response.redirect(`${origin}/pricing/?checkout=error`, 302);
    }
    const params = new URLSearchParams({
      mode: isSubscription ? "subscription" : "payment",
      "line_items[0][price]": priceId,
      "line_items[0][quantity]": "1",
      success_url: `${origin}/api/pay/return?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/pricing/?checkout=cancelled`,
      client_reference_id: scope,
    });
    const orderMetadata = {
      shipsite_project_id: env.SHIPSITE_PROJECT_ID ?? "",
      shipsite_tier_id: plan,
      shipsite_order_id: orderId,
      shipsite_scope_id: scope,
      shipsite_price_id: priceId,
      shipsite_currency: "usd",
      ...(buyerEmail ? { shipsite_email: buyerEmail } : {}),
    };
    for (const [k, v] of Object.entries(orderMetadata)) params.set(`metadata[${k}]`, v);
    if (isSubscription) {
      for (const [k, v] of Object.entries(orderMetadata)) params.set(`subscription_data[metadata][${k}]`, v);
    } else {
      for (const [k, v] of Object.entries(orderMetadata)) params.set(`payment_intent_data[metadata][${k}]`, v);
    }
    if (plan === "plus" && !paidBefore && env.STRIPE_PROMO_PLUS) {
      params.set("discounts[0][promotion_code]", env.STRIPE_PROMO_PLUS);
    }
    let payUrl = null;
    try {
      const { data } = await stripeApi(key, "checkout/sessions", params);
      payUrl = data?.url ?? null;
    } catch {
      await recordFunnelEvent(db, "checkout_error", { reason: "provider_error", plan }, "/pricing/", request, env);
      return Response.redirect(`${origin}/pricing/?checkout=error`, 302);
    }
    if (!payUrl) {
      await recordFunnelEvent(db, "checkout_error", { reason: "no_url", plan }, "/pricing/", request, env);
      return Response.redirect(`${origin}/pricing/?checkout=error`, 302);
    }
    return Response.redirect(payUrl, 302);
  }

  if (path === "/api/pay/return") {
    // The redirect never grants an order: the signed webhook (direct or relay)
    // is the only path that commits an entitlement. Returning reports the
    // browser to the page; the visit refreshes usage from the stored order.
    return Response.redirect(`${origin}/?paid=1`, 302);
  }

  if (path === "/api/pay/webhook") {
    const secret = env.STRIPE_WEBHOOK_SECRET;
    const payload = await request.text();
    const sig = request.headers.get("Stripe-Signature") ?? "";
    if (!secret || !sig || !(await verifyStripeSignature(payload, sig, secret))) {
      return json({ error: "bad_signature" }, 400);
    }
    let event;
    try {
      event = JSON.parse(payload);
    } catch {
      return json({ error: "invalid_json" }, 400);
    }
    const ok = await fulfillStripeEvent(event, env, "direct");
    if (!ok) return json({ error: "fulfillment_unconfirmed" }, 502);
    return json({ received: true }, 200);
  }

  if (path === "/api/pay/relay") {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    // Dedicated secret for the relay only; the direct Stripe webhook above
    // keeps its own STRIPE_WEBHOOK_SECRET and route untouched.
    const secret = env.OWNER_RELAY_SECRET;
    if (!secret) return json({ error: "relay_not_configured" }, 503);
    const payload = await request.text();
    const sig = request.headers.get("Stripe-Signature") ?? "";
    if (!sig || !(await verifyStripeSignature(payload, sig, secret))) {
      return json({ error: "bad_signature" }, 400);
    }
    let event;
    try {
      event = JSON.parse(payload);
    } catch {
      return json({ error: "invalid_json" }, 400);
    }
    if (event?.type === "shipsite.relay.probe") {
      if (!probeMatches(event, request, env)) return json({ error: "probe_mismatch" }, 400);
      return new Response(null, { status: 204 });
    }
    const result = await processStripeEvent(event, {
      db,
      env,
      source: "relay",
      request,
      plans: PLANS,
      priceFor,
      recordFunnel: recordFunnelEvent,
      eventPath: "/api/pay/relay",
    });
    return json(result.body, result.status);
  }

  if (path === "/api/pay/portal") {
    if (!bound) return Response.redirect(`${origin}/pricing/?portal=not_configured`, 302);
    const session = cookieValue(request, "bsc_session");
    const row = session && db ? await dbOne(db, "SELECT scope_id FROM sessions WHERE id = ?", [session]) : null;
    if (!row) return Response.redirect(`${origin}/api/auth/google/start`, 302);
    const orders = await activeOrders(db, row.scope_id);
    let customerId = orders.find((o) => o.customer_id)?.customer_id ?? orders[0]?.provider_ref;
    // provider_ref stores the checkout session id; the portal needs the customer.
    if (customerId && !String(customerId).startsWith("cus_")) {
      const { data: cs } = await stripeApi(key, `checkout/sessions/${customerId}`, null, "GET");
      customerId = cs?.customer ?? null;
    }
    if (!customerId) return Response.redirect(`${origin}/pricing/?portal=none`, 302);
    const { data } = await stripeApi(key, "billing_portal/sessions", { customer: customerId, return_url: `${origin}/pricing/` });
    if (data?.url) return Response.redirect(data.url, 302);
    return Response.redirect(`${origin}/pricing/?portal=error`, 302);
  }

  return json({ error: "not_found" }, 404, headers);
}

// Production only: a www/apex alias of the configured canonical host serving a
// static public page answers 301 to the canonical URL. API, payment, auth,
// preview and every uncertain host rule are skipped (the guards return null).
export function publicHostRedirect(request, env) {
  if (env.SHIPSITE_ENVIRONMENT !== "production" || !["GET", "HEAD"].includes(request.method)) return null;
  const url = new URL(request.url);
  let site;
  try { site = new URL(env.NEXT_PUBLIC_SITE_URL); } catch { return null; }
  if (site.protocol !== "https:" || site.port || site.pathname !== "/" || url.port || url.protocol !== "https:" ||
      !site.hostname.includes(".") || /(?:^|\.)(?:workers\.dev|pages\.dev|localhost)$/.test(site.hostname)) return null;
  const twin = site.hostname.startsWith("www.") ? site.hostname.slice(4) : "www." + site.hostname;
  if (url.hostname !== twin || !/^\/(?:[a-z0-9-]+\/)*[a-z0-9-]*$|^\/(?:robots\.txt|sitemap\.xml)$/i.test(url.pathname) ||
      /\/(?:api|auth|oauth|callback|login|logout|sign-?in|sign-?up|account|billing|checkout|pay|payment|webhook|admin)(?:\/|$)/i.test(url.pathname) ||
      /(?:^|[?&])(?:code|token|state|session_id)=/i.test(url.search)) return null;
  url.hostname = site.hostname;
  return url.href;
}

// Production only: public hashed CSS keeps an exact copy in the edge cache so a
// 404 (a deploy that rotated the hash) still serves the cached style; fresh
// 200 responses are stored for next time. Cache availability never blocks
// asset delivery, and security headers are applied afterwards on whatever it
// returns.
async function retainedStyle(request, response, env, ctx) {
  const url = new URL(request.url);
  if (env.SHIPSITE_ENVIRONMENT !== "production" || request.method !== "GET" || url.search ||
      request.headers.has("Authorization") || request.headers.has("Range") ||
      !/^\/(?:_next\/static\/(?:chunks|css)|__shipsite\/static)\/(?:recipe\.)?[a-z0-9_-]{8,}\.css$/i.test(url.pathname)) return response;
  try {
    const cache = globalThis.caches?.default;
    if (!cache) return response;
    if (response.status === 404) {
      const old = await cache.match(url.href);
      if (old?.status === 200 && old.headers.get("X-Shipsite-Style") === "1" && /^text\/css\b/i.test(old.headers.get("Content-Type"))) return old;
    }
    if (ctx?.waitUntil && response.status === 200 && /^text\/css\b/i.test(response.headers.get("Content-Type")) &&
        !response.headers.has("Set-Cookie") && !/private|no-store/i.test(response.headers.get("Cache-Control"))) {
      const copy = new Response(response.clone().body, { headers: {
        "Content-Type": "text/css; charset=utf-8", "Cache-Control": "public, max-age=2592000, immutable", "X-Shipsite-Style": "1",
      } });
      ctx.waitUntil(cache.put(url.href, copy).catch(() => {}));
    }
  } catch { /* Cache availability never blocks asset delivery. */ }
  return response;
}

// Transport headers on every page, redirect or asset this static path answers.
function withTransport(res, env) {
  res.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.headers.set("X-Content-Type-Options", "nosniff");
  if (env.SHIPSITE_ENVIRONMENT === "production") res.headers.set("X-Frame-Options", "DENY");
  else res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const origin = url.origin;
    const headers = new Headers();

    // Platform kit mounts first: the unified sign-in broker and the payment
    // relay answer only when their bindings exist, and return null otherwise
    // so the site's own handlers below still serve every route.
    try {
      const authResponse = await handleShipsiteAuth(request, env, { projectId: env.SHIPSITE_PROJECT_ID });
      if (authResponse) return withTransport(authResponse, env);
    } catch { /* never fall back on a broker error; the site handler runs */ }
    try {
      const relayResponse = await handleShipsiteRelay(request, env, {
        projectId: env.SHIPSITE_PROJECT_ID,
        fulfill: (event, e) => fulfillStripeEvent(event, e),
      });
      if (relayResponse) return withTransport(relayResponse, env);
    } catch { /* the site's own relay handler below still runs */ }

    try {
      if (path.startsWith("/api/")) {
        if (path === "/api/usage" || path === "/api/usage/pages" || path === "/api/pay/plan") {
          const scope = await ensureScope(request, headers, env.DB);
          if (path === "/api/usage" || path === "/api/usage/pages") return await handleUsage(request, env, headers, scope);
        }
        if (path.startsWith("/api/auth/")) return await handleAuth(path, request, env, headers, origin);
        if (path.startsWith("/api/pay/")) return await handlePay(path, request, env, headers, origin);
        if (path === "/api/_site/contact") return await handleContact(request, env, headers);
        if (path === "/api/_site/events") return await handleEvents(request, env, headers);
        if (path === "/api/stats/week") return await handleStats(request, env, headers);
        return json({ error: "not_found" }, 404, headers);
      }
    } catch (err) {
      return json({ error: "internal", detail: String(err).slice(0, 200) }, 500, headers);
    }

    // Pages: a www/apex alias of the canonical host first, a trailing slash
    // always, then the built asset with the cached-style fallback and the
    // transport headers.
    const alias = publicHostRedirect(request, env);
    if (alias) return withTransport(new Response(null, { status: 301, headers: { Location: alias } }), env);
    if (!/\.[a-z0-9]+$/i.test(path) && path !== "/" && !path.endsWith("/")) {
      return withTransport(new Response(null, { status: 308, headers: { Location: `${url.origin}${path}/${url.search}` } }), env);
    }
    const asset = await env.ASSETS.fetch(request);
    const res = await retainedStyle(request, new Response(asset.body, asset), env, ctx);
    return withTransport(res, env);
  },
};

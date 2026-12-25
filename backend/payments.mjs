// Shared Stripe payment event verification and processing for the direct
// webhook (/api/pay/webhook) and the signed owner relay (/api/pay/relay).

const encoder = new TextEncoder();

function bytesToHex(bytes) {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ab = encoder.encode(a.toLowerCase());
  const bb = encoder.encode(b.toLowerCase());
  let diff = ab.length ^ bb.length;
  const len = Math.max(ab.length, bb.length);
  for (let i = 0; i < len; i += 1) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

async function hmacSha256Hex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return bytesToHex(new Uint8Array(sig));
}

// Stripe-Signature: t=<unix seconds>,v1=<hex hmac of `${t}.${rawBody}`>.
// Multiple v1 values are allowed; timestamp must be fresh and the comparison
// is constant-time.
export async function verifyStripeSignature(rawBody, sigHeader, secret, nowMs = Date.now(), toleranceSeconds = 300) {
  if (!secret || !sigHeader || typeof rawBody !== "string") return false;
  let timestamp = null;
  const signatures = [];
  for (const part of String(sigHeader).split(",")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key === "t") timestamp = value;
    else if (key === "v1" && value) signatures.push(value);
  }
  if (!timestamp || !/^\d+$/.test(timestamp) || signatures.length === 0) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return false;
  const nowSec = Math.floor(nowMs / 1000);
  if (Math.abs(nowSec - ts) > toleranceSeconds) return false;
  const expected = await hmacSha256Hex(secret, `${timestamp}.${rawBody}`);
  let matched = false;
  for (const sig of signatures) {
    if (constantTimeEqualHex(expected, sig)) matched = true;
  }
  return matched;
}

export function probeMatches(event, request, env) {
  const project = env?.SHIPSITE_PROJECT_ID;
  if (!project) return false;
  const obj = event?.data?.object ?? event?.data ?? {};
  const eventProject =
    obj.project_id ?? obj.project ?? obj.shipsite_project_id ??
    obj.metadata?.shipsite_project_id ?? event?.project_id ?? event?.project;
  if (eventProject !== project) return false;
  let host = obj.host ?? obj.site_host ?? obj.site_url ?? obj.url ?? event?.host ?? event?.site_host;
  if (typeof host !== "string" || !host.trim()) return false;
  host = host.trim().toLowerCase();
  try {
    if (/^https?:\/\//i.test(host)) host = new URL(host).host.toLowerCase();
  } catch {
    return false;
  }
  host = host.split("/")[0].replace(/:443$/, "");
  const allowed = new Set();
  try {
    allowed.add(new URL(request.url).host.toLowerCase().replace(/:443$/, ""));
  } catch { /* ignore malformed request URL */ }
  try {
    allowed.add(new URL(env.NEXT_PUBLIC_SITE_URL).host.toLowerCase().replace(/:443$/, ""));
  } catch { /* ignore missing canonical URL */ }
  return allowed.has(host);
}

async function dbRun(db, sql, params = []) {
  return db.prepare(sql).bind(...params).run();
}
async function dbOne(db, sql, params = []) {
  return db.prepare(sql).bind(...params).first();
}

const isoNow = () => new Date().toISOString();
const isoFromSeconds = (seconds) => new Date(Number(seconds) * 1000).toISOString();
const isEmail = (value) => typeof value === "string" && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value.trim());
const idOf = (value) => (typeof value === "string" ? value : value && typeof value === "object" ? value.id ?? null : null);
const numOrNull = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);

function reject(status, error) {
  return { status, body: { error, received: false } };
}
function accept(extra = {}) {
  return { status: 200, body: { received: true, ...extra } };
}
function retry(error) {
  return { status: 503, body: { error, received: false } };
}

function livemodeOk(event, env) {
  if (env?.SHIPSITE_ENVIRONMENT === "production") {
    if (event.livemode !== true) return false;
  } else if (typeof event.livemode === "boolean" && event.livemode === true) {
    return false;
  }
  return true;
}

function projectConfigured(env) {
  return typeof env?.SHIPSITE_PROJECT_ID === "string" && env.SHIPSITE_PROJECT_ID.length > 0;
}

function metaProjectOk(meta, env, requireMeta = true) {
  if (!projectConfigured(env)) return false;
  const value = meta?.shipsite_project_id;
  if (value === undefined || value === null || value === "") return !requireMeta;
  return value === env.SHIPSITE_PROJECT_ID;
}

function allowedAmountsCents(tier, plans) {
  const plan = plans?.[tier];
  if (!plan || !(plan.price_usd > 0)) return [];
  const base = Math.round(Number(plan.price_usd) * 100);
  const values = [base];
  // Plus's first month $9 intro: a $6-off first-month promotion code.
  if (tier === "plus" && plan.period === "month") values.push(900);
  return values;
}

function endForPlan(plan, fromMs = Date.now()) {
  if (plan.period === "once") return new Date(fromMs + (plan.months_valid ?? 12) * 31 * 864e5).toISOString();
  if (plan.period === "year") return new Date(fromMs + 366 * 864e5).toISOString();
  return new Date(fromMs + 31 * 864e5).toISOString();
}

function lastEventSql() {
  return "last_event_created = CASE WHEN last_event_created IS NULL OR ? > last_event_created THEN ? ELSE last_event_created END";
}

async function locateOrder(db, { metadata, paymentIntent, chargeId, customer, invoice, subscription, providerRef }) {
  if (metadata?.shipsite_order_id) {
    const order = await dbOne(db, "SELECT * FROM orders WHERE id = ?", [metadata.shipsite_order_id]);
    if (!order) return { error: "foreign_order" };
    return { order };
  }
  const lookups = [
    ["payment_intent_id = ?", paymentIntent],
    ["charge_id = ?", chargeId],
    ["subscription_id = ?", subscription],
    ["invoice_id = ?", invoice],
    ["provider_ref = ?", providerRef],
    ["customer_id = ?", customer],
  ];
  for (const [condition, value] of lookups) {
    if (!value) continue;
    const order = await dbOne(db, `SELECT * FROM orders WHERE ${condition} ORDER BY created_at DESC LIMIT 1`, [value]);
    if (order) return { order };
  }
  return { error: "foreign_order" };
}

function orderProjectOk(order, meta, env, source) {
  if (!projectConfigured(env)) return false;
  if (meta?.shipsite_project_id && meta.shipsite_project_id !== env.SHIPSITE_PROJECT_ID) return false;
  if (order.project_id) return order.project_id === env.SHIPSITE_PROJECT_ID;
  // Historical direct orders created before project_id was stored are still ours.
  return source === "direct" || source === "webhook";
}

function orderPriceOk(order, env, source, priceFor) {
  const plan = order?.tier;
  const configured = priceFor ? priceFor(env, plan) : null;
  if (!order.price_id) return (source === "direct" || source === "webhook") && !order.project_id;
  if (!configured) return false;
  return order.price_id === configured;
}

async function applyCheckoutSessionCompleted(event, ctx) {
  const { db, env, source, plans, priceFor } = ctx;
  const s = event.data?.object ?? {};
  if (!livemodeOk(event, env)) return reject(400, "livemode_mismatch");
  const meta = s.metadata ?? {};
  const isLegacyDirect = (source === "direct" || source === "webhook") && !meta.shipsite_order_id;

  if (isLegacyDirect) {
    if (!projectConfigured(env)) return reject(400, "project_missing");
    if (meta.shipsite_project_id && meta.shipsite_project_id !== env.SHIPSITE_PROJECT_ID) {
      return reject(400, "foreign_project");
    }
    const tier = meta.shipsite_tier_id;
    const plan = tier ? plans?.[tier] : null;
    if (!plan || !(plan.price_usd > 0) || !s.id || !s.client_reference_id) {
      return reject(400, "incomplete_legacy_session");
    }
    const sessionId = String(s.id);
    const now = isoNow();
    const end = endForPlan(plan);
    const amountCents = Math.round(Number(s.amount_total ?? plan.price_usd * 100));
    await dbRun(
      db,
      "INSERT OR IGNORE INTO orders (id, scope_id, email, tier, kind, amount_usd, provider, provider_ref, status, period_start, period_end, created_at, project_id, price_id, currency, amount_paid_cents, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'stripe', ?, 'active', ?, ?, ?, ?, ?, 'usd', ?, ?)",
      [
        sessionId, s.client_reference_id,
        s.customer_details?.email ?? s.customer_email ?? meta.shipsite_email ?? null,
        tier, plan.period === "once" ? "pack" : "subscription", amountCents / 100,
        sessionId, now, end, now,
        meta.shipsite_project_id || env.SHIPSITE_PROJECT_ID, meta.shipsite_price_id || priceFor(env, tier) || null,
        amountCents, now,
      ],
    );
    await ctx.recordFunnel(db, "checkout_completed", {
      plan: tier, tier, amount_usd: amountCents / 100, provider: "stripe", order_id: sessionId,
    }, ctx.eventPath, ctx.request);
    return accept();
  }

  // Strict path for new checkouts: live project, stable local order, buyer,
  // expected amount, currency, price and provider reference are all required.
  if (!metaProjectOk(meta, env, true)) return reject(400, "foreign_project");
  const tier = meta.shipsite_tier_id;
  const plan = tier ? plans?.[tier] : null;
  if (!plan || !(plan.price_usd > 0)) return reject(400, "invalid_tier");
  const expectedPrice = priceFor(env, tier);
  if (!expectedPrice || meta.shipsite_price_id !== expectedPrice) return reject(400, "price_mismatch");
  const orderId = meta.shipsite_order_id;
  if (typeof orderId !== "string" || !orderId) return reject(400, "missing_order");
  if (typeof s.id !== "string" || !s.id) return reject(400, "missing_provider_ref");
  const order = await dbOne(db, "SELECT * FROM orders WHERE id = ?", [orderId]);
  if (!order) return reject(400, "foreign_order");
  if (order.project_id && order.project_id !== env.SHIPSITE_PROJECT_ID) return reject(400, "foreign_project");
  if (order.tier !== tier) return reject(400, "tier_mismatch");
  if (s.client_reference_id !== order.scope_id) return reject(400, "scope_mismatch");
  if (order.provider_ref && order.provider_ref !== s.id) return reject(400, "provider_ref_mismatch");
  const buyer = s.customer_details?.email ?? s.customer_email ?? meta.shipsite_email ?? null;
  if (!isEmail(buyer)) return reject(400, "buyer_missing");
  const allowed = allowedAmountsCents(tier, plans);
  if (!Number.isInteger(s.amount_total) || !allowed.includes(s.amount_total)) return reject(400, "amount_mismatch");
  if (String(s.currency ?? "").toLowerCase() !== "usd") return reject(400, "currency_mismatch");
  if (s.payment_status !== undefined && s.payment_status !== "paid" && s.payment_status !== "no_payment_required") {
    return reject(400, "not_paid");
  }
  const eventCreated = numOrNull(event.created);
  const now = isoNow();
  const end = endForPlan(plan);
  const subscriptionId = idOf(s.subscription);
  const customerId = idOf(s.customer);
  const paymentIntentId = idOf(s.payment_intent);
  await dbRun(
    db,
    `UPDATE orders SET status = CASE WHEN status IN ('pending','active') THEN 'active' ELSE status END,
       email = ?, provider_ref = COALESCE(provider_ref, ?),
       subscription_id = COALESCE(subscription_id, ?), customer_id = COALESCE(customer_id, ?),
       payment_intent_id = COALESCE(payment_intent_id, ?), price_id = ?, currency = 'usd',
       amount_paid_cents = ?, period_start = COALESCE(period_start, ?), period_end = CASE WHEN status IN ('pending','active') THEN ? ELSE period_end END,
       updated_at = ?, ${lastEventSql()}
     WHERE id = ?`,
    [buyer, s.id, subscriptionId, customerId, paymentIntentId, expectedPrice, s.amount_total, now, end, now,
      eventCreated ?? 0, eventCreated ?? 0, orderId],
  );
  if (order.status === "pending" || order.status === "active") {
    await ctx.recordFunnel(db, "checkout_completed", {
      plan: tier, tier, amount_usd: s.amount_total / 100, provider: "stripe", order_id: orderId,
    }, ctx.eventPath, ctx.request);
  }
  return accept();
}

function subPeriod(sub, plan, fallbackEndIso) {
  const item = sub.items?.data?.[0] ?? {};
  const start = numOrNull(sub.current_period_start) ?? numOrNull(item.current_period_start);
  const end = numOrNull(sub.current_period_end) ?? numOrNull(item.current_period_end);
  const startIso = start ? isoFromSeconds(start) : isoNow();
  let endIso;
  if (end) endIso = isoFromSeconds(end);
  else if (fallbackEndIso) endIso = fallbackEndIso;
  else endIso = endForPlan(plan);
  return { startIso, endIso };
}

async function applySubscriptionEvent(event, ctx) {
  const { db, env, source, plans, priceFor } = ctx;
  const sub = event.data?.object ?? {};
  if (!livemodeOk(event, env)) return reject(400, "livemode_mismatch");
  const meta = sub.metadata ?? {};
  if (!metaProjectOk(meta, env, true)) return reject(400, "foreign_project");
  const tier = meta.shipsite_tier_id;
  const plan = tier ? plans?.[tier] : null;
  if (!plan || plan.period === "once" || !(plan.price_usd > 0)) return reject(400, "invalid_tier");
  if (typeof sub.id !== "string" || !sub.id) return reject(400, "missing_provider_ref");
  const orderId = meta.shipsite_order_id;
  if (typeof orderId !== "string" || !orderId) return reject(400, "missing_order");
  const order = await dbOne(db, "SELECT * FROM orders WHERE id = ?", [orderId]);
  if (!order) return reject(400, "foreign_order");
  if (!orderProjectOk(order, meta, env, source)) return reject(400, "foreign_project");
  if (order.kind !== "subscription" || order.tier !== tier) return reject(400, "order_mismatch");
  if (order.subscription_id && order.subscription_id !== sub.id) return reject(400, "provider_ref_mismatch");
  const customerId = idOf(sub.customer);
  if (!customerId) return reject(400, "buyer_missing");
  if (order.customer_id && order.customer_id !== customerId) return reject(400, "customer_mismatch");

  const item = sub.items?.data?.[0] ?? {};
  const price = item.price ?? {};
  const priceId = idOf(price);
  const expectedPrice = priceFor(env, tier);
  if (!expectedPrice || priceId !== expectedPrice) return reject(400, "price_mismatch");
  if (order.price_id && order.price_id !== expectedPrice) return reject(400, "price_mismatch");
  const unitAmount = numOrNull(price.unit_amount);
  const expectedCents = Math.round(Number(plan.price_usd) * 100);
  if (unitAmount !== expectedCents) return reject(400, "amount_mismatch");
  const currency = String(price.currency ?? sub.currency ?? "").toLowerCase();
  if (currency !== "usd") return reject(400, "currency_mismatch");

  const buyer = isEmail(order.email) ? order.email : (isEmail(meta.shipsite_email) ? meta.shipsite_email : null);
  if (!buyer) {
    // Out-of-order: checkout.session.completed may not have arrived yet, so the
    // buyer is not known. Ask the sender to retry rather than granting blind.
    return retry("buyer_pending");
  }

  const eventCreated = numOrNull(event.created);
  if (order.last_event_created != null && eventCreated != null && eventCreated < order.last_event_created) {
    return accept({ stale: true });
  }

  const subStatus = String(sub.status ?? "").toLowerCase();
  let nextStatus = "active";
  if (event.type === "customer.subscription.deleted" || subStatus === "canceled" || subStatus === "incomplete_expired") {
    nextStatus = "canceled";
  } else if (subStatus === "past_due" || subStatus === "unpaid" || subStatus === "incomplete") {
    nextStatus = subStatus;
  } else if (subStatus === "active" || subStatus === "trialing" || subStatus === "") {
    nextStatus = "active";
  } else {
    nextStatus = subStatus;
  }
  // Never resurrect a refunded or canceled order from a later/stale event.
  let finalStatus = nextStatus;
  if (order.status === "refunded") finalStatus = "refunded";
  else if (order.status === "canceled" && nextStatus === "active") finalStatus = "canceled";

  const { startIso, endIso } = subPeriod(sub, plan, order.period_end);
  const now = isoNow();
  await dbRun(
    db,
    `UPDATE orders SET status = ?, period_start = ?, period_end = ?,
       subscription_id = ?, customer_id = ?, price_id = ?, currency = 'usd',
       invoice_id = COALESCE(?, invoice_id), email = COALESCE(?, email),
       updated_at = ?, ${lastEventSql()}
     WHERE id = ?`,
    [finalStatus, startIso, endIso, sub.id, customerId, expectedPrice,
      idOf(sub.latest_invoice), isEmail(order.email) ? order.email : buyer,
      now, eventCreated ?? 0, eventCreated ?? 0, orderId],
  );
  return accept();
}

async function applyChargeRefunded(event, ctx) {
  const { db, env, source, plans, priceFor } = ctx;
  const ch = event.data?.object ?? {};
  if (!livemodeOk(event, env)) return reject(400, "livemode_mismatch");
  const meta = ch.metadata ?? {};
  if (meta.shipsite_project_id && meta.shipsite_project_id !== env.SHIPSITE_PROJECT_ID) {
    return reject(400, "foreign_project");
  }
  if (typeof ch.id !== "string" || !ch.id) return reject(400, "missing_provider_ref");
  if (!Number.isInteger(ch.amount) || ch.amount <= 0) return reject(400, "amount_mismatch");
  if (String(ch.currency ?? "").toLowerCase() !== "usd") return reject(400, "currency_mismatch");
  const { order, error } = await locateOrder(db, {
    metadata: meta,
    paymentIntent: idOf(ch.payment_intent),
    chargeId: ch.id,
    customer: idOf(ch.customer),
    invoice: idOf(ch.invoice),
  });
  if (!order) return reject(400, error ?? "foreign_order");
  if (!orderProjectOk(order, meta, env, source)) return reject(400, "foreign_project");
  if (!orderPriceOk(order, env, source, priceFor)) return reject(400, "price_mismatch");
  const allowed = allowedAmountsCents(order.tier, plans);
  const orderCents = Math.round(Number(order.amount_usd) * 100);
  if (!allowed.includes(ch.amount) && ch.amount !== orderCents) return reject(400, "amount_mismatch");
  const buyer = isEmail(order.email)
    ? order.email
    : (isEmail(ch.billing_details?.email) ? ch.billing_details.email : (isEmail(ch.receipt_email) ? ch.receipt_email : null));
  if (!buyer) return reject(400, "buyer_missing");

  const amountRefunded = Number.isFinite(Number(ch.amount_refunded)) ? Math.max(0, Number(ch.amount_refunded)) : 0;
  const full = ch.refunded === true || amountRefunded >= ch.amount;
  const paidCents = Number.isFinite(Number(order.amount_paid_cents)) && order.amount_paid_cents > 0
    ? Number(order.amount_paid_cents) : orderCents;
  const refundedCents = Math.max(Number(order.refunded_usd ?? 0) * 100, amountRefunded);
  const finalStatus = full || refundedCents >= paidCents ? "refunded" : order.status;
  const eventCreated = numOrNull(event.created);
  const now = isoNow();
  await dbRun(
    db,
    `UPDATE orders SET status = ?, refunded_usd = ?,
       charge_id = ?, payment_intent_id = COALESCE(payment_intent_id, ?),
       customer_id = COALESCE(customer_id, ?), invoice_id = COALESCE(invoice_id, ?),
       email = COALESCE(email, ?), updated_at = ?, ${lastEventSql()}
     WHERE id = ?`,
    [finalStatus, refundedCents / 100, ch.id, idOf(ch.payment_intent), idOf(ch.customer), idOf(ch.invoice),
      buyer, now, eventCreated ?? 0, eventCreated ?? 0, order.id],
  );
  if (amountRefunded > 0 || full) {
    await ctx.recordFunnel(db, "refund", {
      plan: order.tier, tier: order.tier, amount_usd: (full && amountRefunded === 0 ? paidCents : amountRefunded) / 100,
      provider: "stripe", order_id: order.id, charge_id: ch.id,
    }, ctx.eventPath, ctx.request);
  }
  return accept();
}

async function applyRefundEvent(event, ctx) {
  const { db, env, source, plans, priceFor } = ctx;
  const r = event.data?.object ?? {};
  if (!livemodeOk(event, env)) return reject(400, "livemode_mismatch");
  const nestedCharge = r.charge && typeof r.charge === "object" ? r.charge : null;
  const meta = { ...(nestedCharge?.metadata ?? {}), ...(r.metadata ?? {}) };
  if (meta.shipsite_project_id && meta.shipsite_project_id !== env.SHIPSITE_PROJECT_ID) {
    return reject(400, "foreign_project");
  }
  if (typeof r.id !== "string" || !r.id) return reject(400, "missing_provider_ref");
  const chargeId = idOf(r.charge);
  const paymentIntent = idOf(r.payment_intent) ?? idOf(nestedCharge?.payment_intent);
  if (!chargeId && !paymentIntent && !meta.shipsite_order_id) return reject(400, "missing_provider_ref");
  if (!Number.isInteger(r.amount) || r.amount <= 0) return reject(400, "amount_mismatch");
  if (String(r.currency ?? "").toLowerCase() !== "usd") return reject(400, "currency_mismatch");
  const { order, error } = await locateOrder(db, {
    metadata: meta,
    paymentIntent,
    chargeId,
    customer: idOf(r.customer) ?? idOf(nestedCharge?.customer),
    invoice: idOf(r.invoice) ?? idOf(nestedCharge?.invoice),
  });
  if (!order) return reject(400, error ?? "foreign_order");
  if (!orderProjectOk(order, meta, env, source)) return reject(400, "foreign_project");
  if (!orderPriceOk(order, env, source, priceFor)) return reject(400, "price_mismatch");
  const allowed = allowedAmountsCents(order.tier, plans);
  const orderCents = Math.round(Number(order.amount_usd) * 100);
  const maxPaid = Math.max(orderCents, ...allowed);
  if (r.amount > maxPaid) return reject(400, "amount_mismatch");
  const buyer = isEmail(order.email)
    ? order.email
    : (isEmail(meta.shipsite_email) ? meta.shipsite_email
      : (isEmail(nestedCharge?.billing_details?.email) ? nestedCharge.billing_details.email : null));
  if (!buyer) return reject(400, "buyer_missing");

  const eventCreated = numOrNull(event.created);
  const status = String(r.status ?? "succeeded").toLowerCase();
  const now = isoNow();
  await dbRun(
    db,
    `INSERT INTO payment_refunds (refund_id, order_id, amount_cents, currency, status, event_created, created_at, updated_at)
     VALUES (?, ?, ?, 'usd', ?, ?, ?, ?)
     ON CONFLICT(refund_id) DO UPDATE SET
       order_id = excluded.order_id, amount_cents = excluded.amount_cents,
       currency = excluded.currency, status = excluded.status,
       event_created = CASE WHEN payment_refunds.event_created IS NULL OR excluded.event_created > payment_refunds.event_created
                            THEN excluded.event_created ELSE payment_refunds.event_created END,
       updated_at = excluded.updated_at`,
    [r.id, order.id, r.amount, status, eventCreated, now, now],
  );
  const totalRow = await dbOne(
    db,
    "SELECT COALESCE(SUM(amount_cents), 0) AS total FROM payment_refunds WHERE order_id = ? AND status = 'succeeded'",
    [order.id],
  );
  const totalRefundedCents = Number(totalRow?.total ?? 0);
  const paidCents = Number.isFinite(Number(order.amount_paid_cents)) && order.amount_paid_cents > 0
    ? Number(order.amount_paid_cents) : orderCents;
  const refundedCents = Math.max(Number(order.refunded_usd ?? 0) * 100, totalRefundedCents);
  const full = totalRefundedCents > 0 && totalRefundedCents >= paidCents;
  const finalStatus = full ? "refunded" : order.status;
  await dbRun(
    db,
    `UPDATE orders SET status = ?, refunded_usd = ?,
       charge_id = COALESCE(charge_id, ?), payment_intent_id = COALESCE(payment_intent_id, ?),
       customer_id = COALESCE(customer_id, ?), invoice_id = COALESCE(invoice_id, ?),
       email = COALESCE(email, ?), updated_at = ?, ${lastEventSql()}
     WHERE id = ?`,
    [finalStatus, refundedCents / 100, chargeId, paymentIntent,
      idOf(r.customer) ?? idOf(nestedCharge?.customer), idOf(r.invoice) ?? idOf(nestedCharge?.invoice),
      buyer, now, eventCreated ?? 0, eventCreated ?? 0, order.id],
  );
  if (status === "succeeded") {
    await ctx.recordFunnel(db, "refund", {
      plan: order.tier, tier: order.tier, amount_usd: r.amount / 100,
      provider: "stripe", order_id: order.id, refund_id: r.id,
    }, ctx.eventPath, ctx.request);
  }
  return accept();
}

const HANDLED_TYPES = new Set([
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "charge.refunded",
  "refund.created",
  "refund.updated",
]);

async function applyEvent(event, ctx) {
  switch (event.type) {
    case "checkout.session.completed":
      return applyCheckoutSessionCompleted(event, ctx);
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      return applySubscriptionEvent(event, ctx);
    case "charge.refunded":
      return applyChargeRefunded(event, ctx);
    case "refund.created":
    case "refund.updated":
      return applyRefundEvent(event, ctx);
    default:
      return accept({ ignored: true });
  }
}

async function processInner(event, ctx) {
  const { db } = ctx;
  if (!event || typeof event !== "object" || typeof event.id !== "string" || !event.id || typeof event.type !== "string" || !event.type) {
    return reject(400, "invalid_event");
  }
  if (!db) return { status: 500, body: { error: "db_missing", received: false } };
  const existing = await dbOne(db, "SELECT event_id, status FROM payment_events WHERE event_id = ?", [event.id]);
  if (existing && (existing.status === "processed" || existing.status === "ignored")) {
    return accept({ duplicate: true });
  }
  const result = await applyEvent(event, ctx);
  if (result.status !== 200) return result;
  const eventCreated = numOrNull(event.created);
  const now = isoNow();
  await dbRun(
    db,
    `INSERT INTO payment_events (event_id, type, source, status, project_id, order_id, event_created, created_at, processed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(event_id) DO UPDATE SET
       status = excluded.status, source = excluded.source,
       order_id = COALESCE(excluded.order_id, payment_events.order_id),
       processed_at = excluded.processed_at`,
    [
      event.id, event.type, ctx.source ?? "unknown",
      HANDLED_TYPES.has(event.type) ? "processed" : "ignored",
      ctx.env?.SHIPSITE_PROJECT_ID ?? null,
      ctx.orderId ?? null, eventCreated, now, now,
    ],
  );
  return result;
}

// Only a committed effect or a verified duplicate answers 200 received:true;
// any thrown DB failure becomes a 5xx so the sender retries.
export async function processStripeEvent(event, ctx) {
  try {
    return await processInner(event, ctx);
  } catch {
    return { status: 500, body: { error: "write_failed", received: false } };
  }
}

/**
 * Shared fulfillment for an ALREADY VERIFIED Stripe event — no
 * Stripe-Signature or OWNER_RELAY_SECRET check happens here. Used by the
 * site's own /api/pay/webhook (which verifies STRIPE_WEBHOOK_SECRET first)
 * and by the platform relay mount (handleShipsiteRelay) after its own
 * verification. Dedupe runs by Stripe event id across both paths: the row
 * (payment_events, status processed) is written in the same transaction as
 * the business effect, so a retry on either path sees it and answers
 * received:true without reapplying the effect.
 *
 * Returns { received: true } only after the DB writes commit; throws (or
 * the relay sees a non-true outcome) on failure so the sender retries.
 *
 * The site registers its plan table, price mapping and funnel recorder once
 * at module load (setFulfillContext); the event itself is ALREADY VERIFIED by
 * whichever path called this (the Worker's STRIPE_WEBHOOK_SECRET check, or
 * handleShipsiteRelay's OWNER_RELAY_SECRET check) — no signature check here.
 */
let fulfillCtx = {};
export function setFulfillContext(ctx) { fulfillCtx = ctx ?? {}; }

export async function fulfillStripeEvent(event, env, opts = {}) {
  const result = await processStripeEvent(event, {
    db: opts.db ?? env.DB,
    env,
    source: opts.source ?? "relay",
    request: opts.request ?? null,
    plans: fulfillCtx.plans ?? {},
    priceFor: fulfillCtx.priceFor ?? null,
    recordFunnel: fulfillCtx.recordFunnel ?? (() => {}),
    eventPath: opts.eventPath ?? "/api/pay/relay",
  });
  if (result?.status && (result.status < 200 || result.status >= 300)) {
    return result.body && typeof result.body === "object" ? result.body : { received: false };
  }
  const body = result?.body && typeof result.body === "object" ? result.body : result;
  if (body && typeof body === "object" && body.received === true) return body;
  return { received: false };
}

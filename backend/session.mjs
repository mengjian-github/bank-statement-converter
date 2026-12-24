// Shared session helpers for the platform auth table shipsite_sessions.
// The token is the shipsite_session cookie value; the row stores only its
// SHA-256 hex digest, so a leaked table row cannot be replayed.
export const SESSION_COOKIE_NAME = "shipsite_session";
export const SESSION_HINT_COOKIE_NAME = "shipsite_session_hint";

export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(value)));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function cookieValue(request, name) {
  const cookie = request.headers.get("Cookie") ?? "";
  for (const part of cookie.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      try { return decodeURIComponent(part.slice(idx + 1).trim()); } catch { return part.slice(idx + 1).trim(); }
    }
  }
  return null;
}

// The unexpired shipsite_sessions row for this cookie token, or null.
export async function verifySession(db, token) {
  if (!db || !token) return null;
  try {
    const hash = await sha256Hex(token);
    const row = await db.prepare(
      "SELECT id, token_hash, user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash = ?",
    ).bind(hash).first();
    if (!row) return null;
    const expires = Date.parse(String(row.expires_at ?? ""));
    if (!Number.isFinite(expires) || expires <= Date.now()) return null;
    return row;
  } catch {
    return null;
  }
}

export async function readSession(request, db) {
  const token = cookieValue(request, SESSION_COOKIE_NAME);
  if (!token) return null;
  return verifySession(db, token);
}

// Delete (revoke) the row this cookie token points at; harmless when absent.
export async function revokeSession(db, token) {
  if (!db || !token) return;
  try {
    const hash = await sha256Hex(token);
    await db.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?").bind(hash).run();
  } catch { /* a missing table must not break the visitor's logout */ }
}

// Both cookies cleared: the HttpOnly session token and its readable hint.
export function clearSessionCookies(headers) {
  const attrs = "; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; SameSite=Lax";
  headers.append("Set-Cookie", `${SESSION_COOKIE_NAME}=;${attrs}`);
  headers.append("Set-Cookie", `${SESSION_HINT_COOKIE_NAME}=;${attrs}`);
}

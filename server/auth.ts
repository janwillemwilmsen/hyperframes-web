import type { Context, Next } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { config } from "./config.js";

const COOKIE_NAME = "hf_auth";

function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function extractSecret(c: Context): string {
  const cookie = getCookie(c, COOKIE_NAME) ?? "";
  if (cookie) return cookie;
  const auth = c.req.header("authorization") ?? "";
  return auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
}

export function isAuthed(c: Context): boolean {
  const provided = extractSecret(c);
  return !!provided && sameSecret(provided, config.webSecret);
}

export async function requireAuth(c: Context, next: Next) {
  if (!isAuthed(c)) return c.json({ error: "unauthorized" }, 401);
  await next();
}

export async function loginHandler(c: Context) {
  const ct = c.req.header("content-type") ?? "";
  const data = ct.includes("application/json")
    ? await c.req.json()
    : await c.req.parseBody();
  const secret = String((data as { secret?: unknown })?.secret ?? "");
  if (!secret || !sameSecret(secret, config.webSecret)) {
    return c.json({ error: "invalid_secret" }, 401);
  }
  setCookie(c, COOKIE_NAME, secret, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
    secure: config.secureCookie,
  });
  return c.json({ ok: true });
}

export function logoutHandler(c: Context) {
  deleteCookie(c, COOKIE_NAME, { path: "/" });
  return c.json({ ok: true });
}

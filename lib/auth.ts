import "server-only";
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import { isDemo } from "./db";
import type { Biz } from "./business";

/**
 * Owner sign in for the dashboard.
 * Single mode: one shared password, ADMIN_PASSWORD (demo mode accepts "demo").
 * LWS service: each business has its own password, stored only as a scrypt hash ("scrypt$salt$hash").
 * The session cookie is tied to the business and its current password, so changing it signs everyone out.
 */

const COOKIE = "owner_session";

/** A demo business with no password set opens with "demo", so prospects can try the dashboard. */
const demoOpen = (biz: Biz) => Boolean(biz.id && biz.settings.demo && !biz.adminHash);

function secretFor(biz: Biz) {
  if (demoOpen(biz)) return "demo-business";
  if (biz.id) return biz.adminHash ?? "";
  return process.env.ADMIN_PASSWORD || (isDemo ? "demo" : "");
}

function token(biz: Biz) {
  const key = process.env.SESSION_SECRET || secretFor(biz);
  return createHmac("sha256", key).update(`owner:${biz.id ?? "single"}:${secretFor(biz)}`).digest("hex");
}

/** Makes the stored hash for a new owner password. */
export function hashPassword(plain: string, salt = randomBytes(16).toString("hex")) {
  return `scrypt$${salt}$${scryptSync(plain, salt, 32).toString("hex")}`;
}

export function checkPassword(biz: Biz, attempt: string) {
  if (demoOpen(biz)) return attempt.trim().toLowerCase() === "demo";
  if (biz.id) {
    const [kind, salt, hash] = (biz.adminHash ?? "").split("$");
    if (kind !== "scrypt" || !salt || !hash) return false;
    const got = scryptSync(attempt, salt, 32);
    const want = Buffer.from(hash, "hex");
    return got.length === want.length && timingSafeEqual(got, want);
  }
  const real = secretFor(biz);
  if (!real) return false;
  const a = Buffer.from(attempt);
  const b = Buffer.from(real);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function signIn(biz: Biz) {
  (await cookies()).set(COOKIE, token(biz), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
}

export async function signOut() {
  const jar = await cookies();
  jar.set(COOKIE, "", { path: "/", maxAge: 0 });
}

export async function isOwner(biz: Biz) {
  if (!secretFor(biz)) return false;
  const got = (await cookies()).get(COOKIE)?.value ?? "";
  const want = token(biz);
  return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Biz } from "./business";
import type { Booking } from "./types";

/**
 * Stripe Checkout over plain HTTPS. Only used when the tier includes payments and a deposit is set.
 * Single mode uses the client's own key. In the LWS service, LWS's platform key acts on each client's
 * own Stripe account through Stripe Connect, so deposits land with the client and no client keys are kept.
 */

export const stripeReady = (biz: Biz) => Boolean(process.env.STRIPE_SECRET_KEY) && (biz.id === null || Boolean(biz.stripeAccount));

async function stripe(biz: Biz, path: string, init?: { method?: string; body?: URLSearchParams }) {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: init?.method ?? "GET",
    headers: {
      Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
      "Content-Type": "application/x-www-form-urlencoded",
      ...(biz.id && biz.stripeAccount ? { "Stripe-Account": biz.stripeAccount } : {}),
    },
    body: init?.body,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json?.error?.message ?? "Stripe error");
  return json;
}

export async function depositCheckout(biz: Biz, b: Booking, origin: string): Promise<string> {
  const config = biz.settings;
  const amount = Math.round(config.payments.deposit * 100);
  const body = new URLSearchParams({
    mode: "payment",
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": config.payments.currency,
    "line_items[0][price_data][unit_amount]": String(amount),
    "line_items[0][price_data][product_data][name]": `Deposit: ${b.service_name ?? "booking"}`,
    customer_email: b.email,
    client_reference_id: b.id,
    "metadata[booking_id]": b.id,
    success_url: `${origin}/booked?id=${b.id}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/?cancelled=1`,
    // Unpaid holds release themselves after 30 minutes.
    expires_at: String(Math.floor(Date.now() / 1000) + 30 * 60),
  });
  if (biz.id) body.set("metadata[business_id]", biz.id);
  const session = await stripe(biz, "checkout/sessions", { method: "POST", body });
  return session.url as string;
}

export async function sessionPaid(biz: Biz, sessionId: string, bookingId: string) {
  const s = await stripe(biz, `checkout/sessions/${encodeURIComponent(sessionId)}`);
  return s.payment_status === "paid" && s.client_reference_id === bookingId;
}

/**
 * Checks a webhook really came from Stripe (the Stripe-Signature header, HMAC SHA-256 over
 * "timestamp.body" with STRIPE_WEBHOOK_SECRET) and isn't a replay older than five minutes.
 */
export function verifyWebhook(raw: string, header: string | null, secret: string, now = Date.now()): boolean {
  if (!header || !secret) return false;
  const parts = header.split(",").map((p) => p.split("=") as [string, string]);
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  if (!t || Math.abs(now / 1000 - t) > 300) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${raw}`).digest();
  return parts
    .filter(([k]) => k === "v1")
    .some(([, v]) => {
      const got = Buffer.from(v ?? "", "hex");
      return got.length === expected.length && timingSafeEqual(got, expected);
    });
}

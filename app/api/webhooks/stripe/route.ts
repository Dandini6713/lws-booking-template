import { NextResponse } from "next/server";
import { confirmDeposit, releaseHold } from "@/lib/store";
import { verifyWebhook } from "@/lib/stripe";
import { notifyNew, notifyPaidClash } from "@/lib/notify";

export const dynamic = "force-dynamic";

/**
 * Stripe tells us about deposits here, so a booking is confirmed even if the customer closes the tab
 * before landing back on the confirmation page. In Stripe: Developers > Webhooks > Add endpoint,
 * URL https://<booking domain>/api/webhooks/stripe, events checkout.session.completed and
 * checkout.session.expired, then copy the signing secret into STRIPE_WEBHOOK_SECRET.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifyWebhook(raw, req.headers.get("stripe-signature"), process.env.STRIPE_WEBHOOK_SECRET ?? "")) {
    return NextResponse.json({ error: "Bad signature" }, { status: 400 });
  }
  const event = JSON.parse(raw) as { type: string; data: { object: { client_reference_id?: string; payment_status?: string; metadata?: { booking_id?: string } } } };
  const session = event.data.object;
  const id = session.metadata?.booking_id ?? session.client_reference_id;
  if (!id) return NextResponse.json({ ok: true, ignored: "no booking" });

  if (event.type === "checkout.session.completed" && session.payment_status === "paid") {
    const done = await confirmDeposit(id);
    // Null means the confirmation page got there first and the emails have already gone.
    if (done?.clash) await notifyPaidClash(done.booking);
    else if (done) await notifyNew(done.booking);
    return NextResponse.json({ ok: true, confirmed: Boolean(done && !done.clash) });
  }
  if (event.type === "checkout.session.expired") {
    await releaseHold(id);
    return NextResponse.json({ ok: true, released: true });
  }
  return NextResponse.json({ ok: true, ignored: event.type });
}

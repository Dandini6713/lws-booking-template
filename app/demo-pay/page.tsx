import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Chrome from "@/components/Chrome";
import { currentBusiness } from "@/lib/business";
import { getBooking } from "@/lib/store";
import { when } from "@/lib/notify";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Deposit (demo)", robots: { index: false, follow: false } };

/** Demo businesses only: stands in for Stripe Checkout so prospects see the deposit step without paying. */
export default async function DemoPay({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const { id } = await searchParams;
  const biz = await currentBusiness();
  if (!id || !biz?.settings.demo) notFound();
  const b = await getBooking(biz, id);
  if (!b || b.deposit_status !== "pending") notFound();

  return (
    <Chrome>
      <header className="hero">
        <h1 className="display">Secure your time</h1>
        <p>On a live page this is where your customer pays the deposit by card, Apple Pay or Google Pay, straight into your own Stripe account.</p>
      </header>
      <div className="paycard">
        <span className="paycard-amount">£{b.deposit_amount}</span>
        <div className="paycard-row">
          <span>{b.service_name}{b.staff_name ? ` with ${b.staff_name}` : ""}</span>
        </div>
        <div className="paycard-row">
          <span>{when(biz, b)}</span>
        </div>
        <p className="fineprint">This is a demo, so no card is needed and nothing is charged. The time is held for 30 minutes, just like the real thing.</p>
        <form method="post" action="/api/demo-pay">
          <input type="hidden" name="id" value={b.id} />
          <button className="btn" style={{ width: "100%" }}>Pay £{b.deposit_amount} deposit (demo)</button>
        </form>
        <a className="btn btn-ghost" href={`/api/demo-pay?cancel=${encodeURIComponent(b.id)}`}>Cancel</a>
      </div>
    </Chrome>
  );
}

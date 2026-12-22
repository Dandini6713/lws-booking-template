import { NextResponse } from "next/server";
import { currentBusiness } from "@/lib/business";
import { confirmDeposit, releaseHold } from "@/lib/store";
import { notifyNew } from "@/lib/notify";

export const dynamic = "force-dynamic";

/** Demo businesses only: "pays" the deposit exactly as the Stripe webhook would, without any money. */
export async function POST(req: Request) {
  const biz = await currentBusiness();
  if (!biz?.settings.demo) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const id = String((await req.formData()).get("id") ?? "");
  const done = await confirmDeposit(biz, id);
  if (done && !done.clash) await notifyNew(biz, done.booking);
  return NextResponse.redirect(new URL(`/booked?id=${encodeURIComponent(id)}`, req.url), 303);
}

/** Cancel on the demo deposit page: free the time, as an expired Stripe checkout would. */
export async function GET(req: Request) {
  const biz = await currentBusiness();
  if (!biz?.settings.demo) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const id = new URL(req.url).searchParams.get("cancel") ?? "";
  await releaseHold(biz, id);
  return NextResponse.redirect(new URL("/?cancelled=1", req.url), 303);
}

import { NextResponse } from "next/server";
import { allBusinesses } from "@/lib/business";
import { dueForReminder, updateBooking } from "@/lib/store";
import { notifyReminder } from "@/lib/notify";
import { topUpDemo } from "@/lib/demo";

export const dynamic = "force-dynamic";

/** Called by Vercel Cron (see vercel.json). Vercel sends CRON_SECRET as a bearer token. One run covers every business. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }
  const report: Record<string, number | string> = {};
  for (const biz of await allBusinesses()) {
    if (!biz.features.reminders) {
      report[biz.slug] = "off";
      continue;
    }
    try {
      if (biz.settings.demo) await topUpDemo(biz);
      const due = await dueForReminder(biz, biz.settings.reminders.hoursBefore);
      for (const b of due) {
        await notifyReminder(biz, b);
        await updateBooking(biz, b.id, { reminder_sent: true });
      }
      report[biz.slug] = due.length;
    } catch (e) {
      // One business's problem must not stop everyone else's reminders.
      console.error(`[reminders ${biz.slug}]`, e);
      report[biz.slug] = "failed";
    }
  }
  return NextResponse.json({ sent: report });
}

import { NextResponse } from "next/server";
import { currentBusiness } from "@/lib/business";
import { bookingsBetween } from "@/lib/store";
import { dayWindow, freeSlots, rulesOf } from "@/lib/slots";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const biz = await currentBusiness();
  if (!biz) return NextResponse.json({ error: "No booking page here" }, { status: 404 });
  const { settings } = biz;
  const url = new URL(req.url);
  const date = url.searchParams.get("date") ?? "";
  const service = settings.services.find((s) => s.id === url.searchParams.get("service"));
  const staffParam = url.searchParams.get("staff");
  const staffId = staffParam && settings.staff.some((s) => s.id === staffParam) ? staffParam : null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !service) {
    return NextResponse.json({ error: "Pick a service and a date" }, { status: 400 });
  }
  const { from, to } = dayWindow(date, settings.hours.timezone);
  const taken = await bookingsBetween(biz, from, to);
  return NextResponse.json({ slots: freeSlots(date, service, taken, { staffId, rules: rulesOf(settings) }) });
}

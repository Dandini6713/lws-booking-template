import "server-only";
import type { Booking, NewBooking } from "./types";
import { addDays, dateIn, zonedToUtc } from "./time";
import { hoursOn, rulesOf, staffFor } from "./slots";

import { db, isDemo } from "./db";
import { single, type Biz } from "./business";

/**
 * Data layer. Supabase when keys are set, otherwise demo mode (sample bookings in memory, single mode only).
 * Every query is scoped to one business, so in the LWS service one client can never see another's bookings.
 */

export { isDemo };

type Filterable = { eq(col: string, v: unknown): unknown; is(col: string, v: null): unknown };

/** Narrows any bookings query to one business. Supabase's builder types are too deep to spell out here. */
function scoped<Q>(q: Q, biz: Biz): Q {
  const f = q as unknown as Filterable;
  return (biz.id ? f.eq("business_id", biz.id) : f.is("business_id", null)) as Q;
}

// ---------- demo store ----------
const g = globalThis as unknown as { __demo?: Booking[] };

function seed(): Booking[] {
  const config = single.settings;
  const tz = config.hours.timezone;
  const today = dateIn(Date.now(), tz);
  const people = [
    ["Sophie Walsh", "sophie@example.com", "07700 900101"],
    ["Hannah Byrne", "hannah@example.com", "07700 900102"],
    ["Megan Doyle", "megan@example.com", "07700 900103"],
    ["Ellie Grant", "ellie@example.com", "07700 900104"],
    ["Chloe Martin", "chloe@example.com", "07700 900105"],
  ];
  const out: Booking[] = [];
  let i = 0;
  for (let d = 0; d < 6; d++) {
    const date = addDays(today, d);
    const day = config.hours.week[new Date(date + "T12:00:00Z").getUTCDay()];
    if (!day) continue;
    for (const t of ["10:00", "13:30"]) {
      const svc = config.services[i % config.services.length];
      const [name, email, phone] = people[i % people.length];
      const start = zonedToUtc(date, t, tz);
      out.push({
        id: `demo-${i}`,
        created_at: new Date(Date.now() - 86400000 * (3 - (i % 3))).toISOString(),
        kind: config.mode === "quote" ? "quote" : "booking",
        status: d === 0 && t === "10:00" ? "completed" : i % 4 === 0 ? "pending" : "confirmed",
        service_id: svc.id,
        service_name: config.mode === "quote" ? null : svc.name,
        ...demoStaff(svc.id, date, i),
        start_at: config.mode === "quote" ? null : new Date(start).toISOString(),
        end_at: config.mode === "quote" ? null : new Date(start + (svc.duration || 60) * 60000).toISOString(),
        preferred_date: null,
        preferred_window: null,
        name,
        email,
        phone,
        notes: i % 3 === 0 ? "First visit, would like a patch test." : null,
        job_type: config.mode === "quote" ? config.quoteJobTypes[i % config.quoteJobTypes.length] : null,
        postcode: config.mode === "quote" ? "L34 5QR" : null,
        deposit_amount: config.payments.deposit || null,
        deposit_status: config.payments.deposit && config.mode === "booking" ? "paid" : "none",
        reminder_sent: false,
      });
      i++;
    }
  }
  return out;
}

function demoStaff(serviceId: string, date: string, i: number) {
  const rules = rulesOf(single.settings);
  const team = staffFor(serviceId, rules).filter((s) => hoursOn(s, date, rules));
  const s = team[i % Math.max(team.length, 1)];
  return { staff_id: s?.id ?? null, staff_name: s?.name ?? null };
}

function demo() {
  if (!g.__demo) g.__demo = seed();
  return g.__demo;
}

// ---------- public API ----------

/** Bookings that overlap a UTC window, excluding cancelled. Used for slot checks. */
export async function bookingsBetween(biz: Biz, fromIso: string, toIso: string): Promise<Pick<Booking, "start_at" | "end_at" | "staff_id">[]> {
  // An unpaid deposit holds the slot for 30 minutes (the Stripe checkout lifetime), then releases it.
  const holdCutoff = new Date(Date.now() - 30 * 60000).toISOString();
  if (isDemo) {
    return demo().filter(
      (b) =>
        b.status !== "cancelled" &&
        !(b.deposit_status === "pending" && b.created_at < holdCutoff && b.status === "pending") &&
        b.start_at && b.end_at && b.start_at < toIso && b.end_at > fromIso,
    );
  }
  const { data, error } = await scoped(db().from("bookings").select("start_at,end_at,staff_id"), biz)
    .neq("status", "cancelled")
    .or(`deposit_status.neq.pending,created_at.gt.${holdCutoff}`)
    .lt("start_at", toIso)
    .gt("end_at", fromIso);
  if (error) throw error;
  return data ?? [];
}

export async function listBookings(biz: Biz): Promise<Booking[]> {
  if (isDemo) {
    return [...demo()].sort((a, b) => (a.start_at ?? a.created_at).localeCompare(b.start_at ?? b.created_at));
  }
  const since = new Date(Date.now() - 1000 * 60 * 60 * 24 * 14).toISOString();
  const { data, error } = await scoped(db().from("bookings").select("*"), biz)
    .or(`start_at.gte.${since},start_at.is.null`)
    .order("start_at", { ascending: true, nullsFirst: false })
    .limit(500);
  if (error) throw error;
  return (data ?? []) as Booking[];
}

export async function getBooking(biz: Biz, id: string): Promise<Booking | null> {
  if (isDemo) return demo().find((b) => b.id === id) ?? null;
  if (!UUID.test(id)) return null;
  const { data } = await scoped(db().from("bookings").select("*").eq("id", id), biz).maybeSingle();
  return (data as Booking) ?? null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Which business a booking belongs to, for Stripe webhooks that arrive without a web address. */
export async function businessOfBooking(id: string): Promise<{ business_id: string | null } | null> {
  if (isDemo) return demo().some((b) => b.id === id) ? { business_id: null } : null;
  if (!UUID.test(id)) return null;
  const { data } = await db().from("bookings").select("business_id").eq("id", id).maybeSingle();
  return (data as { business_id: string | null }) ?? null;
}

export async function createBooking(biz: Biz, input: NewBooking): Promise<Booking> {
  const row = {
    status: "pending" as const,
    deposit_status: "none" as const,
    reminder_sent: input.email.endsWith("@example.com"),
    ...input,
    staff_id: input.staff_id ?? null,
    staff_name: input.staff_name ?? null,
    business_id: biz.id,
  };
  if (isDemo) {
    const b: Booking = { ...row, id: `demo-${crypto.randomUUID().slice(0, 8)}`, created_at: new Date().toISOString() };
    demo().push(b);
    return b;
  }
  if (row.start_at) await releaseStaleHolds(biz);
  const { data, error } = await db().from("bookings").insert(row).select("*").single();
  // 23P01: the database's own no-overlap rule caught two people booking the same person at once.
  if (error?.code === "23P01") throw new SlotTaken();
  if (error) throw error;
  return data as Booking;
}

/** Thrown when someone else took the time between the check and the save. */
export class SlotTaken extends Error {
  constructor() {
    super("slot taken");
  }
}

/** Unpaid deposit holds older than 30 minutes are cancelled, so the no-overlap rule lets the time go. */
async function releaseStaleHolds(biz: Biz) {
  const cutoff = new Date(Date.now() - 30 * 60000).toISOString();
  const { error } = await scoped(db().from("bookings").update({ status: "cancelled" }), biz)
    .eq("status", "pending")
    .eq("deposit_status", "pending")
    .lt("created_at", cutoff);
  if (error) console.error("[hold release failed]", error.message);
}

/**
 * Marks a deposit paid and confirms the booking, once. Both the Stripe webhook and the confirmation
 * page call this; only the caller that actually flips it gets the booking back, so emails go once.
 */
export async function confirmDeposit(biz: Biz, id: string): Promise<{ booking: Booking; clash: boolean } | null> {
  if (isDemo) {
    const b = demo().find((x) => x.id === id);
    if (!b || b.deposit_status !== "pending") return null;
    Object.assign(b, { deposit_status: "paid", status: "confirmed" });
    return { booking: b, clash: false };
  }
  const { data, error } = await scoped(db().from("bookings").update({ deposit_status: "paid", status: "confirmed" }), biz)
    .eq("id", id)
    .eq("deposit_status", "pending")
    .select("*")
    .maybeSingle();
  if (error?.code === "23P01") {
    // Paid right at the end of the hold, after someone else took the time. Keep the money on record
    // and leave the booking cancelled so the owner can rebook or refund; never double book.
    const { data: paid, error: e2 } = await scoped(db().from("bookings").update({ deposit_status: "paid" }), biz)
      .eq("id", id)
      .eq("deposit_status", "pending")
      .select("*")
      .maybeSingle();
    if (e2) throw e2;
    return paid ? { booking: paid as Booking, clash: true } : null;
  }
  if (error) throw error;
  return data ? { booking: data as Booking, clash: false } : null;
}

/** Stripe said the checkout expired unpaid: free the time straight away. */
export async function releaseHold(biz: Biz, id: string): Promise<void> {
  if (isDemo) {
    const b = demo().find((x) => x.id === id);
    if (b && b.deposit_status === "pending" && b.status === "pending") b.status = "cancelled";
    return;
  }
  const { error } = await scoped(db().from("bookings").update({ status: "cancelled" }), biz)
    .eq("id", id)
    .eq("status", "pending")
    .eq("deposit_status", "pending");
  if (error) throw error;
}

export async function updateBooking(biz: Biz, id: string, patch: Partial<Booking>): Promise<Booking | null> {
  if (isDemo) {
    const b = demo().find((x) => x.id === id);
    if (!b) return null;
    Object.assign(b, patch);
    return b;
  }
  const { data, error } = await scoped(db().from("bookings").update(patch).eq("id", id), biz).select("*").single();
  if (error) throw error;
  return data as Booking;
}

/** Confirmed live bookings starting inside the reminder window that haven't had one yet. */
export async function dueForReminder(biz: Biz, hoursBefore: number): Promise<Booking[]> {
  const now = Date.now();
  const from = new Date(now).toISOString();
  const to = new Date(now + hoursBefore * 3600000).toISOString();
  if (isDemo) return demo().filter((b) => b.status === "confirmed" && !b.reminder_sent && b.start_at && b.start_at >= from && b.start_at <= to);
  const { data, error } = await scoped(db().from("bookings").select("*"), biz)
    .eq("status", "confirmed")
    .eq("reminder_sent", false)
    .gte("start_at", from)
    .lte("start_at", to);
  if (error) throw error;
  return (data ?? []) as Booking[];
}

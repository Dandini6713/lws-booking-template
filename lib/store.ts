import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import config from "@/business.config";
import type { Booking, NewBooking } from "./types";
import { addDays, dateIn, zonedToUtc } from "./time";
import { hoursOn, staffFor } from "./slots";

/**
 * Data layer. With SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY set it uses Supabase.
 * Without them it runs in demo mode: an in-memory store seeded with sample bookings,
 * so a preview link works the moment it's deployed, before any accounts exist.
 */

export const isDemo = !(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);

let client: SupabaseClient | null = null;
function db() {
  if (!client) {
    client = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { persistSession: false },
    });
  }
  return client;
}

// ---------- demo store ----------
const g = globalThis as unknown as { __demo?: Booking[] };

function seed(): Booking[] {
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
  const team = staffFor(serviceId).filter((s) => hoursOn(s, date));
  const s = team[i % Math.max(team.length, 1)];
  return { staff_id: s?.id ?? null, staff_name: s?.name ?? null };
}

function demo() {
  if (!g.__demo) g.__demo = seed();
  return g.__demo;
}

// ---------- public API ----------

/** Bookings that overlap a UTC window, excluding cancelled. Used for slot checks. */
export async function bookingsBetween(fromIso: string, toIso: string): Promise<Pick<Booking, "start_at" | "end_at" | "staff_id">[]> {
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
  const { data, error } = await db()
    .from("bookings")
    .select("start_at,end_at,staff_id")
    .neq("status", "cancelled")
    .or(`deposit_status.neq.pending,created_at.gt.${holdCutoff}`)
    .lt("start_at", toIso)
    .gt("end_at", fromIso);
  if (error) throw error;
  return data ?? [];
}

export async function listBookings(): Promise<Booking[]> {
  if (isDemo) {
    return [...demo()].sort((a, b) => (a.start_at ?? a.created_at).localeCompare(b.start_at ?? b.created_at));
  }
  const since = new Date(Date.now() - 1000 * 60 * 60 * 24 * 14).toISOString();
  const { data, error } = await db()
    .from("bookings")
    .select("*")
    .or(`start_at.gte.${since},start_at.is.null`)
    .order("start_at", { ascending: true, nullsFirst: false })
    .limit(500);
  if (error) throw error;
  return (data ?? []) as Booking[];
}

export async function getBooking(id: string): Promise<Booking | null> {
  if (isDemo) return demo().find((b) => b.id === id) ?? null;
  const { data } = await db().from("bookings").select("*").eq("id", id).maybeSingle();
  return (data as Booking) ?? null;
}

export async function createBooking(input: NewBooking): Promise<Booking> {
  const row = {
    status: "pending" as const,
    deposit_status: "none" as const,
    reminder_sent: false,
    ...input,
    staff_id: input.staff_id ?? null,
    staff_name: input.staff_name ?? null,
  };
  if (isDemo) {
    const b: Booking = { ...row, id: `demo-${crypto.randomUUID().slice(0, 8)}`, created_at: new Date().toISOString() };
    demo().push(b);
    return b;
  }
  if (row.start_at) await releaseStaleHolds();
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
async function releaseStaleHolds() {
  const cutoff = new Date(Date.now() - 30 * 60000).toISOString();
  const { error } = await db()
    .from("bookings")
    .update({ status: "cancelled" })
    .eq("status", "pending")
    .eq("deposit_status", "pending")
    .lt("created_at", cutoff);
  if (error) console.error("[hold release failed]", error.message);
}

/**
 * Marks a deposit paid and confirms the booking, once. Both the Stripe webhook and the confirmation
 * page call this; only the caller that actually flips it gets the booking back, so emails go once.
 */
export async function confirmDeposit(id: string): Promise<{ booking: Booking; clash: boolean } | null> {
  if (isDemo) {
    const b = demo().find((x) => x.id === id);
    if (!b || b.deposit_status !== "pending") return null;
    Object.assign(b, { deposit_status: "paid", status: "confirmed" });
    return { booking: b, clash: false };
  }
  const { data, error } = await db()
    .from("bookings")
    .update({ deposit_status: "paid", status: "confirmed" })
    .eq("id", id)
    .eq("deposit_status", "pending")
    .select("*")
    .maybeSingle();
  if (error?.code === "23P01") {
    // Paid right at the end of the hold, after someone else took the time. Keep the money on record
    // and leave the booking cancelled so the owner can rebook or refund; never double book.
    const { data: paid, error: e2 } = await db()
      .from("bookings")
      .update({ deposit_status: "paid" })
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
export async function releaseHold(id: string): Promise<void> {
  if (isDemo) {
    const b = demo().find((x) => x.id === id);
    if (b && b.deposit_status === "pending" && b.status === "pending") b.status = "cancelled";
    return;
  }
  const { error } = await db()
    .from("bookings")
    .update({ status: "cancelled" })
    .eq("id", id)
    .eq("status", "pending")
    .eq("deposit_status", "pending");
  if (error) throw error;
}

export async function updateBooking(id: string, patch: Partial<Booking>): Promise<Booking | null> {
  if (isDemo) {
    const b = demo().find((x) => x.id === id);
    if (!b) return null;
    Object.assign(b, patch);
    return b;
  }
  const { data, error } = await db().from("bookings").update(patch).eq("id", id).select("*").single();
  if (error) throw error;
  return data as Booking;
}

/** Confirmed live bookings starting inside the reminder window that haven't had one yet. */
export async function dueForReminder(hoursBefore: number): Promise<Booking[]> {
  const now = Date.now();
  const from = new Date(now).toISOString();
  const to = new Date(now + hoursBefore * 3600000).toISOString();
  if (isDemo) return demo().filter((b) => b.status === "confirmed" && !b.reminder_sent && b.start_at && b.start_at >= from && b.start_at <= to);
  const { data, error } = await db()
    .from("bookings")
    .select("*")
    .eq("status", "confirmed")
    .eq("reminder_sent", false)
    .gte("start_at", from)
    .lte("start_at", to);
  if (error) throw error;
  return (data ?? []) as Booking[];
}

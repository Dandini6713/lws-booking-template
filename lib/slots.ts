import config, { type DayHours, type Service, type Settings, type StaffMember } from "@/business.config";
import { addDays, dateIn, hhmm, minutes, weekdayOf, zonedToUtc } from "./time";

/** A free start time. `staff` lists who is free for the whole appointment (empty when there are no diaries). */
export type Slot = { time: string; iso: string; staff: string[] };

/** What the slot maths needs to know about an existing booking. */
export type Taken = { start_at: string | null; end_at: string | null; staff_id?: string | null };

/** Everything the slot maths reads, so one engine can serve any business, not just this config. */
export type Rules = {
  timezone: string;
  week: Record<number, DayHours>;
  slotStep: number;
  minNotice: number;
  bookAheadDays: number;
  closedDates: string[];
  capacity: number;
  staff: StaffMember[];
};

export const rulesOf = (s: Pick<Settings, "hours" | "staff">): Rules => ({ ...s.hours, staff: s.staff ?? [] });

export const rules: Rules = rulesOf(config);

/** Open days customers can pick from, today onwards. */
export function bookableDates(r: Rules = rules, now = Date.now()): string[] {
  const today = dateIn(now, r.timezone);
  const out: string[] = [];
  for (let i = 0; i < r.bookAheadDays; i++) {
    const d = addDays(today, i);
    if (r.closedDates.includes(d)) continue;
    if (!r.week[weekdayOf(d)]) continue;
    if (r.staff.length && !r.staff.some((s) => hoursOn(s, d, r))) continue;
    out.push(d);
  }
  return out;
}

/** Who can do a service at all. */
export function staffFor(serviceId: string, r: Rules = rules): StaffMember[] {
  return r.staff.filter((s) => !s.services || s.services.includes(serviceId));
}

/** A person's working hours on a date, kept inside the business hours, or null if they're off. */
export function hoursOn(s: StaffMember, date: string, r: Rules = rules): { open: number; close: number } | null {
  if (s.off?.includes(date) || r.closedDates.includes(date)) return null;
  const wd = weekdayOf(date);
  const biz = r.week[wd];
  if (!biz) return null;
  const own = s.week ? s.week[wd] : biz;
  if (!own) return null;
  const open = Math.max(minutes(own.open), minutes(biz.open));
  const close = Math.min(minutes(own.close), minutes(biz.close));
  return close > open ? { open, close } : null;
}

const overlaps = (b: Taken, start: number, end: number) =>
  Boolean(b.start_at && b.end_at && Date.parse(b.start_at) < end && Date.parse(b.end_at) > start);

/**
 * Free start times on a date for a service.
 * With staff diaries, a time is free when someone who does the service is working for the whole
 * appointment and has nothing else booked. Older bookings with no person on them still use up one
 * free person each, so nothing gets double booked while a business switches over.
 * Pass `staffId` to see one person's free times only.
 */
export function freeSlots(
  date: string,
  service: Pick<Service, "id" | "duration">,
  taken: Taken[],
  opts: { now?: number; staffId?: string | null; rules?: Rules } = {},
): Slot[] {
  const r = opts.rules ?? rules;
  const now = opts.now ?? Date.now();
  const day = r.week[weekdayOf(date)];
  if (!day || r.closedDates.includes(date)) return [];
  const earliest = now + r.minNotice * 60000;
  const out: Slot[] = [];

  if (!r.staff.length) {
    for (let m = minutes(day.open); m + service.duration <= minutes(day.close); m += r.slotStep) {
      const start = zonedToUtc(date, hhmm(m), r.timezone);
      const end = start + service.duration * 60000;
      if (start < earliest) continue;
      if (taken.filter((b) => overlaps(b, start, end)).length >= r.capacity) continue;
      out.push({ time: hhmm(m), iso: new Date(start).toISOString(), staff: [] });
    }
    return out;
  }

  const team = staffFor(service.id, r)
    .filter((s) => !opts.staffId || s.id === opts.staffId)
    .map((s) => ({ s, h: hoursOn(s, date, r) }))
    .filter((x): x is { s: StaffMember; h: { open: number; close: number } } => x.h !== null);
  if (!team.length) return [];

  const known = new Set(r.staff.map((s) => s.id));
  for (let m = minutes(day.open); m + service.duration <= minutes(day.close); m += r.slotStep) {
    const start = zonedToUtc(date, hhmm(m), r.timezone);
    const end = start + service.duration * 60000;
    if (start < earliest) continue;
    const clashing = taken.filter((b) => overlaps(b, start, end));
    const busy = new Set(clashing.map((b) => b.staff_id).filter((id): id is string => Boolean(id && known.has(id))));
    const unassigned = clashing.filter((b) => !b.staff_id || !known.has(b.staff_id)).length;
    const free = team.filter(({ s, h }) => m >= h.open && m + service.duration <= h.close && !busy.has(s.id)).map(({ s }) => s.id);
    // Unassigned bookings each take one person; with a named person asked for, be cautious and count them against the whole team.
    const teamFree = staffFor(service.id, r).filter((s) => {
      const h = hoursOn(s, date, r);
      return h && m >= h.open && m + service.duration <= h.close && !busy.has(s.id);
    }).length;
    if (!free.length || teamFree - unassigned <= 0) continue;
    out.push({ time: hhmm(m), iso: new Date(start).toISOString(), staff: free });
  }
  return out;
}

/** For "whoever is free": the free person with the fewest bookings that day, so work is shared out. */
export function pickStaff(free: string[], dayBookings: Taken[]): string | null {
  if (!free.length) return null;
  const load = (id: string) => dayBookings.filter((b) => b.staff_id === id).length;
  return [...free].sort((a, b) => load(a) - load(b))[0];
}

/** UTC window covering a whole local date, for one database query. */
export function dayWindow(date: string, tz = rules.timezone) {
  return {
    from: new Date(zonedToUtc(date, "00:00", tz)).toISOString(),
    to: new Date(zonedToUtc(addDays(date, 1), "00:00", tz)).toISOString(),
  };
}

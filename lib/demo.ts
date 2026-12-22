import "server-only";
import type { Biz } from "./business";
import { SlotTaken, bookingsBetween, createBooking, isDemo } from "./store";
import { addDays, dateIn } from "./time";
import { dayWindow, freeSlots, rulesOf } from "./slots";

/**
 * Keeps a demo business's dashboard looking lived in: two or three sample bookings on each open day of
 * the coming week. Sample people use example.com addresses, so no email ever goes to them, and they're
 * marked as already reminded. Only ever runs for businesses whose settings say demo.
 */

const PEOPLE = [
  ["Sophie Walsh", "sophie@example.com", "07700 900101"],
  ["Hannah Byrne", "hannah@example.com", "07700 900102"],
  ["Megan Doyle", "megan@example.com", "07700 900103"],
  ["Ellie Grant", "ellie@example.com", "07700 900104"],
  ["Chloe Martin", "chloe@example.com", "07700 900105"],
  ["Grace Kelly", "grace@example.com", "07700 900106"],
];

export async function topUpDemo(biz: Biz, now = Date.now()): Promise<number> {
  if (!biz.settings.demo || !biz.id || isDemo) return 0;
  const s = biz.settings;
  const rules = rulesOf(s);
  const today = dateIn(now, s.hours.timezone);
  let added = 0;
  for (let d = 0; d < 7; d++) {
    const date = addDays(today, d);
    const { from, to } = dayWindow(date, s.hours.timezone);
    const taken = await bookingsBetween(biz, from, to);
    const want = 2 + (d % 2);
    let have = taken.length;
    for (let i = 0; have < want && i < s.services.length * 2; i++) {
      const svc = s.services[(d + i) % s.services.length];
      const slots = freeSlots(date, svc, taken, { now, rules });
      if (!slots.length) continue;
      const slot = slots[Math.floor((slots.length * (i + 1)) / (want + 2))] ?? slots[0];
      const staffId = slot.staff[0] ?? null;
      const member = s.staff.find((m) => m.id === staffId) ?? null;
      const [name, email, phone] = PEOPLE[(d * 3 + i) % PEOPLE.length];
      const start = Date.parse(slot.iso);
      try {
        const b = await createBooking(biz, {
          kind: "booking",
          status: "confirmed",
          service_id: svc.id,
          service_name: svc.name,
          staff_id: member?.id ?? null,
          staff_name: member?.name ?? null,
          start_at: slot.iso,
          end_at: new Date(start + svc.duration * 60000).toISOString(),
          preferred_date: null,
          preferred_window: null,
          name,
          email,
          phone,
          notes: i === 0 && d === 1 ? "First visit, found you on Google." : null,
          job_type: null,
          postcode: null,
          deposit_amount: s.payments.deposit || null,
          deposit_status: s.payments.deposit ? "paid" : "none",
        });
        taken.push(b);
        have++;
        added++;
      } catch (e) {
        if (!(e instanceof SlotTaken)) throw e;
      }
    }
  }
  return added;
}

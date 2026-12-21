import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { bookableDates, freeSlots, pickStaff, type Rules, type Taken } from "@/lib/slots";
import { verifyWebhook } from "@/lib/stripe";
import { zonedToUtc } from "@/lib/time";

const open = { open: "09:00", close: "17:00" };
const base: Rules = {
  timezone: "Europe/London",
  week: { 0: null, 1: open, 2: open, 3: open, 4: open, 5: open, 6: null },
  slotStep: 60,
  minNotice: 0,
  bookAheadDays: 14,
  closedDates: [],
  capacity: 1,
  staff: [],
};
const team: Rules = {
  ...base,
  staff: [
    { id: "jess", name: "Jess" },
    { id: "amir", name: "Amir", services: ["cut"], week: { 1: { open: "12:00", close: "20:00" } } },
  ],
};
// Monday 11 January 2027, long after "now" below.
const day = "2027-01-11";
const now = Date.parse("2027-01-01T00:00:00Z");
const cut = { id: "cut", duration: 60 };
const colour = { id: "colour", duration: 120 };
const at = (t: string, mins: number, staff_id: string | null = null): Taken => {
  const s = zonedToUtc(day, t, "Europe/London");
  return { start_at: new Date(s).toISOString(), end_at: new Date(s + mins * 60000).toISOString(), staff_id };
};
const times = (slots: { time: string }[]) => slots.map((s) => s.time);

describe("no staff diaries (capacity)", () => {
  it("behaves as before: one chair, a booking blocks its hour", () => {
    const slots = freeSlots(day, cut, [at("10:00", 60)], { now, rules: base });
    expect(times(slots)).toEqual(["09:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00"]);
    expect(slots[0].staff).toEqual([]);
  });
});

describe("staff diaries", () => {
  it("only offers people who do the service", () => {
    const slots = freeSlots(day, colour, [], { now, rules: team });
    expect(slots.every((s) => s.staff.join() === "jess")).toBe(true);
  });

  it("keeps a person's own hours inside the business hours", () => {
    const amir = freeSlots(day, cut, [], { now, rules: team, staffId: "amir" });
    expect(times(amir)[0]).toBe("12:00");
    expect(times(amir).at(-1)).toBe("16:00"); // business shuts at 17:00 even though Amir's week says 20:00
  });

  it("a time stays free while one person is still free", () => {
    const slots = freeSlots(day, cut, [at("13:00", 60, "jess")], { now, rules: team });
    expect(slots.find((s) => s.time === "13:00")?.staff).toEqual(["amir"]);
    expect(freeSlots(day, cut, [at("13:00", 60, "jess")], { now, rules: team, staffId: "jess" }).some((s) => s.time === "13:00")).toBe(false);
  });

  it("a time goes when everyone who does the service is busy", () => {
    const slots = freeSlots(day, cut, [at("13:00", 60, "jess"), at("13:00", 60, "amir")], { now, rules: team });
    expect(times(slots)).not.toContain("13:00");
  });

  it("an older booking with no person still uses up one free person", () => {
    const slots = freeSlots(day, cut, [at("13:00", 60, "jess"), at("13:00", 60)], { now, rules: team });
    expect(times(slots)).not.toContain("13:00");
  });

  it("a day off removes the person, and a day nobody works is not bookable", () => {
    const off: Rules = { ...team, staff: team.staff.map((s) => ({ ...s, off: [day] })) };
    expect(freeSlots(day, cut, [], { now, rules: off })).toEqual([]);
    expect(bookableDates(off, Date.parse("2027-01-10T12:00:00Z"))).not.toContain(day);
  });

  it("whoever is free goes to the least busy person", () => {
    expect(pickStaff(["jess", "amir"], [at("09:00", 60, "jess"), at("10:00", 60, "jess"), at("12:00", 60, "amir")])).toBe("amir");
    expect(pickStaff([], [])).toBeNull();
  });

  it("works across the clock change", () => {
    const bst: Rules = { ...team, week: { ...team.week, 0: open } };
    // Sunday 28 March 2027 is the day the clocks go forward.
    const slots = freeSlots("2027-03-28", colour, [], { now, rules: bst });
    expect(slots[0].iso).toBe("2027-03-28T08:00:00.000Z");
  });
});

describe("Stripe webhook signature", () => {
  const secret = "whsec_test";
  const body = JSON.stringify({ type: "checkout.session.completed" });
  const t = 1_800_000_000;
  const sig = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");

  it("accepts a genuine signature", () => {
    expect(verifyWebhook(body, `t=${t},v1=${sig}`, secret, t * 1000)).toBe(true);
  });
  it("refuses a changed body, a wrong secret, a replay or no header", () => {
    expect(verifyWebhook(body + " ", `t=${t},v1=${sig}`, secret, t * 1000)).toBe(false);
    expect(verifyWebhook(body, `t=${t},v1=${sig}`, "whsec_other", t * 1000)).toBe(false);
    expect(verifyWebhook(body, `t=${t},v1=${sig}`, secret, (t + 600) * 1000)).toBe(false);
    expect(verifyWebhook(body, null, secret, t * 1000)).toBe(false);
  });
});

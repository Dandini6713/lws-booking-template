import type { DayHours, Service, Settings, StaffMember } from "@/business.config";

/**
 * Checks a business's stored settings before the app trusts them. In the LWS service settings are JSON
 * in the database, so a typo there must show up as a clear error, never as a broken booking page.
 * Optional sections fall back to plain defaults; nothing is borrowed from the template's sample salon.
 */

const HEX = /^#[0-9a-f]{6}$/i;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

const defaults = {
  copy: {
    heroLine: "Book your next appointment in under a minute.",
    confirmLine: "A confirmation is on its way to your inbox.",
    quoteHeroLine: "Tell us about the job and we'll come back with a price.",
    quoteConfirmLine: "Thanks, we've got your details and will be in touch shortly.",
    cancellationPolicy: "Please give 24 hours notice to change or cancel.",
  },
  brand: {
    displayFont: "Bricolage Grotesque",
    bodyFont: "Instrument Sans",
    colours: { ink: "#1d1a2b", paper: "#f4f3f8", surface: "#ffffff", accent: "#1d1a2b", accentInk: "#ffffff", muted: "#6d6880", line: "#dedbe8" },
    radius: "14px",
    heroImage: "",
  },
  hours: { timezone: "Europe/London", slotStep: 15, bookAheadDays: 42, minNotice: 120, closedDates: [] as string[], capacity: 1 },
  payments: { currency: "gbp", deposit: 0 },
  reminders: { hoursBefore: 24, reviewLink: "" },
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

export function checkSettings(raw: unknown): { ok: true; settings: Settings } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const need = (cond: unknown, msg: string) => {
    if (!cond) errors.push(msg);
  };
  if (!isObj(raw)) return { ok: false, errors: ["settings must be an object"] };

  const business = isObj(raw.business) ? raw.business : {};
  for (const k of ["name", "phone", "email", "address", "notifyEmail"]) need(typeof business[k] === "string" && business[k], `business.${k} is missing`);

  const mode = raw.mode ?? "booking";
  need(mode === "booking" || mode === "quote", "mode must be booking or quote");
  const tier = raw.tier ?? "addon";
  need(["basic", "standard", "premium", "addon"].includes(tier as string), "tier is not one of basic, standard, premium, addon");

  const services = Array.isArray(raw.services) ? (raw.services as Service[]) : [];
  if (mode === "booking") need(services.length, "services: add at least one");
  services.forEach((s, i) => {
    need(isObj(s) && ID.test(String(s.id)), `services[${i}].id must be short lowercase letters, numbers or dashes`);
    need(typeof s.name === "string" && s.name, `services[${i}].name is missing`);
    need(Number.isInteger(s.duration) && s.duration >= 5 && s.duration <= 600, `services[${i}].duration must be minutes between 5 and 600`);
    need(s.price === null || (typeof s.price === "number" && s.price >= 0), `services[${i}].price must be pounds or null`);
  });
  need(new Set(services.map((s) => s.id)).size === services.length, "services: two share an id");

  const hoursIn = isObj(raw.hours) ? raw.hours : {};
  const week = (isObj(hoursIn.week) ? hoursIn.week : {}) as Record<string, DayHours>;
  const checkWeek = (w: Record<string, DayHours>, where: string) => {
    for (const [d, h] of Object.entries(w)) {
      need(/^[0-6]$/.test(d), `${where}: day ${d} must be 0 (Sunday) to 6`);
      if (h === null) continue;
      need(isObj(h) && TIME.test(String(h.open)) && TIME.test(String(h.close)) && h.open < h.close, `${where}.${d} needs open and close like "09:00" and "17:30"`);
    }
  };
  checkWeek(week, "hours.week");
  if (mode === "booking") need(Object.values(week).some(Boolean), "hours.week: open at least one day");
  const hours = { ...defaults.hours, ...hoursIn, week: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, week[d] ?? null])) } as Settings["hours"];
  need((hours.closedDates ?? []).every((d) => DATE.test(d)), "hours.closedDates must be YYYY-MM-DD");
  need([5, 10, 15, 20, 30, 60].includes(hours.slotStep), "hours.slotStep must be 5, 10, 15, 20, 30 or 60");

  const staff = Array.isArray(raw.staff) ? (raw.staff as StaffMember[]) : [];
  staff.forEach((m, i) => {
    need(isObj(m) && ID.test(String(m.id)), `staff[${i}].id must be short lowercase letters, numbers or dashes`);
    need(typeof m.name === "string" && m.name, `staff[${i}].name is missing`);
    if (m.services) need(m.services.every((id) => services.some((s) => s.id === id)), `staff[${i}].services names a service that doesn't exist`);
    if (m.week) checkWeek(m.week as Record<string, DayHours>, `staff[${i}].week`);
    if (m.off) need(m.off.every((d) => DATE.test(d)), `staff[${i}].off must be YYYY-MM-DD`);
  });
  need(new Set(staff.map((m) => m.id)).size === staff.length, "staff: two share an id");

  const brandIn = isObj(raw.brand) ? raw.brand : {};
  const colours = { ...defaults.brand.colours, ...(isObj(brandIn.colours) ? brandIn.colours : {}) } as Record<string, string>;
  for (const [k, v] of Object.entries(colours)) need(HEX.test(v), `brand.colours.${k} must be a colour like #1d1a2b`);
  const brand = { ...defaults.brand, ...brandIn, colours } as Settings["brand"];
  need(/^\d{1,2}px$/.test(brand.radius), "brand.radius must be like 14px");

  const payments = { ...defaults.payments, ...(isObj(raw.payments) ? raw.payments : {}) } as Settings["payments"];
  need(typeof payments.deposit === "number" && payments.deposit >= 0 && payments.deposit <= 500, "payments.deposit must be pounds between 0 and 500");

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    settings: {
      business: { shortName: business.name, website: "", notifyPhone: "", strapline: "", ...business } as Settings["business"],
      mode: mode as Settings["mode"],
      tier: tier as Settings["tier"],
      features: isObj(raw.features) ? (raw.features as Settings["features"]) : undefined,
      brand,
      copy: { ...defaults.copy, ...(isObj(raw.copy) ? raw.copy : {}) } as Settings["copy"],
      services,
      quoteJobTypes: Array.isArray(raw.quoteJobTypes) ? (raw.quoteJobTypes as string[]) : ["Repair", "Installation", "Something else"],
      hours,
      staff,
      pickStaff: raw.pickStaff !== false,
      demo: raw.demo === true,
      payments,
      reminders: { ...defaults.reminders, ...(isObj(raw.reminders) ? raw.reminders : {}) } as Settings["reminders"],
    },
  };
}

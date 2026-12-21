import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { checkSettings } from "@/lib/settings";
import { slugFromHost } from "@/lib/business";
import { hashPassword, checkPassword } from "@/lib/auth";
import { fontCss } from "@/lib/fonts";
import { featuresFor } from "@/business.config";
import type { Biz } from "@/lib/business";

const example = JSON.parse(fs.readFileSync("examples/business.example.json", "utf8"));

describe("business settings", () => {
  it("accepts the example and fills plain defaults, never the sample salon's", () => {
    const r = checkSettings(example);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.settings.hours.slotStep).toBe(15);
    expect(r.settings.hours.week[1]).toBeNull();
    expect(r.settings.staff.map((s) => s.name)).toEqual(["Sam", "Ali"]);
    expect(r.settings.copy.cancellationPolicy).toMatch(/24 hours/);
    expect(featuresFor(r.settings)).toEqual({ dashboard: true, sms: false, payments: true, reminders: true, liveSlots: true });
  });

  it("explains every problem in plain words", () => {
    const bad = {
      ...example,
      business: { ...example.business, email: "" },
      services: [{ id: "Bad Id", name: "", duration: 2, price: -1 }],
      staff: [{ id: "x", name: "X", services: ["nope"] }],
      brand: { colours: { accent: "red" } },
      hours: { week: { 2: { open: "17:00", close: "09:00" } } },
    };
    const r = checkSettings(bad);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toEqual(
      expect.arrayContaining([
        "business.email is missing",
        "services[0].id must be short lowercase letters, numbers or dashes",
        "services[0].duration must be minutes between 5 and 600",
        "staff[0].services names a service that doesn't exist",
        "brand.colours.accent must be a colour like #1d1a2b",
        'hours.week.2 needs open and close like "09:00" and "17:30"',
      ]),
    );
  });

  it("refuses anything that could break out of the page's style block", () => {
    const r = checkSettings({ ...example, brand: { ...example.brand, radius: "1px}</style><script>" } });
    expect(r.ok).toBe(false);
  });
});

describe("finding the business from the web address", () => {
  it("reads the slug under the shared domain only", () => {
    expect(slugFromHost("pure-eden.book.localwebstudio.co.uk", "book.localwebstudio.co.uk")).toBe("pure-eden");
    expect(slugFromHost("Pure-Eden.Book.LocalWebStudio.co.uk:443", "book.localwebstudio.co.uk")).toBe("pure-eden");
    expect(slugFromHost("book.localwebstudio.co.uk", "book.localwebstudio.co.uk")).toBeNull();
    expect(slugFromHost("a.b.book.localwebstudio.co.uk", "book.localwebstudio.co.uk")).toBeNull();
    expect(slugFromHost("evilbook.localwebstudio.co.uk", "book.localwebstudio.co.uk")).toBeNull();
    expect(slugFromHost("book.puree.co.uk", "")).toBeNull();
  });
});

describe("owner passwords", () => {
  const biz = (adminHash: string | null): Biz => ({ id: "b1", slug: "b", settings: {} as Biz["settings"], features: {} as Biz["features"], adminHash, stripeAccount: null });
  it("checks against the stored scrypt hash only", () => {
    const h = hashPassword("correct horse");
    expect(h).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    expect(checkPassword(biz(h), "correct horse")).toBe(true);
    expect(checkPassword(biz(h), "wrong")).toBe(false);
    expect(checkPassword(biz(null), "")).toBe(false);
  });
});

describe("self-hosted fonts", () => {
  it("serves known fonts from the app and falls back to system fonts", () => {
    const f = fontCss("Fraunces", "Comic Sans");
    expect(f.faces).toContain("/fonts/fraunces-400-700.woff2");
    expect(f.faces).not.toMatch(/googleapis|gstatic/);
    expect(f.body.startsWith("system-ui")).toBe(true);
    expect(f.preload).toEqual(["/fonts/fraunces-400-700.woff2"]);
  });
});

import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { readFileSync } from "node:fs";
import config, { featuresFor, type Features, type Settings } from "@/business.config";
import { db, isDemo } from "./db";
import { checkSettings } from "./settings";

/**
 * Which business a request is for.
 *
 * Single mode (the default, used by every Fiverr copy): one business, read from business.config.ts.
 * Service mode (BOOKING_SERVICE=on, the LWS £39 add-on): one app serves every client. Each request is
 * matched to a business by its web address: a client's own address such as book.theirsalon.co.uk, or
 * <slug>.<BOOKING_ROOT_DOMAIN> such as pure-eden.book.localwebstudio.co.uk.
 */

export type Biz = {
  /** Null in single mode. */
  id: string | null;
  slug: string;
  settings: Settings;
  features: Features;
  /** scrypt hash of the owner's dashboard password (service mode). */
  adminHash: string | null;
  /** The client's own Stripe account (acct_...), connected to LWS through Stripe Connect. */
  stripeAccount: string | null;
};

export const serviceMode = process.env.BOOKING_SERVICE === "on" && !isDemo;

/**
 * BOOKING_PREVIEW_FILE (single mode only) points at a client's settings JSON, so their page can be seen
 * on sample data before they're added to the service: BOOKING_PREVIEW_FILE=examples/demo-salon.json npm run dev
 */
function previewSettings(): Settings {
  const file = process.env.BOOKING_PREVIEW_FILE;
  if (!file) return config;
  const checked = checkSettings(JSON.parse(readFileSync(file, "utf8")));
  if (!checked.ok) throw new Error(`BOOKING_PREVIEW_FILE needs fixing: ${checked.errors.join("; ")}`);
  return checked.settings;
}

const singleSettings = previewSettings();

export const single: Biz = {
  id: null,
  slug: "single",
  settings: singleSettings,
  features: featuresFor(singleSettings),
  adminHash: null,
  stripeAccount: null,
};

type Row = { id: string; slug: string; settings: unknown; admin_password_hash: string | null; stripe_account: string | null; active: boolean };

function toBiz(r: Row): Biz | null {
  const checked = checkSettings(r.settings);
  if (!checked.ok) {
    console.error(`[business ${r.slug}] settings problem: ${checked.errors.join("; ")}`);
    return null;
  }
  return {
    id: r.id,
    slug: r.slug,
    settings: checked.settings,
    features: featuresFor(checked.settings),
    adminHash: r.admin_password_hash,
    stripeAccount: r.stripe_account,
  };
}

// A minute's memory per address, so each page view isn't a database round trip.
const memo = new Map<string, { at: number; biz: Biz | null }>();
const TTL = 60_000;

/** The slug a host points at under the shared root domain, e.g. "pure-eden" for pure-eden.book.localwebstudio.co.uk. */
export function slugFromHost(host: string, root = process.env.BOOKING_ROOT_DOMAIN ?? ""): string | null {
  const h = host.toLowerCase().replace(/:\d+$/, "");
  const r = root.toLowerCase();
  if (!r || !h.endsWith("." + r)) return null;
  const label = h.slice(0, -(r.length + 1));
  return /^[a-z0-9-]{2,40}$/.test(label) ? label : null;
}

export async function businessForHost(host: string): Promise<Biz | null> {
  const h = host.toLowerCase().replace(/:\d+$/, "");
  const hit = memo.get(h);
  if (hit && Date.now() - hit.at < TTL) return hit.biz;

  const cols = "id,slug,settings,admin_password_hash,stripe_account,active";
  // 1. A client's own address. 2. A slug under the shared root domain. 3. The preview fallback.
  let { data, error } = await db().from("businesses").select(cols).eq("active", true).contains("hostnames", [h]).limit(1).maybeSingle();
  if (error) throw error;
  const slug = data ? null : slugFromHost(h) ?? (process.env.BOOKING_FALLBACK_SLUG || null);
  if (slug) {
    ({ data, error } = await db().from("businesses").select(cols).eq("active", true).eq("slug", slug).maybeSingle());
    if (error) throw error;
  }
  const biz = data ? toBiz(data as Row) : null;
  memo.set(h, { at: Date.now(), biz });
  return biz;
}

export async function businessById(id: string | null): Promise<Biz | null> {
  if (!serviceMode || id === null) return single;
  const { data, error } = await db().from("businesses").select("id,slug,settings,admin_password_hash,stripe_account,active").eq("id", id).maybeSingle();
  if (error) throw error;
  return data ? toBiz(data as Row) : null;
}

/** Every live business, for the reminder job. */
export async function allBusinesses(): Promise<Biz[]> {
  if (!serviceMode) return [single];
  const { data, error } = await db().from("businesses").select("id,slug,settings,admin_password_hash,stripe_account,active").eq("active", true);
  if (error) throw error;
  return ((data ?? []) as Row[]).map(toBiz).filter((b): b is Biz => b !== null);
}

/** The business for the current request. Null means nobody has this address. */
export const currentBusiness = cache(async (): Promise<Biz | null> => {
  if (!serviceMode) return single;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  return businessForHost(host);
});

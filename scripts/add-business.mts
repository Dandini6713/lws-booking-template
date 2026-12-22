/**
 * Writes the SQL that adds (or updates) one client on the LWS booking service.
 * Nothing is sent anywhere: paste the output into Supabase > SQL Editor and press Run.
 *
 *   node scripts/add-business.mts <slug> <settings.json> [--host book.theirsalon.co.uk] [--password "..."] [--stripe acct_...]
 *
 * The settings file is checked first; any problem is listed and no SQL is written.
 * The password is stored only as a scrypt hash. Leave it out to keep the current one.
 */
import { randomBytes, scryptSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { checkSettings } from "../lib/settings.ts";

const [slug, file, ...rest] = process.argv.slice(2);
const flag = (name: string) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};
if (!slug || !file || !/^[a-z0-9-]{2,40}$/.test(slug)) {
  console.error("Usage: node scripts/add-business.mts <slug> <settings.json> [--host book.example.co.uk] [--password ...] [--stripe acct_...]");
  process.exit(1);
}

const checked = checkSettings(JSON.parse(readFileSync(file, "utf8")));
if (!checked.ok) {
  console.error("Settings need fixing first:\n- " + checked.errors.join("\n- "));
  process.exit(1);
}

const host = flag("host")
  ?.toLowerCase()
  .replace(/^https?:\/\//, "")
  .split("/")[0];
const stripe = flag("stripe");
if (stripe && !/^acct_[A-Za-z0-9]+$/.test(stripe)) {
  console.error("--stripe must look like acct_...");
  process.exit(1);
}
const password = flag("password");
if (password !== undefined && password.length < 10) {
  console.error("Use a password of at least 10 characters.");
  process.exit(1);
}
const salt = randomBytes(16).toString("hex");
const hash = password ? `scrypt$${salt}$${scryptSync(password, salt, 32).toString("hex")}` : null;

// Dollar quoting keeps any apostrophes in the settings safe without escaping.
const json = JSON.stringify(checked.settings, null, 2);
const tag = "$lws" + randomBytes(4).toString("hex") + "$";
const lit = (v: string | null) => (v === null ? "null" : `'${v.replace(/'/g, "''")}'`);

console.log(`-- ${checked.settings.business.name} on the LWS booking service
insert into public.businesses (slug, hostnames, settings, admin_password_hash, stripe_account)
values (
  ${lit(slug)},
  ${host ? `array[${lit(host)}]` : "'{}'"},
  ${tag}${json}${tag}::jsonb,
  ${lit(hash)},
  ${lit(stripe ?? null)}
)
on conflict (slug) do update set
  settings = excluded.settings,
  hostnames = case when cardinality(excluded.hostnames) > 0 then excluded.hostnames else public.businesses.hostnames end,
  admin_password_hash = coalesce(excluded.admin_password_hash, public.businesses.admin_password_hash),
  stripe_account = coalesce(excluded.stripe_account, public.businesses.stripe_account);`);

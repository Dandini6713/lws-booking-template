import "server-only";
import type { Biz } from "./business";
import type { Booking } from "./types";
import { dateIn, prettyDate, prettyTime, timeIn } from "./time";

/**
 * Email through Resend and SMS through Twilio, both over plain HTTPS so there are no SDKs to update.
 * Anything missing a key is logged instead of sent, which is what you want in demo mode.
 */

/** "Cut and finish with Jess", or just the service when there are no diaries. */
export function withWho(what: string, b: Booking) {
  return b.staff_name ? `${what} with ${b.staff_name}` : what;
}

export function when(biz: Biz, b: Booking) {
  const tz = biz.settings.hours.timezone;
  if (b.start_at) {
    const ms = Date.parse(b.start_at);
    return `${prettyDate(dateIn(ms, tz))} at ${prettyTime(timeIn(ms, tz))}`;
  }
  if (b.preferred_date) return `${prettyDate(b.preferred_date)}, ${b.preferred_window ?? "any time"}`;
  return "To be arranged";
}

/**
 * In single mode EMAIL_FROM is the client's own address. In the LWS service every client sends from
 * LWS's verified domain under their own name ("Pure Eden <bookings@book.localwebstudio.co.uk>"), and
 * replies go straight to the client.
 */
function fromFor(biz: Biz) {
  if (biz.id && process.env.BOOKING_EMAIL_DOMAIN) return `${biz.settings.business.name.replace(/[<>"]/g, "")} <bookings@${process.env.BOOKING_EMAIL_DOMAIN}>`;
  return process.env.EMAIL_FROM;
}

export async function sendEmail(biz: Biz, to: string, subject: string, text: string) {
  // Sample people use the reserved example domains; never try to mail them.
  if (/@example\.(com|co\.uk|org)$/i.test(to)) return;
  const key = process.env.RESEND_API_KEY;
  const from = fromFor(biz);
  if (!key || !from) {
    console.log(`[email skipped] to=${to} subject="${subject}"`);
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to, subject, text, reply_to: biz.settings.business.email }),
  });
  if (!res.ok) console.error("[email failed]", res.status, await res.text());
}

export async function sendSms(biz: Biz, to: string, body: string) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM;
  if (!biz.features.sms || !sid || !token || !from || !to) {
    console.log(`[sms skipped] to=${to}`);
    return;
  }
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    headers: {
      Authorization: "Basic " + Buffer.from(`${sid}:${token}`).toString("base64"),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ To: toE164(to), From: from, Body: body }),
  });
  if (!res.ok) console.error("[sms failed]", res.status, await res.text());
}

/** UK numbers typed as 07... become +447... */
function toE164(n: string) {
  const d = n.replace(/[^\d+]/g, "");
  if (d.startsWith("+")) return d;
  if (d.startsWith("0")) return "+44" + d.slice(1);
  return d;
}

const nameOf = (biz: Biz) => biz.settings.business.name;
const footerOf = (biz: Biz) => `\n\n${biz.settings.business.name}\n${biz.settings.business.address}\n${biz.settings.business.phone}`;

export async function notifyNew(biz: Biz, b: Booking) {
  const name = nameOf(biz);
  const footer = footerOf(biz);
  const config = biz.settings;
  const isQuote = b.kind === "quote";
  const isRequest = b.kind === "request";
  const what = isQuote ? b.job_type ?? "Quote request" : withWho(b.service_name ?? "Appointment", b);

  // To the customer
  const customerSubject = isQuote
    ? `We've got your enquiry, ${name}`
    : isRequest
      ? `Your booking request with ${name}`
      : `You're booked in: ${what}`;
  const customerBody = isQuote
    ? `Hi ${first(b.name)},\n\nThanks for getting in touch about: ${what}. We'll look at the details and come back to you with a price shortly.${footer}`
    : isRequest
      ? `Hi ${first(b.name)},\n\nThanks for your request for ${what} on ${when(biz, b)}. We'll confirm an exact time with you shortly.${footer}`
      : `Hi ${first(b.name)},\n\nYou're booked in for ${what} on ${when(biz, b)}.\n\n${config.copy.cancellationPolicy}${footer}`;
  await sendEmail(biz, b.email, customerSubject, customerBody);

  // To the business
  const lines = [
    `${isQuote ? "New quote request" : isRequest ? "New booking request" : "New booking"}: ${what}`,
    `When: ${when(biz, b)}`,
    `Name: ${b.name}`,
    `Phone: ${b.phone}`,
    `Email: ${b.email}`,
    b.postcode ? `Postcode: ${b.postcode}` : "",
    b.notes ? `Notes: ${b.notes}` : "",
  ].filter(Boolean);
  await sendEmail(biz, config.business.notifyEmail, lines[0], lines.join("\n"));
  await sendSms(biz, config.business.notifyPhone, lines.slice(0, 4).join("\n"));
  if (!isQuote) await sendSms(biz, b.phone, `${name}: ${isRequest ? "request received for" : "you're booked in for"} ${what}, ${when(biz, b)}.`);
}

export async function notifyReminder(biz: Biz, b: Booking) {
  const name = nameOf(biz);
  const footer = footerOf(biz);
  const config = biz.settings;
  const what = withWho(b.service_name ?? "your appointment", b);
  await sendEmail(biz, b.email, `See you soon: ${what}`, `Hi ${first(b.name)},\n\nJust a reminder that you're booked in for ${what} on ${when(biz, b)}.\n\n${config.copy.cancellationPolicy}${footer}`);
  await sendSms(biz, b.phone, `${name}: reminder, ${what} ${when(biz, b)}. ${config.copy.cancellationPolicy}`);
}

/** A deposit landed after its hold ran out and someone else had taken the time. Only the owner hears about it. */
export async function notifyPaidClash(biz: Biz, b: Booking) {
  const name = nameOf(biz);
  const footer = footerOf(biz);
  const config = biz.settings;
  const lines = [
    `Deposit paid but the time had gone: ${b.service_name ?? "appointment"}`,
    `${b.name} paid £${b.deposit_amount ?? 0} at the very end of the 30 minute hold, after the time (${when(biz, b)}) was booked by someone else.`,
    `Please call them to pick another time, or refund the deposit in Stripe.`,
    `Phone: ${b.phone}`,
    `Email: ${b.email}`,
  ];
  await sendEmail(biz, config.business.notifyEmail, lines[0], lines.join("\n"));
  await sendSms(biz, config.business.notifyPhone, lines.slice(0, 1).concat(lines.slice(3, 4)).join("\n"));
}

export async function notifyReview(biz: Biz, b: Booking) {
  const name = nameOf(biz);
  const footer = footerOf(biz);
  const config = biz.settings;
  if (!config.reminders.reviewLink) return;
  await sendEmail(biz, 
    b.email,
    `Thanks for visiting ${name}`,
    `Hi ${first(b.name)},\n\nThanks for coming in. If you have a minute, a quick review really helps a small business like ours:\n${config.reminders.reviewLink}${footer}`,
  );
}

function first(n: string) {
  return n.trim().split(/\s+/)[0];
}

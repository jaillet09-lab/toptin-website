import { siteConfig } from "@/site.config";
import type { Lead, LeadPhoto, SubmitResult } from "./types";
import { toAuE164 } from "./validate";

/**
 * Pluggable lead delivery. Every configured adapter runs; the lead counts as
 * delivered if at least one succeeds.
 *
 * - GHL_LEAD_WEBHOOK_URL  POST to the live GHL website-lead workflow (see ghlAdapter).
 * - RESEND_API_KEY      Email the lead (photos attached) to info@toptinroofing.com, or to
 *                       LEAD_TO_EMAIL if it is another @toptinroofing.com address (never a
 *                       Gmail address, owner 22 Nov 2026). LEAD_FROM_EMAIL sets the sender
 *                       (must be a domain verified in Resend).
 * - LEAD_WEBHOOK_URL    POST the lead as JSON, for example to the TopTin System.
 *                       Optional LEAD_WEBHOOK_SECRET is sent as a bearer token.
 *                       LEAD_WEBHOOK_INCLUDE_PHOTOS=true inlines photos as base64.
 * - Nothing configured  In development the lead is logged to the console. In
 *                       production it is logged as an error and the form shows
 *                       the phone number instead.
 */

type Adapter = { name: string; enabled: () => boolean; send: (lead: Lead, photos: LeadPhoto[]) => Promise<void> };

/**
 * How long one destination gets to answer. Without a limit, a GHL that accepts the request and then
 * never answers would hold the form on "Sending" until the server gives up, and the safety copy to the
 * System (below) would never be sent. With it, a silent GHL counts as a failure after 12 seconds and
 * the System emails the request to info@ instead.
 */
const SEND_TIMEOUT_MS = 12_000;

function rows(lead: Lead): [string, string][] {
  return [
    ["Name", lead.name],
    ["Phone", lead.phone],
    ["Email", lead.email],
    ["Property", lead.address],
    ["Service", lead.serviceLabel],
    ["Roof type", lead.roofType],
    ["Roof age", lead.roofAge],
    ...(lead.storeys ? [["Storeys", lead.storeys] as [string, string]] : []),
    ...(lead.extras ? [["Also include", lead.extras] as [string, string]] : []),
    ...(lead.timing ? [["Timing", lead.timing] as [string, string]] : []),
    ...(lead.homeowner ? [["Homeowner", lead.homeowner] as [string, string]] : []),
    ...(lead.insurance ? [["Insurance job", lead.insurance] as [string, string]] : []),
    ...(isReferral(lead) ? [["Referred by", referralLine(lead)] as [string, string]] : []),
  ];
}

/** Came through a referral link, or answered yes to "Did someone refer you to us?". */
export function isReferral(lead: Lead): boolean {
  return Boolean(lead.referralCode) || lead.referred === "Yes";
}

/**
 * Who referred them. The name they typed comes first; the link says whose it is.
 *   "Sarah Mills (referral link sarah-m4k2)"
 *   "Sarah Mills (referral link sarah-m4k2, the link belongs to Tom)"   typed name differs from the link
 *   "Sarah (referral link sarah-m4k2)"                                   older form, no typed name
 *   "Sarah Mills (typed on the form, no referral link)"
 */
export function referralLine(lead: Lead): string {
  const typed = lead.referrerName.trim();
  if (!lead.referralCode) return `${typed || "Name not given"} (typed on the form, no referral link)`;
  const owner = lead.referredBy;
  if (!typed) return owner ? `${owner} (referral link ${lead.referralCode})` : `referral link ${lead.referralCode} (name not found)`;
  const differs = owner && !typed.toLowerCase().startsWith(owner.toLowerCase());
  return `${typed} (referral link ${lead.referralCode}${differs ? `, the link belongs to ${owner}` : owner ? "" : ", link name not found"})`;
}

/**
 * "Quote answers: storeys=double; job_type=tile_tin; ..." in the System quote flow's own ids.
 * The System reads this line from the GHL contact and pre-selects the answers (TopTin-System
 * lib/quotePrefill.ts parseQuoteAnswers). Keep the format: key=value pairs split by "; ".
 */
export function quoteAnswersLine(lead: Lead): string {
  const pairs = Object.entries(lead.quoteAnswers);
  return pairs.length ? `Quote answers: ${pairs.map(([k, v]) => `${k}=${v}`).join("; ")}` : "";
}

/** "Google Ads" when the form was sent from a page reached through an ad click, else "". */
export function adSource(sourcePage: string): string {
  const [path, query = ""] = sourcePage.split("?");
  if (/(^|&)(gclid|gbraid|wbraid)=/.test(query)) return `Google Ads (${path})`;
  const utm = /(^|&)utm_source=([^&]+)/.exec(query);
  if (!utm) return "";
  let name = utm[2];
  try { name = decodeURIComponent(name.replace(/\+/g, " ")); } catch { /* keep it as sent */ }
  return `${name.slice(0, 40)} (${path})`;
}

/** "Check before calling: ..." when lib/lead/quality.ts raised anything, else "". */
function checkLine(lead: Lead): string {
  return lead.flags.length ? `Check before calling: ${lead.flags.join("; ")}.` : "";
}

/** Whether the address was picked from the suggestions or typed by hand. */
function addressLine(lead: Lead): string {
  if (lead.addressStatus === "picked") return "Address: picked from the address list";
  if (lead.addressStatus === "manual") return "Address: typed by hand (not found in the address list)";
  return "";
}

function leadToText(lead: Lead, photos: LeadPhoto[]): string {
  return [
    "Quote request from the website",
    ...(checkLine(lead) ? [checkLine(lead)] : []),
    "",
    ...rows(lead).map(([k, v]) => `${k}: ${v || "(not given)"}`),
    ...(addressLine(lead) ? [addressLine(lead)] : []),
    "",
    "Message:",
    lead.message || "(none)",
    "",
    `Photos: ${photos.length ? photos.map((p) => `${p.filename} (${Math.round(p.size / 1024)} KB)`).join(", ") : "none"}`,
    `Page: ${lead.sourcePage}`,
    ...(quoteAnswersLine(lead) ? [quoteAnswersLine(lead)] : []),
    `Submitted: ${lead.submittedAt}`,
    `Lead id: ${lead.id}`,
  ].join("\n");
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

function leadToHtml(lead: Lead, photos: LeadPhoto[]): string {
  const row = ([k, v]: [string, string]) =>
    `<tr><td style="padding:6px 12px 6px 0;color:#667085;vertical-align:top">${k}</td><td style="padding:6px 0;color:#101828"><strong>${escapeHtml(v || "(not given)")}</strong></td></tr>`;
  return `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#101828">
<h2 style="color:#0F162E;margin:0 0 12px">Quote request: ${escapeHtml(lead.serviceLabel)}</h2>
<table style="border-collapse:collapse">${rows(lead).map(row).join("")}</table>
<p style="margin:16px 0 4px;color:#667085">Message</p>
<p style="white-space:pre-wrap;margin:0">${escapeHtml(lead.message || "(none)")}</p>
<p style="margin:16px 0 0;color:#667085;font-size:13px">Photos: ${photos.length}. Page: ${escapeHtml(lead.sourcePage)}. Submitted ${escapeHtml(lead.submittedAt)}. Lead id ${lead.id}.</p>
</div>`;
}

const emailAdapter: Adapter = {
  name: "email",
  enabled: () => Boolean(process.env.RESEND_API_KEY),
  async send(lead, photos) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.RESEND_API_KEY}` },
      body: JSON.stringify({
        // Owner, 22 Nov 2026: every email is info@toptinroofing.com, never a Gmail address. The sender
        // needs toptinroofing.com verified in Resend (set up 26 Oct 2026).
        from: process.env.LEAD_FROM_EMAIL || `${siteConfig.name} website <notifications@toptinroofing.com>`,
        to: [/@toptinroofing\.com$/i.test(process.env.LEAD_TO_EMAIL ?? "") ? (process.env.LEAD_TO_EMAIL as string) : "info@toptinroofing.com"],
        ...(lead.email ? { reply_to: lead.email } : {}),
        subject: `Quote request: ${lead.serviceLabel} at ${lead.address} (${lead.name}, ${lead.phone})`,
        text: leadToText(lead, photos),
        html: leadToHtml(lead, photos),
        attachments: photos.map((p) => ({ filename: p.filename, content: p.data.toString("base64") })),
      }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Email API responded ${res.status} ${(await res.text().catch(() => "")).slice(0, 300)}`);
  },
};

const webhookAdapter: Adapter = {
  name: "webhook",
  enabled: () => Boolean(process.env.LEAD_WEBHOOK_URL),
  async send(lead, photos) {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (process.env.LEAD_WEBHOOK_SECRET) headers.Authorization = `Bearer ${process.env.LEAD_WEBHOOK_SECRET}`;
    const includePhotos = process.env.LEAD_WEBHOOK_INCLUDE_PHOTOS === "true";
    const res = await fetch(process.env.LEAD_WEBHOOK_URL as string, {
      method: "POST",
      headers,
      body: JSON.stringify({
        source: "website",
        site: siteConfig.url,
        lead,
        photos: photos.map((p) => ({
          filename: p.filename,
          contentType: p.contentType,
          size: p.size,
          ...(includePhotos ? { base64: p.data.toString("base64") } : {}),
        })),
      }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Webhook responded ${res.status}`);
  },
};

/**
 * The live GHL account's "New Website Lead - Contact Us Page" workflow (inbound webhook): it creates
 * the contact with source Website, alerts the call team and starts New Lead In, exactly as the old
 * WordPress site did. The payload copies the old site's shape ({ fields: { first_name, … } }) so the
 * published workflow's mapping works unchanged. Added 26 Oct 2026 after leads were found going
 * nowhere since the launch. GHL_LEAD_WEBHOOK_URL is that workflow's Inbound Webhook URL (kept out of
 * the repo); point it at the new account's workflow at cut-over.
 */
const ghlAdapter: Adapter = {
  name: "ghl",
  enabled: () => Boolean(process.env.GHL_LEAD_WEBHOOK_URL),
  async send(lead, photos) {
    const [first, ...rest] = lead.name.trim().split(/\s+/);
    const ad = adSource(lead.sourcePage);
    const details = [
      isReferral(lead) && `Referred by: ${referralLine(lead)}. A finished client's referral: $1,000 when this roof is finished and paid.${lead.referralCode ? "" : " Not on the System's referral list yet: add it on the Referrals page."}`,
      checkLine(lead),
      ad && `Came from: ${ad}`,
      addressLine(lead),
      lead.roofType && `Roof: ${lead.roofType}`,
      lead.storeys && `Storeys: ${lead.storeys}`,
      lead.roofAge && `Age: ${lead.roofAge}`,
      lead.extras && `Also include: ${lead.extras}`,
      lead.timing && `Timing: ${lead.timing}`,
      lead.homeowner && `Homeowner: ${lead.homeowner}`,
      lead.insurance && `Insurance job: ${lead.insurance}`,
      photos.length ? `${photos.length} photo(s) sent with the form (not attached in GHL)` : "",
      lead.message,
      quoteAnswersLine(lead),
    ].filter(Boolean).join("\n");
    const res = await fetch(process.env.GHL_LEAD_WEBHOOK_URL as string, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        formId: "toptinroofing.com/quote",
        fields: {
          first_name: first ?? "",
          last_name: rest.join(" "),
          // +61 format, so GHL matches the number to an existing contact instead of making a duplicate
          phone: toAuE164(lead.phone) || lead.phone,
          email: lead.email,
          address: lead.address,
          services: lead.serviceLabel,
          message: details,
          // One key per answer, mapped to the old GHL's "Website: ..." contact fields (created 22 Nov
          // 2026, owner) in the "New Website Lead - Contact Us Page" workflow. "" when not asked.
          roof_type: lead.roofType,
          roof_age: lead.roofAge,
          storeys: lead.storeys,
          also_include: lead.extras,
          timing: lead.timing,
          insurance_job: lead.insurance,
          homeowner: lead.homeowner,
          service: lead.serviceLabel,
          came_from: isReferral(lead) ? `Referral: ${referralLine(lead)}` : ad,
          referred_by: isReferral(lead) ? referralLine(lead) : "",
          address_check: lead.addressStatus === "picked" ? "Picked from the address list" : lead.addressStatus === "manual" ? "Typed by hand (not found in the address list)" : "",
          check_before_calling: lead.flags.join("; "),
          page: lead.sourcePage,
          photos: photos.length ? `${photos.length} sent with the form (not attached in GHL)` : "None",
          lead_id: lead.id,
          quote_answers: quoteAnswersLine(lead),
        },
        referer: `${siteConfig.url}${lead.sourcePage}`,
        userAgent: lead.userAgent,
        lead_id: lead.id,
      }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`GHL webhook responded ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`);
  },
};

const consoleAdapter: Adapter = {
  name: "console",
  enabled: () => process.env.NODE_ENV !== "production",
  async send(lead, photos) {
    console.info("\n[toptin lead]\n" + leadToText(lead, photos) + "\n");
  },
};

const adapters: Adapter[] = [ghlAdapter, emailAdapter, webhookAdapter, consoleAdapter];

const SYSTEM_URL = process.env.TOPTIN_SYSTEM_URL || "https://toptin-system.vercel.app";

/**
 * Safety net (22 Nov 2026: the old GHL refused website leads with "Billing failure", and the form showed
 * an error). Every lead also goes to the TopTin System, which keeps it and, when GHL did not take it,
 * emails the whole request to info@toptinroofing.com. Owner rule: never lose a real client.
 */
async function sendToSystem(lead: Lead, photos: LeadPhoto[], ghlOk: boolean, ghlError: string): Promise<boolean> {
  try {
    const r = await fetch(`${SYSTEM_URL}/api/public/website-lead`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: lead.id, name: lead.name, phone: lead.phone, email: lead.email, address: lead.address, service: lead.serviceLabel,
        details: leadToText(lead, photos), referralCode: lead.referralCode, referred: lead.referred, referrerName: lead.referrerName, sourcePage: lead.sourcePage, ghlOk, ghlError: ghlError.slice(0, 500),
      }),
      signal: AbortSignal.timeout(8000),
    });
    const j = (await r.json().catch(() => ({}))) as { ok?: boolean };
    if (!r.ok || !j.ok) throw new Error(`System answered ${r.status}`);
    return true;
  } catch (err) {
    console.error(`[toptin lead] system copy failed for ${lead.id}: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

export async function submitLead(lead: Lead, photos: LeadPhoto[]): Promise<SubmitResult> {
  const active = adapters.filter((a) => a.enabled());
  const result: SubmitResult = { ok: false, delivered: [], errors: [] };
  for (const adapter of active) {
    try {
      await adapter.send(lead, photos);
      result.delivered.push(adapter.name);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      result.errors.push(`${adapter.name}: ${message}`);
      console.error(`[toptin lead] ${adapter.name} failed for ${lead.id}: ${message}`);
    }
  }
  // The System copy counts as delivered: when GHL refuses a lead, info@ gets it by email instead
  const ghlOk = result.delivered.includes("ghl");
  const ghlError = result.errors.find((e) => e.startsWith("ghl:")) ?? (active.some((a) => a.name === "ghl") ? "" : "GHL webhook not configured");
  // Only the live site sends the copy, so a local test never emails info@
  const live = process.env.NODE_ENV === "production";
  if (live && (await sendToSystem(lead, photos, ghlOk, ghlError))) result.delivered.push("system");
  result.ok = live ? result.delivered.some((d) => d !== "console") : result.delivered.length > 0;
  if (!result.ok) {
    console.error(`[toptin lead] NOT delivered anywhere: ${lead.id} from ${lead.name} (${lead.phone}, ${lead.email || "no email"}, ${lead.address}). ${result.errors.join(" | ")}`);
  }
  return result;
}

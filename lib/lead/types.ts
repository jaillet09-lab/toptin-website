export type Lead = {
  id: string;
  name: string;
  phone: string;
  email: string;
  /** Property address. A suburb is enough to start. */
  address: string;
  service: string;
  serviceLabel: string;
  roofType: string;
  roofAge: string;
  /** Labels, "" when not asked (the main quote form asks fewer questions than the ads landing page). */
  storeys: string;
  extras: string;
  timing: string;
  /** "Yes" when the insurer is paying for the roof. */
  insurance: string;
  /** "Are you the homeowner?" Yes or No (every form, owner 8 Dec 2026). */
  homeowner: string;
  message: string;
  /**
   * The answers in the TopTin System quote flow's own ids and values (lib/questions.ts there), sent
   * to GHL as a "Quote answers:" line so the System can pre-select them when the quote is started.
   */
  quoteAnswers: Record<string, string>;
  /** "picked" from the address suggestions, "manual" when they chose to type it, "" from older forms. */
  addressStatus: "picked" | "manual" | "";
  /** Reasons to check this lead before calling (lib/lead/quality.ts). Never used to drop a lead. */
  flags: string[];
  /** Page the form was submitted from, for example /areas/aspley */
  sourcePage: string;
  /** The referral link's code when the form came from toptinroofing.com/refer/<code>, else "". */
  referralCode: string;
  /** The referring client's first name, looked up in the TopTin System from the code ("" if unknown). */
  referredBy: string;
  /** "Did someone refer you to us?" (owner, 27 Nov 2026): "Yes", "No", or "" from an older form. */
  referred: string;
  /** Who they said referred them, as typed on the form. "" when not referred. */
  referrerName: string;
  submittedAt: string;
  userAgent: string;
};

export type LeadPhoto = { filename: string; contentType: string; size: number; data: Buffer };

export type SubmitResult = { ok: boolean; delivered: string[]; errors: string[] };

type Option = { value: string; label: string };

export const roofTypeOptions: Option[] = [
  { value: "tile", label: "Tile" },
  { value: "metal", label: "Metal (iron or Colorbond)" },
  { value: "fibro", label: "Fibro or asbestos sheets" },
  { value: "unsure", label: "Not sure" },
];

export const roofAgeOptions: Option[] = [
  { value: "under-15", label: "Under 15 years" },
  { value: "15-30", label: "15 to 30 years" },
  { value: "30-plus", label: "More than 30 years" },
  { value: "unsure", label: "Not sure" },
];

export const storeyOptions: Option[] = [
  { value: "single", label: "Single storey" },
  { value: "double", label: "Double storey" },
  { value: "unsure", label: "Not sure" },
];

/** "Anything else we should include?" Several can be picked; "none" stands alone. */
export const extraOptions: Option[] = [
  { value: "solar", label: "Solar panels" },
  { value: "skylights", label: "Skylights" },
  { value: "whirlybirds", label: "Whirlybirds" },
  { value: "gutters", label: "New gutters too" },
];

/** Asked on every form (owner, 8 Dec 2026). */
export const homeownerOptions: Option[] = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
];

/** Ads landing page (owner, 27 Oct 2026): asked instead of the roof's age. */
export const insuranceOptions: Option[] = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
];

// Owner, 28 Oct 2026: three answers only. "In the next 3 months" and "Later this year" are gone.
export const timingOptions: Option[] = [
  { value: "asap", label: "As soon as possible (urgent)" },
  { value: "prices", label: "Just getting prices" },
  { value: "no-rush", label: "Not fussed" },
];

export function optionLabel(options: Option[], value: string): string {
  return options.find((o) => o.value === value)?.label ?? value;
}

/**
 * Website answers in the System quote flow's ids and values. Only what the homeowner can know:
 * the team confirms every one (the System pre-selects, it never answers for them).
 */
export function toQuoteAnswers(input: { roofType: string; storeys: string; extras: string }): Record<string, string> {
  const a: Record<string, string> = {};
  const job = ({ tile: "tile_tin", metal: "tin_tin", fibro: "asb_s6" } as Record<string, string>)[input.roofType];
  if (job) a.job_type = job;
  if (input.storeys === "single" || input.storeys === "double") a.storeys = input.storeys;
  const extras = input.extras.split(",").filter(Boolean);
  if (extras.length) {
    for (const k of ["solar", "skylights", "whirlybirds"]) a[k] = extras.includes(k) ? "yes" : "no";
    if (extras.includes("gutters")) a.gutters = "yes";
  }
  return a;
}

"use client";

import { LandingQuoteForm } from "@/components/LandingQuoteForm";

/**
 * Every page uses the same quote form, with the same five questions, so every lead reaches the
 * sales call with the same answers (owner, 8 Dec 2026). This keeps the old name for the pages.
 */
type Props = {
  service?: string;
  suburb?: string;
  source?: string;
  fromUrl?: boolean;
  referralCode?: string;
};

export function QuoteForm({ service, suburb, source = "website", fromUrl = false, referralCode }: Props) {
  return <LandingQuoteForm source={source} service={service} suburb={suburb} fromUrl={fromUrl} referralCode={referralCode} showTitle={false} />;
}

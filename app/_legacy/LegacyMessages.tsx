"use client";

import { useMemo, type ReactNode } from "react";
import { NextIntlClientProvider, useLocale, useMessages } from "next-intl";
import type { AbstractIntlMessages } from "next-intl";
import en from "./messages/en.json";
import es from "./messages/es.json";

export function mergeLegacyMessages(current: AbstractIntlMessages, original: AbstractIntlMessages): AbstractIntlMessages {
  const messages = { ...current };
  for (const [key, value] of Object.entries(original)) {
    const existing = messages[key];
    messages[key] = typeof value === "object" && typeof existing === "object"
      ? mergeLegacyMessages(existing, value)
      : value;
  }
  return messages;
}

export default function LegacyMessages({ children }: { children: ReactNode }) {
  const locale = useLocale();
  const current = useMessages();
  const messages = useMemo(
    () => mergeLegacyMessages(current, locale === "es" ? es : en),
    [current, locale],
  );

  return <NextIntlClientProvider locale={locale} messages={messages}>{children}</NextIntlClientProvider>;
}

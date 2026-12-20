import { Geist, Geist_Mono, Inter } from "next/font/google";
import "bootstrap/dist/css/bootstrap.min.css";
import focusStyles from "./src/ui/Focus.module.css";
import AppToaster from "./src/components/AppToaster";
import "./styles/tokens.css";
import "./globals.css";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getLocale } from "next-intl/server";
import WebvisorTracker from "./src/components/WebvisorTracker";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

export const metadata = {
  title: "Daily Brief",
  description: "All your statistics in one place!",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [messages, locale] = await Promise.all([
    getMessages(),
    getLocale(),
  ]);

  return (
    <html
      lang={locale}
      className={`${geistSans.variable} ${geistMono.variable} ${inter.variable}`}
    >
      <body className={focusStyles.scope}>
        <NextIntlClientProvider
          locale={locale}
          messages={messages}
        >
          {children}
        </NextIntlClientProvider>

        <AppToaster />
        <WebvisorTracker />
      </body>
    </html>
  );
}
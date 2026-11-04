import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { cookies } from "next/headers";
import { THEME_COOKIE, parseTheme } from "@/lib/theme";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: { default: "Prompt chains · Hello World", template: "%s · Prompt chains" },
  description: "Build, reorder and test the prompt chains behind the Hello World caption app",
  // Nothing in here should ever show up in a search engine.
  robots: { index: false, follow: false },
};

// The theme class comes from the cookie the toggle sets, so the first paint
// is already in the right colors: "light", "dark", or "system" (CSS follows
// the device). See lib/theme.ts.
export default async function RootLayout({ children }: LayoutProps<"/">) {
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);

  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${theme} h-full antialiased`}
    >
      <body className="min-h-full">{children}</body>
    </html>
  );
}

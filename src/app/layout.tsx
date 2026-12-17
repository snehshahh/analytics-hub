import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Analytics Hub", template: "%s · Analytics Hub" },
  description: "Search Console and PostHog for my own projects.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans">{children}</body>
    </html>
  );
}

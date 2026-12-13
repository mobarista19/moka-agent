import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Moka Agent - Sandbox Foundation",
  description: "Week 1 sandbox foundation. Fictional data only. Not approved for live patient data.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-slate-50 text-slate-900 antialiased">{children}</body>
    </html>
  );
}

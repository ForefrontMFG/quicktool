import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { AppShell } from "@/components/app-shell";
import { STAFF_DEV_MODE } from "@/lib/session";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "QuickTool",
  description: "Cutting tools, rotating tool assemblies and the machine tool table.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // Fusion sets a background colour on <html> in the docked panel before React starts.
    <html lang="en" suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <AppShell devMode={STAFF_DEV_MODE}>{children}</AppShell>
      </body>
    </html>
  );
}

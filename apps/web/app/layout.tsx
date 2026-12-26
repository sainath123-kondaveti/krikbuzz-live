import type { Metadata } from "next";
import "./globals.css";
import { PwaBootstrap } from "./pwa-client";

export const metadata: Metadata = {
  title: "Krikbuzz Live | Cricket Match Centre",
  description: "Follow cricket matches in the Krikbuzz Live match centre.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col"><PwaBootstrap />{children}</body>
    </html>
  );
}

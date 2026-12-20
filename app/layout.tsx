import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "FinOps Hub",
  description: "AWS cost across all your accounts",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

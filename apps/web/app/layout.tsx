import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Apex Streets",
  description: "Draw an F1 street circuit on a real map: length, corners, lap time, feasibility, pit lane, score, then drive it.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#e10600" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}

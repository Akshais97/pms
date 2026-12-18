import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import "./globals.css";
import { Providers } from "@/components/Providers";
import { ConsentProvider } from "@/components/CookieConsent";

export const metadata: Metadata = {
  title: { default: process.env.PORTAL_PRODUCT_NAME ?? "Client Portal", template: `%s · ${process.env.PORTAL_PRODUCT_NAME ?? "Client Portal"}` },
  description: "Briefs, approvals and deadlines shared with your agency.",
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  const consentRaw = jar.get("pp_consent")?.value;
  const consent = { decided: !!consentRaw, preferences: !!consentRaw && decodeURIComponent(consentRaw).includes("preferences") };
  // The theme cookie is a preference: honoured only with consent.
  const theme = consent.preferences && jar.get("pp_theme")?.value === "light" ? "light" : "dark";
  return (
    <html lang="en" data-theme={theme}>
      <body>
        <Providers>
          <ConsentProvider initial={consent}>{children}</ConsentProvider>
        </Providers>
      </body>
    </html>
  );
}

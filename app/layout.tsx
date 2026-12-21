import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import "./globals.css";
import { Providers } from "@/components/Providers";
import { ConsentProvider } from "@/components/CookieConsent";
import { CONSENT_COOKIE, parseConsent } from "@/lib/shared/cookie-consent";

export const metadata: Metadata = {
  title: { default: process.env.PORTAL_PRODUCT_NAME ?? "Client Portal", template: `%s · ${process.env.PORTAL_PRODUCT_NAME ?? "Client Portal"}` },
  description: "Briefs, approvals and deadlines shared with your agency.",
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  const consent = parseConsent(jar.get(CONSENT_COOKIE)?.value);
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

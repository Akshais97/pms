export const CONSENT_COOKIE = "pp_consent";

export type Consent = { preferences: boolean; decided: boolean };

export function parseConsent(value?: string): Consent {
  let decoded: string | undefined;
  try {
    decoded = value && decodeURIComponent(value);
  } catch {
    // Treat a malformed choice as unset.
  }
  return {
    decided: decoded === "necessary" || decoded === "necessary,preferences",
    preferences: decoded === "necessary,preferences",
  };
}

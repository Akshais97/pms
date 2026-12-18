"use client";
import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useState } from "react";

/**
 * Cookie consent. Strictly necessary cookies (sign-in session, security, this choice) are always on.
 * "Preferences" covers the theme and remembering the last workspace you opened on this device.
 * The portal sets no advertising or third-party analytics cookies; the banner says so plainly.
 * The choice is stored in the `pp_consent` cookie for six months and can be changed from the footer or account menu.
 */
export type Consent = { preferences: boolean; decided: boolean };
const COOKIE = "pp_consent";
const MAX_AGE = 60 * 60 * 24 * 182;

const Ctx = createContext<{ consent: Consent; open: () => void; save: (c: { preferences: boolean }) => void }>({ consent: { preferences: false, decided: false }, open: () => {}, save: () => {} });
export const useConsent = () => useContext(Ctx);

export function readConsent(): Consent {
  if (typeof document === "undefined") return { preferences: false, decided: false };
  const m = document.cookie.match(/(?:^|; )pp_consent=([^;]+)/);
  if (!m) return { preferences: false, decided: false };
  return { preferences: decodeURIComponent(m[1]).includes("preferences"), decided: true };
}

/** Set a preference cookie only when the person allowed preference cookies. */
export function setPreferenceCookie(name: string, value: string) {
  if (!readConsent().preferences) return false;
  const secure = location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; samesite=lax${secure}`;
  return true;
}

function clearPreferenceCookies() {
  for (const name of ["pp_theme", "pp_last"]) document.cookie = `${name}=; path=/; max-age=0; samesite=lax`;
}

export function ConsentProvider({ children, initial }: { children: React.ReactNode; initial: Consent }) {
  const [consent, setConsent] = useState<Consent>(initial);
  const [showing, setShowing] = useState(!initial.decided);
  const [details, setDetails] = useState(false);
  const [prefs, setPrefs] = useState(initial.preferences);

  const save = useCallback((c: { preferences: boolean }) => {
    const value = c.preferences ? "necessary,preferences" : "necessary";
    const secure = location.protocol === "https:" ? "; secure" : "";
    document.cookie = `${COOKIE}=${encodeURIComponent(value)}; path=/; max-age=${MAX_AGE}; samesite=lax${secure}`;
    if (!c.preferences) clearPreferenceCookies();
    setConsent({ preferences: c.preferences, decided: true });
    setShowing(false);
    setDetails(false);
  }, []);
  const open = useCallback(() => {
    setPrefs(readConsent().preferences);
    setShowing(true);
    setDetails(true);
  }, []);

  useEffect(() => {
    if (!showing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && consent.decided) setShowing(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [showing, consent.decided]);

  return (
    <Ctx.Provider value={{ consent, open, save }}>
      {children}
      {showing && (
        <section className="cc no-print" role="dialog" aria-modal="false" aria-labelledby="cc-title" aria-describedby="cc-desc">
          <h2 id="cc-title">Cookies on this portal</h2>
          <p id="cc-desc">
            We use cookies that are strictly necessary to keep you signed in and to protect your account. With your permission we also remember your preferences, such as the theme and the last workspace you opened. We don&apos;t use advertising or third-party tracking cookies. <Link href="/privacy#cookies">Read the cookie notice</Link>.
          </p>
          {details && (
            <div className="cc-cats">
              <label className="cc-cat">
                <input type="checkbox" checked disabled />
                <span><strong>Strictly necessary</strong><span>Sign-in session, security checks and remembering this choice. Always on.</span></span>
              </label>
              <label className="cc-cat">
                <input type="checkbox" checked={prefs} onChange={(e) => setPrefs(e.target.checked)} />
                <span><strong>Preferences</strong><span>Theme (light or dark) and your last opened workspace on this device.</span></span>
              </label>
            </div>
          )}
          <div className="cc-actions">
            {details ? (
              <button className="cc-btn primary" onClick={() => save({ preferences: prefs })}>Save my choices</button>
            ) : (
              <>
                <button className="cc-btn primary" onClick={() => save({ preferences: true })}>Accept all</button>
                <button className="cc-btn" onClick={() => save({ preferences: false })}>Necessary only</button>
                <button className="cc-btn link" onClick={() => setDetails(true)}>Manage</button>
              </>
            )}
            {details && consent.decided && <button className="cc-btn link" onClick={() => setShowing(false)}>Close</button>}
          </div>
        </section>
      )}
      <style>{`
        .cc{position:fixed;z-index:60;right:max(16px,env(safe-area-inset-right));bottom:max(16px,env(safe-area-inset-bottom));width:min(440px,calc(100% - 32px));background:#14101a;color:#efe9f1;border:1px solid #ffffff1f;border-radius:12px;padding:20px;box-shadow:0 24px 60px #0007;font:14px/1.5 system-ui,"Segoe UI",sans-serif;animation:cc-in .4s cubic-bezier(.16,1,.3,1) both}
        @keyframes cc-in{from{opacity:0;transform:translateY(14px)}}
        .cc h2{margin:0 0 8px;font:500 13px/1.3 "Suisse Intl Mono",monospace;text-transform:uppercase;letter-spacing:.06em;color:#ff7fb1}
        .cc p{margin:0;color:#cfc4d3}.cc a{color:#ffb3d1}
        .cc-cats{display:grid;gap:10px;margin-top:14px}
        .cc-cat{display:flex;gap:10px;align-items:flex-start;padding:10px;border-radius:8px;background:#ffffff0d;cursor:pointer}
        .cc-cat input{margin-top:3px;accent-color:#ff468e}.cc-cat>span{display:grid;gap:2px}.cc-cat>span>span{color:#b8acbd;font-size:13px}
        .cc-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
        .cc-btn{min-height:40px;padding:0 16px;border-radius:7px;border:1px solid #ffffff2b;background:#27243a;color:inherit;font:12px "Suisse Intl Mono",monospace;text-transform:uppercase;cursor:pointer}
        .cc-btn.primary{background:#ff468e;border-color:#ff468e;color:#10121f}
        .cc-btn.link{border:0;background:none;text-decoration:underline;text-underline-offset:3px}
        .cc-btn:focus-visible{outline:2px solid #ff468e;outline-offset:2px}
        @media (prefers-reduced-motion:reduce){.cc{animation:none}}
      `}</style>
    </Ctx.Provider>
  );
}

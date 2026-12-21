"use client";
import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { CONSENT_COOKIE, parseConsent, type Consent } from "@/lib/shared/cookie-consent";

/**
 * Cookie consent. Strictly necessary cookies (sign-in session, security, this choice) are always on.
 * "Preferences" covers the theme and remembering the last workspace you opened on this device.
 * The portal sets no advertising or third-party analytics cookies; the banner says so plainly.
 * The choice is stored in the `pp_consent` cookie for six months and can be changed from the footer or account menu.
 */
const MAX_AGE = 60 * 60 * 24 * 182;

const Ctx = createContext<{ consent: Consent; open: () => void; save: (c: { preferences: boolean }) => void }>({ consent: { preferences: false, decided: false }, open: () => {}, save: () => {} });
export const useConsent = () => useContext(Ctx);

export function readConsent(): Consent {
  if (typeof document === "undefined") return { preferences: false, decided: false };
  const m = document.cookie.match(/(?:^|; )pp_consent=([^;]+)/);
  return parseConsent(m?.[1]);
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
    document.cookie = `${CONSENT_COOKIE}=${encodeURIComponent(value)}; path=/; max-age=${MAX_AGE}; samesite=lax${secure}`;
    if (c.preferences) {
      const theme = document.documentElement.dataset.theme;
      if (theme === "light" || theme === "dark") setPreferenceCookie("pp_theme", theme);
    } else {
      clearPreferenceCookies();
    }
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
            Essential cookies keep your session secure. Optional cookies remember your theme and last workspace. We use no advertising or third-party tracking cookies. <Link href="/privacy#cookies">Cookie notice</Link>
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
              <button className="btn primary" onClick={() => save({ preferences: prefs })}>Save my choices</button>
            ) : (
              <>
                <button className="btn" onClick={() => save({ preferences: false })}>Necessary only</button>
                <button className="btn" onClick={() => save({ preferences: true })}>Accept all</button>
                <button className="btn ghost" onClick={() => setDetails(true)}>Manage</button>
              </>
            )}
            {details && consent.decided && <button className="btn ghost" onClick={() => setShowing(false)}>Close</button>}
          </div>
        </section>
      )}
      <style>{`
        .cc{position:fixed;z-index:60;right:max(16px,env(safe-area-inset-right));bottom:max(16px,env(safe-area-inset-bottom));width:min(392px,calc(100% - 32px));max-height:calc(100dvh - 32px);overflow:auto;overscroll-behavior:contain;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:var(--radius);padding:16px;box-shadow:0 12px 32px rgb(0 0 0 / 18%);font-size:14px;animation:cc-in .25s var(--ease) both}
        @keyframes cc-in{from{opacity:0;transform:translateY(14px)}}
        .cc h2{margin:0 0 6px;font-size:17px;line-height:1.3}
        .cc p{margin:0;color:var(--muted)}.cc a{color:var(--action);text-underline-offset:3px}
        .cc-cats{display:grid;gap:8px;margin-top:14px}
        .cc-cat{display:flex;gap:10px;align-items:flex-start;padding:10px;border:1px solid var(--line);border-radius:var(--radius)}
        .cc-cat:has(input:enabled){cursor:pointer}
        .cc-cat input{margin-top:3px;accent-color:var(--action)}.cc-cat>span{display:grid;gap:2px}.cc-cat>span>span{color:var(--muted);font-size:13px}
        .cc-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}
        .cc-actions .btn{min-height:44px;padding-inline:10px;font-size:13px}
        @media(max-width:540px){
          body:has(.ask-launch) .cc{bottom:calc(max(16px,env(safe-area-inset-bottom)) + 54px);max-height:calc(100dvh - 86px)}
        }
        @media (prefers-reduced-motion:reduce){.cc{animation:none}}
      `}</style>
    </Ctx.Provider>
  );
}

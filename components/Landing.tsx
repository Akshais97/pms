"use client";
// Landing page. Layout, copy and motion come from Marketerp/files/app/page.tsx (interactive 3D landing page,
// cards and scroll animations). The navigation is the kit navigation with two section links and a
// "Log in" button in the landing's call-to-action style; signing in happens in a dialog that uses the
// assistant's opening animation.
import Link from "next/link";
import { PRODUCT } from "@/lib/shared/brand";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUpRight, Blocks, CalendarClock, FileCheck, GalleryVerticalEnd, Globe2, History,
  Mail, Megaphone, MessageCircle, Search, Send, Video,
} from "lucide-react";
import { markClientLogin } from "./startup/PortalBoot";
import { ApiClientError, api, errMsg, tryRefresh } from "@/lib/client/api";
import Navigation from "./kit/Navigation";
import RollLabel from "./kit/roll-label";
import { Motion } from "./kit/motion";
import { Features, Headline, Library } from "./kit/Showcase";
import { useConsent } from "./CookieConsent";
import "./kit/landing.css";
import "./kit/assistant.css";

const services = [
  [GalleryVerticalEnd, "Social media"], [Video, "Video"], [Megaphone, "Campaigns"], [Search, "SEO"],
  [Globe2, "Websites"], [Mail, "Email"], [Blocks, "Automation"], [Send, "Paid media"],
] as const;

const workflow = [
  [FileCheck, "Creative briefs", "Keep collections, offers, budget and reference files together so the team can start with the right inputs."],
  [CalendarClock, "Shared deadlines", "See which tasks are waiting on a decision and how a delay affects the campaign."],
  [MessageCircle, "Feedback in context", "Keep conversations with the project, task or creative they belong to."],
  [History, "Version history", "Follow revisions from the first draft to the exact version approved for publication."],
] as const;

const product = PRODUCT;

const sections = [["Features", "#features"], ["Workflow", "#workflow"]] as const;

function GoogleMark() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 48 48">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

const OAUTH_RESULT: Record<string, string> = {
  google_unavailable: "Google sign-in isn't available right now. Use your email and password.",
  google_cancelled: "Google sign-in was cancelled. Try again, or use your email and password.",
  google_failed: "We couldn't finish signing in with Google. Try again, or use your email and password.",
  no_access: "That Google account has no portal access. Use the email your agency invited, or ask them to add you.",
};

export function Landing({ returnTo, expired, openLogin, result = null }: { returnTo: string | null; expired: boolean; openLogin: boolean; result?: string | null }) {
  const { open: openCookies } = useConsent();
  const dialog = useRef<HTMLDialogElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"signin" | "forgot">("signin");
  const [checking, setChecking] = useState(expired);
  const [google, setGoogle] = useState(false);
  // Show Google only when the server says the provider is really enabled.
  useEffect(() => {
    let live = true;
    fetch("/api/auth/providers").then((r) => r.json()).then((p: { google?: boolean }) => { if (live) setGoogle(p.google === true); }).catch(() => {});
    return () => { live = false; };
  }, []);

  const showLogin = useCallback((m: "signin" | "forgot" = "signin") => {
    setMode(m);
    setError(null);
    setNotice(null);
    if (!dialog.current?.open) dialog.current?.showModal();
    requestAnimationFrame(() => emailRef.current?.focus());
  }, []);

  // An expired access token may still have a valid refresh token: try that before asking to sign in.
  useEffect(() => {
    if (!expired) {
      if (!openLogin) return;
      const t = setTimeout(() => {
        showLogin();
        if (result && OAUTH_RESULT[result]) (result === "google_cancelled" ? setNotice : setError)(OAUTH_RESULT[result]);
      });
      return () => clearTimeout(t);
    }
    tryRefresh()
      .then((restored) => {
        if (restored) window.location.assign(returnTo ?? "/select");
        else {
          setChecking(false);
          showLogin();
        }
      })
      .catch((e) => {
        setChecking(false);
        showLogin();
        setError(errMsg(e));
      });
  }, [expired, openLogin, returnTo, showLogin, result]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (mode === "forgot") {
      if (!/^\S+@\S+\.\S+$/.test(email)) return setError("Enter the email address you use for the portal.");
      setBusy(true);
      try {
        const r = await api<{ message: string }>("/api/auth/password/forgot", { method: "POST", json: { email } });
        setNotice(r.message);
      } catch (err) {
        setError(errMsg(err));
      } finally {
        setBusy(false);
      }
      return;
    }
    setBusy(true);
    try {
      const session = await api<{ user: { side: string } }>("/api/auth/login", { method: "POST", json: { email, password, remember } });
      if (session.user.side === "client" || session.user.side === "agency") markClientLogin();
      window.location.assign(returnTo ?? "/select");
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
      // After a refusal the password is what people retype.
      if (err instanceof ApiClientError && err.status === 401) requestAnimationFrame(() => passwordRef.current?.select());
    }
  };
  // Coming back with the browser's Back button must not leave the form saying "Logging in…".
  useEffect(() => {
    const back = (e: PageTransitionEvent) => { if (e.persisted) setBusy(false); };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);

  return (
    <div className="landing" id="top">
      <Navigation
        brand={{ label: <>{product}<span>.</span></>, href: "/", aria: `${product} home` }}
        menus={[]}
        utilities={[]}
        trailing={<>
          {sections.map(([label, href]) => (
            <a key={href} className="trigger nav-section" href={href} aria-label={label}><span className="highlight"><RollLabel label={label} /></span></a>
          ))}
          <button type="button" className="cta primary nav-login" onClick={() => showLogin()} aria-label="Log in">
            <RollLabel label="Log in" />
          </button>
        </>}
      />
      <Motion />
      <section className="cover">
        <div className="hero-content frame split">
          <Headline />
          <div className="hero-aside">
            <p>Share briefs, review creative work and track campaign deadlines with your agency team.</p>
            <div className="ctas">
              <button type="button" className="cta primary" onClick={() => showLogin()} aria-label="Log in"><RollLabel label="Log in" /></button>
              <a className="cta" href="#features" aria-label="Explore"><RollLabel label="Explore" /></a>
            </div>
          </div>
        </div>
        <div className="marquee" aria-hidden id="services">
          {[0, 1].map((id) => (
            <div key={id}>
              {services.map(([Icon, label]) => <span key={label}><Icon size={30} strokeWidth={1.8} />{label}</span>)}
            </div>
          ))}
        </div>
      </section>
      <Features />
      <div className="library">
        <section className="workflow frame split" id="workflow">
          <div>
            <span className="kicker">Workflow</span>
            <h2>From <em>first brief</em> to final sign-off</h2>
            <div className="ctas">
              <Link className="cta primary" href="/go/briefs" aria-label="View briefs"><RollLabel label="View briefs" /><ArrowUpRight size={16} /></Link>
              <Link className="cta" href="/go/approvals" aria-label="Approval Studio"><RollLabel label="Approval Studio" /></Link>
            </div>
          </div>
          <ul>
            {workflow.map(([Icon, title, copy]) => (
              <li key={title}>
                <h3><Icon size={24} strokeWidth={1.45} />{title}</h3>
                <p>{copy}</p>
              </li>
            ))}
          </ul>
        </section>
        <Library />
        <footer className="frame">
          <Link href="/">{product}.</Link>
          <span className="foot-links">
            <Link href="/privacy">Privacy &amp; cookies</Link>
            <button type="button" onClick={openCookies}>Cookie settings</button>
            <a href="#top">Back to top ↑</a>
          </span>
        </footer>
      </div>

      <dialog className="ask-dialog login-dialog" aria-labelledby="login-heading" ref={dialog} onClick={(e) => { if (e.target === e.currentTarget && !busy) dialog.current?.close(); }}>
        <div className="ask-content login-content">
          <header>
            <h2 id="login-heading">{mode === "forgot" ? "Reset your password" : "Log in"}</h2>
            <button type="button" onClick={() => dialog.current?.close()} aria-label="Close">Esc</button>
          </header>
          <form className="login-form" onSubmit={submit} aria-describedby={error ? "login-err" : undefined} noValidate>
            {checking ? <p className="login-note" role="status">Checking your session…</p> : (
              <>
                <p className="login-lead">
                  {mode === "forgot"
                    ? "Enter the email you use for the portal. If it has access, we’ll email a link to set a new password."
                    : expired ? "Your session ended. Log in again to continue where you left off." : "Use the email your agency invited. Approvals, briefs and dates are waiting inside."}
                </p>
                <label htmlFor="login-email">Email</label>
                <input ref={emailRef} id="login-email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
                {mode === "signin" && <>
                  <label htmlFor="login-password">Password</label>
                  <input ref={passwordRef} id="login-password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
                  <label className="login-remember">
                    <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                    Keep me signed in
                  </label>
                </>}
                {error && <p id="login-err" className="login-error" role="alert">{error}</p>}
                {notice && <p className="login-note" role="status">{notice}</p>}
                <button type="submit" className="login-submit" disabled={busy}>{busy ? (mode === "forgot" ? "Sending…" : "Logging in…") : mode === "forgot" ? "Email me a link" : "Log in"}</button>
                {/* Shown only when Supabase reports the Google provider enabled. Only invited portal users get in. */}
                {mode === "signin" && google && <>
                  <span className="login-or" aria-hidden>or</span>
                  <a className="login-google" aria-disabled={busy} href={`/api/auth/google?remember=${remember ? 1 : 0}&next=${encodeURIComponent(returnTo ?? "/select")}`}>
                    <GoogleMark />Sign in with Google
                  </a>
                </>}
                <button type="button" className="login-switch" onClick={() => { setMode(mode === "forgot" ? "signin" : "forgot"); setError(null); setNotice(null); }} disabled={busy}>
                  {mode === "forgot" ? "Back to log in" : "Forgot your password?"}
                </button>
              </>
            )}
          </form>
          <footer><span>Protected sign-in</span><Link href="/privacy" onClick={() => dialog.current?.close()}>Privacy &amp; cookies</Link></footer>
        </div>
      </dialog>
      <style>{`
        .landing .nav-login{min-height:44px;margin-left:10px;padding:0 18px;backdrop-filter:none}
        @media(max-width:890px){.landing .nav-login{min-height:40px;padding:0 14px;margin-left:6px}}
        .landing .kit-nav .trigger[data-menu=Menu]{display:none}
        .landing .kit-nav .nav-section{flex:none;width:auto}
        .landing .kit-nav .nav-section .highlight{padding-inline:16px}
        @media(max-width:600px){.landing .kit-nav .nav-section{display:none}}
        .landing .foot-links{display:flex;gap:22px;align-items:center;font:13px var(--mono);text-transform:uppercase}
        .landing .foot-links a,.landing .foot-links button{text-decoration:underline;text-underline-offset:3px;font:inherit;text-transform:inherit;color:inherit;background:none;border:0;cursor:pointer}
        @media(max-width:760px){.landing footer{flex-direction:column;align-items:flex-start;gap:16px}.landing .foot-links{flex-wrap:wrap;gap:14px}}
        .login-dialog[open]{display:grid;place-items:center;padding:max(14px,env(safe-area-inset-top)) 0 max(14px,env(safe-area-inset-bottom));box-sizing:border-box;grid-template-rows:minmax(0,1fr)}
        .ask-dialog .login-content{display:block;height:auto;max-height:100%;overflow:auto;overscroll-behavior:contain;width:min(460px,100% - 32px);margin:0}
        .login-content header{height:auto;gap:12px;padding:4px 0 12px}
        .login-content #login-heading{font-size:clamp(26px,5vw,36px);line-height:1.2;margin:0 auto 0 0;text-wrap:balance}
        .login-content header button{flex:none;min-width:40px}
        .ask-content form.login-form{display:grid;grid-template-columns:1fr;align-items:stretch;gap:8px;padding:28px 0 8px;margin:0;border:0;background:none;min-height:0;height:auto}
        .ask-content .login-lead{color:#c9cac6;margin:0 0 10px;font-size:15px;line-height:1.55}
        .ask-content .login-form label{display:block;font:11px/1.5 var(--mono);text-transform:uppercase;letter-spacing:.09em;color:#aaaca9;margin-top:6px}
        .ask-content .login-form input{width:100%;min-height:52px;padding:0 14px;border:1px solid #ffffff42;background:rgb(17 18 18 / 78%);color:#efefed;font:16px/1.4 inherit;outline:none;box-sizing:border-box}
        .ask-content .login-form input:focus{border-color:#a51561}
        .ask-content .login-form .login-remember{display:flex;align-items:center;gap:10px;min-height:44px;margin:0;color:#efefed;font:inherit;font-size:14px;text-transform:none;letter-spacing:normal;cursor:pointer}
        .ask-content .login-remember input[type="checkbox"]{width:18px;height:18px;min-height:0;margin:0;padding:0;accent-color:#ff3197;cursor:pointer}
        .ask-content .login-remember input:focus-visible{outline:2px solid var(--focus);outline-offset:3px}
        .ask-content form .login-submit{width:100%;margin-top:14px;min-height:54px;padding:0 18px;background:#ff3197;color:#09090a;font:12px var(--mono);text-transform:uppercase;letter-spacing:.08em;border:0;cursor:pointer}
        .ask-content form .login-submit:enabled:hover{background:#ff5aad;color:#09090a}
        .ask-content form .login-submit:disabled{opacity:.55;cursor:default}
        .ask-content .login-or{display:flex;align-items:center;gap:14px;margin:8px 0;font:11px/1.5 var(--mono);text-transform:uppercase;letter-spacing:.09em;color:#aaaca9}
        .ask-content .login-or::before,.ask-content .login-or::after{content:"";flex:1;height:1px;background:#ffffff2b}
        .ask-content form .login-google{display:flex;align-items:center;justify-content:center;gap:12px;width:100%;min-height:54px;padding:0 18px;background:rgb(17 18 18 / 78%);color:#efefed;font:12px var(--mono);text-transform:uppercase;letter-spacing:.08em;border:1px solid #ffffff42;cursor:pointer}
        .ask-content form .login-google{text-decoration:none}
        .ask-content form .login-google:hover{background:#26272a;color:#fff;border-color:#ffffff80}
        .ask-content form .login-google:disabled{color:#efefed;opacity:.55;cursor:default}
        .ask-content form .login-switch{justify-self:start;width:auto;color:#bdbeba;text-decoration:underline;text-underline-offset:5px;min-height:40px;padding:0;background:none;border:0;cursor:pointer;font:inherit;font-size:14px;text-transform:none;letter-spacing:0}
        .ask-content form .login-switch:enabled:hover{background:none;color:#fff}
        .ask-content .login-error{color:#ff8aa0;margin:6px 0 0;font-size:14px}
        .ask-content .login-note{color:#c9cac6;margin:6px 0 0;font-size:14px}
        .ask-content.login-content footer{font-size:11px;padding:14px 0;flex-flow:row wrap;gap:8px}
        @media(max-height:680px){
          .login-content #login-heading{font-size:26px}
          .ask-content form.login-form{gap:5px;padding-top:12px}
          .ask-content .login-lead,.ask-content .login-or{margin:0}
          .ask-content .login-form input,.ask-content form .login-submit,.ask-content form .login-google{min-height:44px}
          .ask-content form .login-submit{margin-top:6px}
          .ask-content.login-content footer{margin-top:0;padding:8px 0}
        }
        .landing .ask-content.login-content footer a{font:inherit;letter-spacing:inherit;color:#d9d9d6}
      `}</style>
    </div>
  );
}

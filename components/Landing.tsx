"use client";
// Landing page. Layout, copy and motion come from Marketerp/files/app/page.tsx (interactive 3D landing page,
// cards and scroll animations). The navigation is the kit navigation with a product menu for visitors and a
// "Log in" button in the landing's call-to-action style; signing in happens in a dialog that uses the
// assistant's opening animation.
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUpRight, Blocks, CalendarCheck, CalendarClock, ChartNoAxesCombined, ClipboardList, Cookie, FileCheck, FileCheck2, GalleryVerticalEnd, Globe2, History, KeyRound, LifeBuoy,
  Mail, Megaphone, MessageCircle, Search, Send, ShieldCheck, Video,
} from "lucide-react";
import { markClientLogin } from "./startup/PortalBoot";
import { api, errMsg, tryRefresh } from "@/lib/client/api";
import Navigation, { type KitMenu } from "./kit/Navigation";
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

const product = process.env.NEXT_PUBLIC_PRODUCT_NAME ?? "pms";

export function Landing({ returnTo, expired, openLogin }: { returnTo: string | null; expired: boolean; openLogin: boolean }) {
  const { open: openCookies } = useConsent();
  const dialog = useRef<HTMLDialogElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"signin" | "forgot">("signin");
  const [checking, setChecking] = useState(expired);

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
      const t = setTimeout(() => showLogin());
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
      .catch(() => {
        setChecking(false);
        showLogin();
      });
  }, [expired, openLogin, returnTo, showLogin]);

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
      if (session.user.side === "client") markClientLogin();
      window.location.assign(returnTo ?? "/select");
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  };

  const menus: KitMenu[] = [
    {
      name: "Platform",
      items: [
        { key: "scope", label: "Scope of work", href: "#story-0", icon: FileCheck2 },
        { key: "campaigns", label: "Campaign calendar", href: "#story-1", icon: CalendarCheck },
        { key: "briefs", label: "Creative briefs", href: "#story-2", icon: ClipboardList },
        { key: "reports", label: "Reporting", href: "#story-3", icon: ChartNoAxesCombined },
      ],
      action: { label: "See inside the workspace", href: "#features" },
    },
    {
      name: "Workflow",
      items: workflow.map(([Icon, title]) => ({ key: title, label: title, href: "#workflow", icon: Icon })),
      action: { label: "Explore the workspace", href: "#explore" },
    },
    {
      name: "Services",
      items: services.slice(0, 5).map(([Icon, label]) => ({ key: label, label, href: "#services", icon: Icon })),
    },
    {
      name: "Support",
      items: [
        { key: "login", label: "Log in to your workspace", href: "#", icon: KeyRound, onSelect: () => showLogin() },
        { key: "reset", label: "Reset your password", href: "#", icon: LifeBuoy, onSelect: () => showLogin("forgot") },
        { key: "privacy", label: "Privacy & cookies", href: "/privacy", icon: ShieldCheck },
        { key: "cookies", label: "Cookie settings", href: "#", icon: Cookie, onSelect: openCookies },
      ],
    },
  ];

  return (
    <div className="landing" id="top">
      <Navigation
        brand={{ label: <>{product}<span>.</span></>, href: "/", aria: `${product} home` }}
        menus={menus}
        utilities={[]}
        trailing={
          <button type="button" className="cta primary nav-login" onClick={() => showLogin()} aria-label="Log in">
            <RollLabel label="Log in" />
          </button>
        }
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
                  <input id="login-password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
                  <label className="login-remember">
                    <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                    Keep me signed in
                  </label>
                </>}
                {error && <p id="login-err" className="login-error" role="alert">{error}</p>}
                {notice && <p className="login-note" role="status">{notice}</p>}
                <button type="submit" className="login-submit" disabled={busy}>{busy ? (mode === "forgot" ? "Sending…" : "Logging in…") : mode === "forgot" ? "Email me a link" : "Log in"}</button>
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
        .landing .foot-links{display:flex;gap:22px;align-items:center;font:13px var(--mono);text-transform:uppercase}
        .landing .foot-links a,.landing .foot-links button{text-decoration:underline;text-underline-offset:3px;font:inherit;text-transform:inherit;color:inherit;background:none;border:0;cursor:pointer}
        @media(max-width:760px){.landing footer{flex-direction:column;align-items:flex-start;gap:16px}.landing .foot-links{flex-wrap:wrap;gap:14px}}
        .ask-dialog .login-content{height:auto;max-height:calc(100dvh - 80px);overflow:auto;width:min(460px,100% - 32px);margin-top:max(40px,50dvh - 300px);grid-template-rows:auto auto auto}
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
        .ask-content form .login-switch{justify-self:start;width:auto;color:#bdbeba;text-decoration:underline;text-underline-offset:5px;min-height:40px;padding:0;background:none;border:0;cursor:pointer;font:inherit;font-size:14px;text-transform:none;letter-spacing:0}
        .ask-content form .login-switch:enabled:hover{background:none;color:#fff}
        .ask-content .login-error{color:#ff8aa0;margin:6px 0 0;font-size:14px}
        .ask-content .login-note{color:#c9cac6;margin:6px 0 0;font-size:14px}
        .ask-content.login-content footer{font-size:11px}
        .landing .ask-content.login-content footer a{font:inherit;letter-spacing:inherit;color:#d9d9d6}
      `}</style>
    </div>
  );
}

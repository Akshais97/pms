"use client";
import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { api, errMsg, ApiClientError } from "@/lib/client/api";

/**
 * Where Supabase's reset (and invite) email lands, as in the ERP's forgot-password flow.
 * Supabase puts a short-lived session in the URL fragment (#access_token=…&type=recovery), or an
 * error (#error_code=otp_expired) when the link is stale. The fragment never reaches any server log;
 * we read it here and remove it from the address bar straight away.
 */
type Landing = { kind: "session"; accessToken: string } | { kind: "expired" } | { kind: "none" };

const subscribe = () => () => {};
let captured: string | null = null;
const readHash = () => {
  if (captured === null) captured = window.location.hash.slice(1);
  return captured;
};

function parse(hash: string | null, token: string | null): Landing {
  if (hash) {
    const h = new URLSearchParams(hash);
    const accessToken = h.get("access_token");
    if (accessToken && ["recovery", "invite", "magiclink", "signup"].includes(h.get("type") ?? "")) return { kind: "session", accessToken };
    if (h.get("error") || h.get("error_code")) return { kind: "expired" };
  }
  return token ? { kind: "session", accessToken: "" } : { kind: "none" };
}

export function SetPassword({ token }: { token: string | null }) {
  const hash = useSyncExternalStore(subscribe, readHash, () => null);
  const landing = parse(hash, token);
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState(false);
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const mismatch = pw2.length > 0 && pw !== pw2;

  useEffect(() => {
    if (window.location.hash) history.replaceState(null, "", window.location.pathname + window.location.search);
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw.length < 10) return setError("Use at least 10 characters.");
    if (pw !== pw2) return setError("The two passwords don't match.");
    setBusy(true);
    setError(null);
    try {
      const json = landing.kind === "session" && landing.accessToken ? { accessToken: landing.accessToken, password: pw } : { token, password: pw };
      await api("/api/auth/password", { method: "POST", json });
      window.location.assign("/select");
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 410) {
        setExpired(true);
        setBusy(false);
        return;
      }
      const fe = err instanceof ApiClientError ? err.fieldErrors?.password : undefined;
      setError(fe ?? errMsg(err));
      setBusy(false);
    }
  };

  const resend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError("Enter the email you use for the portal.");
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ message: string }>("/api/auth/password/forgot", { method: "POST", json: { email } });
      setSent(r.message);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const showExpired = expired || landing.kind === "expired";

  return (
    <main className="main" style={{ paddingTop: 96, maxWidth: 460 }}>
      <div className="eyebrow">Account</div>
      <h1 className="title">{showExpired ? "That link has expired" : "Set your password"}</h1>
      {hash === null ? (
        <p className="hint" role="status" style={{ marginTop: 20 }}>Checking your link…</p>
      ) : showExpired || landing.kind === "none" ? (
        <form className="card stack" style={{ marginTop: 20 }} onSubmit={resend}>
          <p style={{ margin: 0 }}>
            {showExpired
              ? "Reset links work once and only for a short time. Enter your email and we'll send a new one."
              : "This page needs the link from your email. Enter your email and we'll send you one."}
          </p>
          <label className="field">
            <span className="label">Email</span>
            <input className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          {error && <div className="err" role="alert">{error}</div>}
          {sent && <div className="hint" role="status">{sent} Check your inbox and spam folder.</div>}
          <div className="row">
            <button className="btn primary" disabled={busy}>{busy ? "Sending…" : "Email me a new link"}</button>
            <Link className="btn ghost" href="/?login=1">Back to log in</Link>
          </div>
        </form>
      ) : (
        <form className="card stack" style={{ marginTop: 20 }} onSubmit={submit}>
          <label className="field">
            <span className="label">New password</span>
            <input className="input" type="password" autoComplete="new-password" required value={pw} onChange={(e) => setPw(e.target.value)} aria-describedby="pw-hint" />
            <span id="pw-hint" className="hint">At least 10 characters. A short phrase works well.</span>
          </label>
          <label className="field">
            <span className="label">Type it again</span>
            <input className="input" type="password" autoComplete="new-password" required value={pw2} onChange={(e) => setPw2(e.target.value)} aria-invalid={mismatch || undefined} />
            {mismatch && <span className="err">The two passwords don&apos;t match.</span>}
          </label>
          {error && <div className="err" role="alert">{error}</div>}
          <div className="row">
            <button className="btn primary" disabled={busy}>{busy ? "Saving…" : "Save and log in"}</button>
            <Link className="btn ghost" href="/?login=1">Back to log in</Link>
          </div>
        </form>
      )}
    </main>
  );
}

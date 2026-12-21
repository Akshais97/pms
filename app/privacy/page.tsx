import Link from "next/link";

export const metadata = { title: "Privacy & cookies" };

const COOKIES: [string, string, string, string][] = [
  ["pp_at", "Strictly necessary", "Keeps you signed in (short-lived access token). HttpOnly, not readable by scripts.", "Browser session or about an hour with Keep me signed in"],
  ["pp_session_rt", "Strictly necessary", "Renews your session while the browser keeps the session open. HttpOnly.", "Browser session"],
  ["pp_rt", "Strictly necessary", "Renews your session across browser visits when you choose Keep me signed in. HttpOnly.", "14 days from the last renewal"],
  ["pp_consent", "Strictly necessary", "Remembers your cookie choice so we don’t ask on every visit.", "6 months"],
  ["pp_theme", "Preferences", "Remembers light or dark theme. Only set if you allow preference cookies.", "1 year"],
  ["pp_last", "Preferences", "Remembers the last workspace you opened on this device. Only set if you allow preference cookies.", "1 year"],
];

export default function Privacy() {
  return (
    <main className="main" style={{ paddingTop: 64, maxWidth: 820 }}>
      <Link href="/" className="small">← Back</Link>
      <div className="eyebrow" style={{ marginTop: 18 }}>Privacy</div>
      <h1 className="title">Privacy &amp; cookies</h1>
      <section className="card stack" style={{ marginTop: 20 }}>
        <h2>What this portal keeps</h2>
        <p>The portal holds the work you share with your agency: briefs, files, comments, approvals, dates and the activity record behind them. It is visible only to people on your account and the agency team assigned to it. Files are checked before anyone can open them, and every download is checked against your access.</p>
        <p>We send email only about your work: approval requests, quotes, blockers, brief requests, meeting invites, reminders you set and password links. You can see every notification in the Inbox.</p>
        <p>The assistant answers from your portal records, read-only. It can’t change anything, and your questions aren’t used to train models.</p>
      </section>
      <section className="card stack" style={{ marginTop: 16 }} id="cookies">
        <h2>Cookies</h2>
        <p>There are no advertising or third-party tracking cookies. Preference cookies are only set if you allow them; you can change your choice any time with “Cookie settings” in the footer or the account menu.</p>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Cookie</th><th>Type</th><th>Why</th><th>Kept for</th></tr></thead>
            <tbody>{COOKIES.map(([n, t, w, d]) => <tr key={n}><td className="mono">{n}</td><td>{t}</td><td>{w}</td><td>{d}</td></tr>)}</tbody>
          </table>
        </div>
      </section>
    </main>
  );
}

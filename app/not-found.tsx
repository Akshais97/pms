import Link from "next/link";
export const metadata = { title: "Not found" };
export default function NotFound() {
  return (
    <main style={{ minHeight: "100svh", display: "grid", placeItems: "center", background: "#12081a", color: "#f4e9f6", padding: 24, textAlign: "center" }}>
      <div>
        <svg width="120" height="80" viewBox="0 0 120 80" aria-hidden>
          <rect x="18" y="14" width="84" height="56" rx="8" fill="none" stroke="#ff3f8e" strokeWidth="2" />
          <path d="M18 30h84" stroke="#ff3f8e" strokeWidth="2" />
          <circle cx="60" cy="50" r="8" fill="none" stroke="#c9b2cd" strokeDasharray="3 3" />
        </svg>
        <div style={{ fontSize: "clamp(96px,22vw,220px)", fontWeight: 600, letterSpacing: "-.08em", lineHeight: 0.9 }}>404</div>
        <p style={{ color: "#c4b0c8" }}>This page doesn&apos;t exist, or you don&apos;t have access to it.</p>
        <Link href="/select" className="btn accent" style={{ marginTop: 12 }}>Back to Overview</Link>
      </div>
    </main>
  );
}

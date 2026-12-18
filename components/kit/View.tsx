"use client";
// The view-transition effect from Marketerp/files/app/dashboard/dashboard.tsx, without the dashboard layout or data.
// Each route change replays the kit's "quick" phase: the view fades in and every `.wipe` line (page titles)
// is drawn from a hairline. Styles: components/kit/transitions.css, copied by scripts/sync-kit.mjs.
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import "./transitions.css";

function Phase({ children }: { children: React.ReactNode }) {
  const [phase, setPhase] = useState<"quick" | "settled">("quick");
  useEffect(() => {
    const t = setTimeout(() => setPhase("settled"), 460);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="kit-view" data-phase={phase} onFocusCapture={() => setPhase("settled")}>
      {children}
    </div>
  );
}

export function KitView({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  return <Phase key={path}>{children}</Phase>;
}

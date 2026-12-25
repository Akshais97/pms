"use client";

// Adapted from Client_Portal_Agent_Kit/workshop/components/startup/Boot.tsx.
import { useEffect, useRef, useState } from "react";
import { Preloader } from "./Preloader";

const LANDING = "pp_landing_intro";
const CLIENT_LOGIN = "pp_client_intro";

// Runs as the browser parses this wrapper, before it can paint the page beneath it.
// Navigation after hydration can skip the intro and show the destination immediately.
const revealStartup = `(() => {
  const wrapper = document.currentScript?.parentElement;
  if (!wrapper) return;
  let show = wrapper.dataset.boot === "landing";
  try {
    show = show ? !sessionStorage.getItem("${LANDING}")
      : sessionStorage.getItem("${CLIENT_LOGIN}") === "pending";
  } catch {}
  if (show) wrapper.dataset.startup = "";
})();`;

export function markClientLogin() {
  try { sessionStorage.setItem(CLIENT_LOGIN, "pending"); } catch { /* storage blocked */ }
}

export function PortalBoot({ kind }: { kind: "landing" | "client" | "agency" }) {
  const wrapper = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(true);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let current = true;
    if (!wrapper.current?.hasAttribute("data-startup")) {
      const skip = window.setTimeout(() => setActive(false), 0);
      return () => clearTimeout(skip);
    }
    try { sessionStorage.setItem(kind === "landing" ? LANDING : CLIENT_LOGIN, "shown"); } catch { /* storage blocked */ }
    void document.fonts.ready.then(() => { if (current) setReady(true); });
    return () => { current = false; };
  }, [kind]);
  return active ? (
    <div className="portal-boot" data-boot={kind} ref={wrapper} suppressHydrationWarning>
      <script dangerouslySetInnerHTML={{ __html: revealStartup }} />
      <Preloader ready={ready} words={kind === "landing" ? ["Sakha", "Pulse"] : [kind === "agency" ? "Agency" : "Client", "Portal"]} onDone={() => setActive(false)} />
    </div>
  ) : null;
}

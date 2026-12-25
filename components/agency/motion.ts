"use client";
import type { RefObject } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";

gsap.registerPlugin(useGSAP);

// The kit handles route changes. Reveal only newly arrived content or a changed selection.
export function useReveal(ref: RefObject<HTMLElement | null>, ready: boolean, selection?: string) {
  useGSAP(() => {
    if (!ready || !ref.current) return;
    const media = gsap.matchMedia();
    media.add("(prefers-reduced-motion: no-preference)", () => {
      const pieces = ref.current?.querySelectorAll(":scope > section, :scope > div > section, :scope > dl, :scope > li");
      if (pieces?.length) gsap.from(Array.from(pieces).slice(0, 8), {
        y: 8, opacity: 0.45, duration: 0.26, stagger: 0.032, ease: "power3.out", clearProps: "opacity,transform",
      });
    });
    return () => media.revert();
  }, { scope: ref, dependencies: [ready, selection], revertOnUpdate: true });
}

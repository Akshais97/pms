// Adapted from Client_Portal_Agent_Kit/workshop/lib/motion.ts.
/** True when the person hasn't asked for reduced motion. CSS animations are covered by the global rule in
 *  app/globals.css; anything started from script (element.animate, requestAnimationFrame) must ask here. */
export const motionOk = () => typeof window !== "undefined" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

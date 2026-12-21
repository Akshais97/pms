// Adapted from Client_Portal_Agent_Kit/workshop/components/mascot/Cat.tsx.
import type { Ref } from "react";
import "./cat.css";

/**
 * The portal's cat: an original drawing shared by the preloader and the 404 page. Decorative, so hidden from
 * assistive tech. It looks towards (--lx, --ly), each from -1 to 1, set on the element by whoever is steering it.
 */
export type Mood = "awake" | "asleep" | "peek" | "wide";

export function Cat({ mood = "awake", tail = "curl", className = "", ref }: { mood?: Mood; tail?: "curl" | "none"; className?: string; ref?: Ref<SVGSVGElement> }) {
  return (
    <svg ref={ref} className={`cat ${className}`} data-mood={mood} viewBox="0 0 160 190" aria-hidden>
      {tail === "curl" && <path className="cat-tail" d="M116 170 C150 180 160 142 137 133" />}
      <g className="cat-torso">
        <path className="cat-fur" d="M54 88 C40 112 33 146 39 176 Q40 184 48 184 L112 184 Q120 184 121 176 C127 146 120 112 106 88 Z" />
        <path className="cat-crease" d="M80 154 L80 181 M57 184 q8.5 -10 17 0 M86 184 q8.5 -10 17 0" />
      </g>
      <g className="cat-head">
        <g className="cat-ear l"><path className="cat-fur" d="M41 54 L38 19 Q39 10 47 15 L73 37 Z" /><path className="cat-inner" d="M48 42 L46 25 L60 36 Z" /></g>
        <g className="cat-ear r"><path className="cat-fur" d="M119 54 L122 19 Q121 10 113 15 L87 37 Z" /><path className="cat-inner" d="M112 42 L114 25 L100 36 Z" /></g>
        <path className="cat-whiskers" d="M38 70 L13 65 M39 77 L15 81 M122 70 L147 65 M121 77 L145 81" />
        <ellipse className="cat-fur" cx="80" cy="62" rx="43" ry="33" />
        <g className="cat-face">
          {[["l", 62], ["r", 98]].map(([side, cx]) => (
            <g key={side} className={`cat-eye ${side}`}>
              <path className="cat-lid" d={`M${+cx - 11} 61 q11 8 22 0`} />
              <g className="cat-ball">
                <circle className="white" cx={cx} cy="61" r="11.5" />
                <g className="cat-pupil"><circle cx={cx} cy="61" r="7.2" /><circle className="white" cx={+cx + 2.6} cy="58.4" r="2.5" /></g>
              </g>
            </g>
          ))}
          <path className="cat-nose" d="M75.6 75 h8.8 l-4.4 5 z" />
          <path className="cat-mouth" d="M80 80 q-4.5 6 -9.5 2.6 M80 80 q4.5 6 9.5 2.6" />
        </g>
      </g>
      <path className="cat-collar" d="M56 90 Q80 106 104 90" />
      <circle className="cat-bell" cx="80" cy="102" r="6" />
    </svg>
  );
}

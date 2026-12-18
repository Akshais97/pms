// Copies the owner's finished components from Marketerp/files into portal/components/kit.
// Never edit files/ and never hand-patch the copies: change files/, then run `npm run kit:sync`.
//
// Verbatim copies: roll-label, landing motion + 3D scene + feature charts.
// Scoped CSS copies: the navigation, landing, assistant and dashboard view-transition styles get a scope
// prefix so their generic class names (.grid, .bar, .count…) can't collide with portal styles.
// Data-bound components (navigation, panel, showcase, assistant, reply) are adapted in
// components/kit/*.tsx by hand because the originals read demo data; each names its source.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(here, "..", "..", "files");
const OUT = path.resolve(here, "..", "components", "kit");
const PUB = path.resolve(here, "..", "public");
fs.mkdirSync(OUT, { recursive: true });

const header = (src) => `// Copied from Marketerp/files/${src} by scripts/sync-kit.mjs. Do not edit; change the source and re-run npm run kit:sync.\n`;
const cssHeader = (src) => `/* Copied from Marketerp/files/${src} by scripts/sync-kit.mjs (selectors scoped). Do not edit; re-run npm run kit:sync. */\n`;

function copyTs(src, dest, transform = (s) => s) {
  const text = fs.readFileSync(path.join(SRC, src), "utf8");
  const body = transform(text);
  // Keep "use client" as the first statement.
  const out = body.startsWith('"use client"') ? body.replace(/^"use client";?\n/, `"use client";\n${header(src)}`) : header(src) + body;
  fs.writeFileSync(path.join(OUT, dest), out);
}

/** Split a selector list on top-level commas (not inside :is(), :not() etc.). */
function splitSelectors(sel) {
  const out = [];
  let depth = 0, cur = "";
  for (const ch of sel) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Prefix every rule's selectors with `scope`, recursing into @media/@supports/@starting-style. */
function scopeCss(css, mapSelector) {
  css = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let i = 0, out = "";
  const readBlock = (start) => {
    let depth = 0;
    for (let j = start; j < css.length; j++) {
      if (css[j] === "{") depth++;
      else if (css[j] === "}") { depth--; if (depth === 0) return j; }
    }
    return css.length - 1;
  };
  while (i < css.length) {
    const open = css.indexOf("{", i);
    if (open < 0) break;
    const prelude = css.slice(i, open).trim();
    const close = readBlock(open);
    const inner = css.slice(open + 1, close);
    if (/^@(media|supports|starting-style)/.test(prelude)) out += `${prelude}{${scopeCss(inner, mapSelector)}}\n`;
    else if (prelude.startsWith("@")) out += `${prelude}{${inner}}\n`;
    else {
      const sels = splitSelectors(prelude).map(mapSelector).filter(Boolean);
      if (sels.length) out += `${sels.join(",")}{${inner.trim()}}\n`;
    }
    i = close + 1;
  }
  return out;
}

const KIT_VARS = `.kit-nav,.landing,.ask-dialog,.ask-launch,.kit-view{--mono:"Suisse Intl Mono",monospace;--ease:cubic-bezier(.645,.045,.355,1);--sweep:cubic-bezier(.16,1,.3,1);--fast:200ms var(--ease);--paper:#ebeff3;--ink:#191f59;--charcoal:#10121f;--pink:#ff468e;--rail:min(1040px,100% - 48px);--top:max(24px,env(safe-area-inset-top));--bar:68px;--gap:8px;--motion:cubic-bezier(.72,0,.22,1)}
@media (max-width:890px){.kit-nav,.landing,.ask-dialog,.ask-launch,.kit-view{--rail:calc(100% - 32px);--top:max(16px,env(safe-area-inset-top));--bar:60px}}
@font-face{font-family:"Suisse Intl Mono";src:url("/SuisseIntlMono-Regular.woff2") format("woff2");font-display:swap}
`;

// ---- Navigation: files/app/globals.css (nav part). `nav` becomes `.kit-nav`; page-level rules are dropped.
{
  const css = fs.readFileSync(path.join(SRC, "app/globals.css"), "utf8");
  const drop = /^(body|ul|h1|main|:root|\.destination|\.eyebrow|html)\b|^body::before/;
  const scoped = scopeCss(css, (s) => {
    if (drop.test(s) || s.startsWith("@font-face")) return null;
    if (s === "nav") return ".kit-nav";
    if (/^(\*|button|a|svg|:focus-visible)/.test(s)) return `.kit-nav ${s}`;
    return `.kit-nav ${s}`;
  });
  // Motion is shared. Workspace text, accent and surface tokens belong to the portal.
  const tokens = KIT_VARS.replaceAll(",.kit-view{", "{") +
    ".kit-view{--sweep:cubic-bezier(.16,1,.3,1);--motion:cubic-bezier(.72,0,.22,1)}\n";
  fs.writeFileSync(path.join(OUT, "nav.css"), cssHeader("app/globals.css") + tokens + scoped);
}

// ---- Landing page: files/app/landing/landing.css, scoped to `.landing`.
{
  const css = fs.readFileSync(path.join(SRC, "app/landing/landing.css"), "utf8");
  const scoped = scopeCss(css, (s) => {
    if (/^(html|body|main)\b/.test(s)) return s.replace(/body:has\(\.landing\) \.bar/, "body:has(.landing) .kit-nav .bar");
    if (s.startsWith(".landing")) return s;
    return `.landing ${s}`;
  });
  fs.writeFileSync(path.join(OUT, "landing.css"), cssHeader("app/landing/landing.css") + scoped);
}

// ---- Assistant opening and conversation animations: already uniquely named; copied as is.
{
  const css = fs.readFileSync(path.join(SRC, "app/assistant/assistant.css"), "utf8");
  fs.writeFileSync(path.join(OUT, "assistant.css"), cssHeader("app/assistant/assistant.css") + css);
}

// ---- Dashboard: only the view-transition effect (keyframes + phase rules), scoped to `.kit-view`.
{
  const css = fs.readFileSync(path.join(SRC, "app/dashboard/dashboard.css"), "utf8");
  const start = css.indexOf("/* Close the type to a hairline");
  if (start < 0) throw new Error("dashboard transition block not found in files/app/dashboard/dashboard.css");
  const block = css.slice(start);
  const scoped = scopeCss(block, (s) => {
    if (s.startsWith(".workspace-view")) return s.replace(".workspace-view", ".kit-view");
    if (s.startsWith("[data-phase")) return `.kit-view${s.replace(/^\[data-phase="(\w+)"\]/, '[data-phase="$1"]')}`;
    return `.kit-view ${s}`;
  });
  fs.writeFileSync(path.join(OUT, "transitions.css"), cssHeader("app/dashboard/dashboard.css (view transition only)") + scoped);
}

// Review board: preserve the original panel, pin and zoom styles, without the
// standalone page's body, navigation and demo reviewer overrides.
{
  const css = fs.readFileSync(path.join(SRC,"app/review/review.css"),"utf8");
  const start = css.indexOf(".rv {");
  if (start < 0) throw new Error("Review board block not found");
  fs.writeFileSync(path.join(OUT,"review.css"),cssHeader("app/review/review.css")+
    css.slice(start).replace(/main:has\(\.rv\)\{[^}]*\}/g,""));
}

// ---- Verbatim TS/TSX.
copyTs("app/roll-label.tsx", "roll-label.tsx");
copyTs("app/landing/motion.tsx", "motion.tsx");
copyTs("app/landing/scene.ts", "scene.ts");
copyTs("app/landing/charts.tsx", "charts.tsx");

// ---- Public assets the components load at runtime.
fs.mkdirSync(path.join(PUB, "scene"), { recursive: true });
for (const f of ["ABCFavorit-Light.woff2", "SuisseIntl-Regular.woff2", "SuisseIntlMono-Regular.woff2", "ribbons.webp"]) fs.copyFileSync(path.join(SRC, "public", f), path.join(PUB, f));
for (const f of fs.readdirSync(path.join(SRC, "public", "scene"))) fs.copyFileSync(path.join(SRC, "public", "scene", f), path.join(PUB, "scene", f));

console.log("kit synced from", SRC);

import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { socialInsights, type SocialChannel, type SocialCreative, type SocialMetric, type SocialReport } from "@/lib/shared/social-report";

type Text = { str: string; x: number; y: number };
const numeral = /^[+-]?(?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d+)?\s*(%|[KMB])?$/i;
const aliases: Record<string, [string, string]> = {
  "total views": ["views", "Views"], views: ["views", "Views"], impressions: ["impressions", "Impressions"],
  reach: ["reach", "Reach"], "accounts reached": ["reach", "Reach"], viewers: ["viewers", "Viewers"],
  interactions: ["interactions", "Interactions"], "total interactions": ["interactions", "Interactions"],
  "accounts engaged": ["accountsEngaged", "Accounts engaged"], "profile visit": ["profileVisits", "Profile visits"],
  "profile visits": ["profileVisits", "Profile visits"], "bio link taps": ["linkClicks", "Bio link taps"],
  "link clicks": ["linkClicks", "Link clicks"], followers: ["followers", "Followers"],
  "net followers": ["netFollowers", "Net followers"], follows: ["follows", "Follows"], unfollows: ["unfollows", "Unfollows"],
  "engagement rate": ["engagementRate", "Engagement rate"], "organic views": ["organicViews", "Organic views"],
  "paid views": ["paidViews", "Paid views"], "views from non-followers": ["nonFollowers", "Views from non-followers"],
};
const clean = (text: string) => text.replace(/[−–]/g, "-").replace(/\s+/g, " ").trim();
const label = (value: string) => clean(value).toLowerCase().replace(/:$/, "");
const read = (value: string) => {
  const match = numeral.exec(clean(value));
  if (!match) return null;
  const power = { K: 1e3, M: 1e6, B: 1e9 }[match[1]?.toUpperCase() ?? ""] ?? 1;
  const number = parseFloat(clean(value).replaceAll(",", "")) * power;
  return Number.isFinite(number) ? { value: number, unit: (match[1] === "%" ? "percent" : "count") as SocialMetric["unit"] } : null;
};

function beside(token: Text, entries: Text[]) {
  return entries.filter(item => item.x > token.x + 18 && Math.abs(item.y - token.y) <= 9 && read(item.str))
    .sort((a, b) => a.x - b.x)[0]?.str;
}

export function buildSocialReport(pages: Text[][]): SocialReport {
  const channels = new Map<string, SocialChannel>();
  const creative: SocialCreative[] = [];
  let current = "Social media";
  let period: string | undefined;

  pages.forEach((entries, index) => {
    const page = index + 1;
    const lines = entries.map(item => clean(item.str));
    const channelHeader = lines.find(str => /^(Instagram|Facebook|LinkedIn|TikTok|YouTube)(?:\s*[,|:].*)?$/i.test(str));
    if (channelHeader) {
      const name = channelHeader.split(/\s*[,|:]/)[0];
      current = ["Instagram", "Facebook", "LinkedIn", "TikTok", "YouTube"].find(item => item.toLowerCase() === name.toLowerCase()) ?? current;
    }
    const dated = lines.find(str => /^(?:Instagram, |Facebook, )?[A-Za-z]{3,9}\s+1\s+-\s+[A-Za-z]{3,9}\s+\d{1,2},\s+20\d{2}$/i.test(str));
    if (!period && dated) period = dated.replace(/^(Instagram|Facebook),\s*/i, "");
    const channel = channels.get(current) ?? { name: current, metrics: [] };
    const metrics: SocialMetric[] = [];
    function add(key: string, name: string, value?: string) {
      const numeric = value && read(value);
      if (numeric && !metrics.some(entry => entry.key === key)) metrics.push({ key, label: name, ...numeric, page });
    }

    const detail = lines.findIndex(line => /^Overview$/i.test(line));
    const lifetime = lines.join(" ").match(/lifetime metrics.*?as of (\d{1,2}\s+[a-z]{3}\s+20\d{2})/i);
    const isCreative = detail > 0 && !!lifetime;
    const namedFormat = lines.some(line => /^by post type$/i.test(line));
    const fullViews = lines.findIndex(line => /^total views$/i.test(line));
    const engaged = lines.findIndex(line => /^accounts engaged$/i.test(line));
    const briefViews = lines.some(line => /^[a-z]+ recap$/i.test(line));
    const splitViews = fullViews >= 0 && lines.some(line => /^organic$/i.test(line)) && lines.some(line => /^ads$/i.test(line));

    for (const [i, token] of entries.entries()) {
      const line = lines[i];
      const k = label(line);
      const inline = /^(.*?)(?::\s*|\s{2,})([+-]?[\d,.]+\s*(?:%|[KMB])?)$/i.exec(token.str.trim());
      const trailing = /^(total views|views|impressions|reach|interactions|profile visits|followers|engagement rate)\s+([+-]?[\d,.]+\s*(?:%|[KMB])?)$/i.exec(line);
      const pair = inline ?? trailing;
      if (pair && aliases[label(pair[1])]) add(...aliases[label(pair[1])], pair[2]);
      if (namedFormat && /^(posts|reels|stories)$/i.test(line)) add("format:" + k, line[0].toUpperCase() + k.slice(1), beside(token, entries));
      if (splitViews && k === "organic") add("organicViews", "Organic views", beside(token, entries));
      if (splitViews && k === "ads") add("paidViews", "Paid views", beside(token, entries));
      const pairLabel = aliases[k];
      if (pairLabel && !(k === "interactions" && (namedFormat || engaged >= 0))) {
        add(...pairLabel, beside(token, entries) ?? lines[i + 1]);
        // The report's large-print KPIs sit directly above their caption.
        if (k === "total views" || k === "accounts engaged" || (k === "followers" && lines.some(s => /^follower growth$/i.test(s)))) {
          const above = entries.filter(item => item.y > token.y + 12 && item.y - token.y < 125 && Math.abs(item.x - token.x) < 230 && read(item.str)).sort((a, b) => a.y - b.y)[0];
          if (above) add(...pairLabel, above.str);
        }
      }
      if (k === "profile visit") {
        const reading = entries.find(item => read(item.str) && Math.abs(item.x - token.x) < 200 && token.y - item.y > 60 && token.y - item.y < 150);
        add("profileVisits", "Profile visits", reading?.str);
      }
      if (/^[\d,]+\s+interactions$/i.test(line)) add("interactions", "Interactions", line.split(" ")[0]);
      if (/^[\d.]+% views:\s*non-followers$/i.test(line)) add("nonFollowers", "Views from non-followers", line.split(" ")[0]);
      if (briefViews && /^[+-][\d.]+% from [a-z]+$/i.test(line) && label(lines[i - 1] ?? "") === "views") add("viewsGrowth", "Monthly change in views", line.split(" ")[0]);
      if (isCreative && /^[\d,]+ from ads$/i.test(line)) add("paidViews", "Views from ads", line.split(" ")[0]);
    }

    if (isCreative) {
      const title = lines.slice(0, detail).filter(line => line !== "x").join(" ").replace(/\uFFFD/g, "–").slice(0, 220);
      if (title && metrics.length) creative.push({ channel: current, title, metrics, page, asOf: lifetime[1] });
      return;
    }
    if (briefViews) {
      channel.metrics.push(...metrics.filter(m => m.key === "viewsGrowth" && !channel.metrics.some(x => x.key === m.key)));
    } else {
      channel.metrics.push(...metrics.filter(m => !channel.metrics.some(x => x.key === m.key)));
    }
    if (channel.metrics.length) channels.set(current, channel);
  });

  const report: SocialReport = { period, channels: [...channels.values()], creative, layout: [] };
  if (socialInsights(report).length) report.layout.push("insights");
  if (report.channels.some(channel => channel.metrics.some(metric => !metric.key.startsWith("format:")))) report.layout.push("channels");
  if (report.channels.some(channel => channel.metrics.some(metric => metric.key.startsWith("format:")))) report.layout.push("formats");
  if (creative.length) report.layout.push("creative");
  return report;
}

export async function extractSocialPdf(bytes: Uint8Array) {
  const loading = getDocument({ data: Uint8Array.from(bytes), useSystemFonts: true, disableFontFace: true });
  try {
    const pdf = await loading.promise;
    if (pdf.numPages > 60) throw new Error("too_many_pages");
    const pages: Text[][] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const text = await page.getTextContent();
      pages.push(text.items.flatMap(item => "str" in item && item.str.trim() ? [{ str: item.str, x: item.transform[4], y: item.transform[5] }] : []));
      page.cleanup();
    }
    return buildSocialReport(pages);
  } finally {
    await loading.destroy();
  }
}

export type SocialMetric = { key: string; label: string; value: number; unit: "count" | "percent"; page: number };
export type SocialChannel = { name: string; metrics: SocialMetric[] };
export type SocialCreative = { channel: string; title: string; metrics: SocialMetric[]; page: number; asOf?: string };
export type SocialBlock = "insights" | "channels" | "formats" | "creative";
export type SocialReport = {
  period?: string;
  channels: SocialChannel[];
  creative: SocialCreative[];
  layout: SocialBlock[];
};
export type SocialEntry = { id: string; filename: string; createdAt: string; report: SocialReport };

export function reportNumber(value: number, unit: SocialMetric["unit"] = "count") {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value) + (unit === "percent" ? "%" : "");
}

export function socialInsights(report: SocialReport) {
  const insights: { title: string; text: string; pages: number[] }[] = [];
  const instagram = report.channels.find(channel => channel.name === "Instagram");
  const facebook = report.channels.find(channel => channel.name === "Facebook");
  const ig = (key: string) => instagram?.metrics.find(metric => metric.key === key);
  const fb = (key: string) => facebook?.metrics.find(metric => metric.key === key);
  const views = ig("views"), growth = ig("viewsGrowth"), discovery = ig("nonFollowers");
  if (views && (growth || discovery)) {
    const facts = [`Instagram recorded ${reportNumber(views.value)} views`];
    if (growth) facts.push(growth.value === 0 ? "unchanged from the previous month" : `${reportNumber(Math.abs(growth.value), "percent")} ${growth.value > 0 ? "above" : "below"} the previous month`);
    if (discovery) facts.push(`with ${reportNumber(discovery.value, "percent")} coming from non-followers`);
    insights.push({ title: "Instagram discovery", text: facts.join(", ") + ".", pages: [views.page, ...[growth, discovery].flatMap(m => m ? [m.page] : [])] });
  }
  const total = fb("views"), paid = fb("paidViews"), organic = fb("organicViews");
  if (total && paid && total.value > 0 && paid.value <= total.value) {
    insights.push({ title: paid.value / total.value > 0.5 ? "Paid drove Facebook views" : "Facebook views from ads", text: `${reportNumber(paid.value / total.value * 100, "percent")} of Facebook views came from ads${organic ? `, with ${reportNumber(organic.value)} organic views` : ""}.`, pages: [total.page, paid.page, ...(organic ? [organic.page] : [])] });
  }
  const formats = instagram?.metrics.filter(metric => metric.key.startsWith("format:")) ?? [];
  const bestFormat = [...formats].sort((a, b) => b.value - a.value)[0];
  const formatTotal = formats.reduce((sum, metric) => sum + metric.value, 0);
  if (bestFormat && formats.length > 1 && formatTotal > 0) {
    insights.push({ title: `${bestFormat.label} led the format breakdown`, text: `${reportNumber(bestFormat.value)} interactions, or ${reportNumber(bestFormat.value / formatTotal * 100, "percent")} of the interactions in the report’s format breakdown.`, pages: formats.map(metric => metric.page) });
  }
  for (const channel of [...new Set(report.creative.map(item => item.channel))]) {
    const candidates = report.creative.filter(item => item.channel === channel).flatMap(item => {
      const metric = item.metrics.find(m => m.key === "views");
      return metric ? [{ item, metric }] : [];
    }).sort((a, b) => b.metric.value - a.metric.value);
    if (candidates.length < 2) continue;
    const { item, metric } = candidates[0];
    insights.push({ title: `Top listed ${channel} creative by views`, text: `${item.title} drew ${reportNumber(metric.value)} views.`, pages: [item.page] });
  }
  return insights;
}

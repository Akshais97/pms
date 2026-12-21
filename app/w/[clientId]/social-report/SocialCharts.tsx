import { reportNumber, type SocialChannel } from "@/lib/shared/social-report";
import styles from "./charts.module.css";

function count(channel: SocialChannel, key: string) {
  return channel.metrics.find(m => m.key === key && m.unit === "count" && Number.isFinite(m.value) && m.value >= 0);
}

export function SocialCharts({ channels, source }: { channels: SocialChannel[]; source: string }) {
  const views = channels.flatMap(channel => {
    const metric = count(channel, "views");
    return metric ? [{ name: channel.name, ...metric }] : [];
  }).sort((a, b) => b.value - a.value);
  const splits = channels.flatMap(channel => {
    const paid = count(channel, "paidViews"), organic = count(channel, "organicViews");
    return paid && organic ? [{ name: channel.name, paid, organic }] : [];
  });
  if (!views.length && !splits.length) return null;
  const maximum = views[0]?.value;
  const pages = (numbers: number[]) => (
    <span className="social-sources">{[...new Set(numbers)].sort((a,b) => a-b).map(page =>
      <a key={page} href={`${source}#page=${page}`} target="_blank" rel="noreferrer" aria-label={`Source PDF page ${page}`}>p. {page}</a>
    )}</span>
  );
  return (
    <div className={styles.columns}>
      {views.length > 0 && <figure className={`card ${styles.chart}`} data-picture="" aria-label="Views by channel">
        <figcaption>Views by channel {pages(views.map(m => m.page))}</figcaption>
        <p className="small muted">Total views reported by each platform.</p>
        {views.map(({ name, value }) => (
          <div className={styles.measure} key={name}>
            <div className="spread"><span>{name}</span><strong>{reportNumber(value)}</strong></div>
            <div className={styles.track} aria-hidden="true"><span style={{ width: maximum ? `${value / maximum * 100}%` : "0%" }} /></div>
          </div>
        ))}
      </figure>}
      {splits.map(({ name, paid, organic }) => {
        const total = paid.value + organic.value;
        const share = total ? paid.value / total * 100 : null;
        return <figure key={name} className={`card ${styles.chart}`} data-picture="" aria-label={`${name} paid and organic views`}>
          <figcaption>{name} view sources {pages([paid.page, organic.page])}</figcaption>
          <p className="small muted">Paid and organic views in the selected report.</p>
          <div className={styles.outcomes}>
            {share !== null ? <div className={styles.donut}>
              <svg viewBox="0 0 100 100" aria-hidden="true">
                <circle cx="50" cy="50" r="43" />
                <circle cx="50" cy="50" r="43" pathLength="100" strokeDasharray={`${share} 100`} transform="rotate(-90 50 50)" />
              </svg>
              <span>{reportNumber(share, "percent")}<small>paid</small></span>
            </div> : <small>No views reported</small>}
            <dl>
              <div><dt>Paid</dt><dd>{reportNumber(paid.value)}</dd></div>
              <div><dt>Organic</dt><dd>{reportNumber(organic.value)}</dd></div>
            </dl>
          </div>
        </figure>;
      })}
    </div>
  );
}

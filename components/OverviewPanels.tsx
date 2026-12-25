"use client";
// Shared by the client and agency Overview. The source layout lives alongside the client page.
import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronRight, FolderOpen } from "lucide-react";
import styles from "@/app/w/[clientId]/overview/overview.module.css";

export type ProjectSummary = {
  id: string; name: string; task_total: number; task_done: number; pending_reviews: number; open_blockers: number;
  clientId?: string; client?: string; published?: boolean;
};

export function MetricStrip({ items }: { items: { label: string; value: number | string; detail: string }[] }) {
  return (
    <dl className={`metrics ${styles.metrics}`} aria-label="Workspace metrics">
      {items.map(({ label, value, detail }) => (
        <div className="stat" key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
          <dd>{detail}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Projects({ projects, href, agency = false }: { projects: ProjectSummary[]; href: string; agency?: boolean }) {
  return (
    <section className={styles.panel} aria-labelledby="pj">
      <div className={styles.heading}>
        <h2 id="pj">Projects</h2>
        <Link className="btn sm" href={href}><FolderOpen size={16} aria-hidden />All projects</Link>
      </div>
      {projects.length === 0 ? <p className={styles.note}>{agency ? "No projects yet." : "No shared projects yet."}</p> : (
        <>
          <div className={`${styles.project} ${styles.labels}`} aria-hidden>
            <span>Project</span><span>{agency ? "Tasks" : "Shared tasks"}</span><span>In review</span><span>Blockers</span>
          </div>
          {projects.map((project) => {
            const { task_done: done, task_total: total } = project;
            return (
              <Link key={project.id} className={styles.project} data-hand-link href={agency ? `/w/${project.clientId}/projects/${project.id}` : `${href}/${project.id}`}>
                <span className={styles.name}>{project.name}{agency && <small className={styles.cardMeta} style={{ display: "block" }}>{project.client}{project.published === false && " · Not shared"}</small>}</span>
                <span className={styles.progress}>
                  {total > 0 ? (
                    <>
                      <span className="pbar"><span style={{ width: `${100 * done / total}%` }} /></span>
                      <span>{done} / {total}<span className="sr-only"> {agency ? "tasks" : "shared tasks"} completed</span></span>
                    </>
                  ) : agency ? "No required tasks" : "No shared tasks"}
                </span>
                <span>{project.pending_reviews}<span className={styles.unit}> in review</span></span>
                <span>{project.open_blockers}<span className={styles.unit}> {project.open_blockers === 1 ? "blocker" : "blockers"}</span></span>
                <ChevronRight size={17} aria-hidden />
              </Link>
            );
          })}
        </>
      )}
    </section>
  );
}

export function Lane({ id, title, empty, destination, shortcut, moreLabel, children }: {
  id: string; title: string; empty: string; destination: string; shortcut: string; moreLabel: string; children: ReactNode[];
}) {
  const visible = 4;
  return (
    <section className={styles.lane} aria-labelledby={id}>
      <header className={styles.laneHeader}>
        <h2 id={id}>{title} <span className={styles.count}>{children.length}</span></h2>
        <Link className="btn sm ghost" href={destination}>{shortcut}<ChevronRight size={14} aria-hidden /></Link>
      </header>
      {children.length ? <ul className={styles.cards}>{children.slice(0, visible)}</ul> : <p className={styles.empty}>{empty}</p>}
      {children.length > visible && (
        <details className={styles.more}>
          <summary>{moreLabel} ({children.length - visible})</summary>
          <ul className={styles.cards}>{children.slice(visible)}</ul>
        </details>
      )}
    </section>
  );
}

export function WorkCard({ href, icon, title, meta, children }: {
  href: string; icon: ReactNode; title: string; meta?: ReactNode; children?: ReactNode;
}) {
  return (
    <li>
      <Link href={href} className={styles.workCard} data-hand-link>
        <span className={styles.cardIcon} aria-hidden>{icon}</span>
        <div className={styles.cardBody}>
          <strong>{title}</strong>
          {meta && <div className={styles.cardMeta}>{meta}</div>}
          {children}
        </div>
        <ChevronRight className={styles.chevron} size={16} aria-hidden />
      </Link>
    </li>
  );
}

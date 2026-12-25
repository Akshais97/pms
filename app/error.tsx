"use client";
import WorkspaceError from "./w/[clientId]/error";

/** Shown in place of a whole page, for example when the database doesn't answer while someone is signed in. */
export default function PortalError(props: { error: Error; retry: () => void }) {
  return (
    <main className="main" style={{ paddingTop: 64, maxWidth: 640 }}>
      <h1 className="title">We can&apos;t show this right now</h1>
      <p className="muted" style={{ margin: "12px 0 20px" }}>You are still signed in and nothing you saved is lost.</p>
      <WorkspaceError {...props} />
    </main>
  );
}

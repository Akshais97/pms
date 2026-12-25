"use client";
import { useEffect } from "react";

export default function WorkspaceError({ error, retry }: { error: Error; retry: () => void }) {
  // A tab opened before a rebuild can refer to a route bundle that no longer exists.
  const stale = /ChunkLoadError|loading chunk|failed to load chunk|dynamically imported module/i.test(error.name + " " + error.message);
  useEffect(() => {
    if (!stale || !navigator.onLine) return;
    try {
      const key = "portal:chunk-reload";
      if (Date.now() - Number(sessionStorage.getItem(key)) < 60000) return;
      sessionStorage.setItem(key, String(Date.now()));
    } catch { return; }
    window.location.reload();
  }, [stale]);
  return (
    <div className="alert error" role="alert">
      <div className="stack">
        <span>{stale ? "The page files could not be loaded. Reload to get the latest version." : "This page couldn’t load."}</span>
        <div className="row">
          {!stale && <button className="btn sm" onClick={() => retry()}>Try again</button>}
          <button className="btn sm" onClick={() => window.location.reload()}>Reload page</button>
        </div>
      </div>
    </div>
  );
}

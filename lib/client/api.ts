"use client";

export class ApiClientError extends Error {
  constructor(public status: number, public code: string, message: string, public fieldErrors?: Record<string, string>, public extra?: Record<string, unknown>) {
    super(message);
  }
}

let refreshing: Promise<boolean> | null = null;
export async function tryRefresh() {
  refreshing ??= fetch("/api/auth/refresh", { method: "POST" })
    .catch(() => { throw new ApiClientError(0, "offline", "We couldn't reach the server. Check your connection and try again."); })
    // Only a clear "no" ends the session. A server that is struggling leaves the person where they are.
    .then((r) => { if (r.status >= 500) throw new ApiClientError(r.status, "auth_unavailable", "Sign-in isn't answering right now. Nothing is lost. Try again in a moment."); return r.ok; })
    .finally(() => setTimeout(() => (refreshing = null), 0));
  return refreshing;
}

/** Fetch JSON from the portal API. Refreshes an expired session once; otherwise returns safe, typed errors. */
export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}, retried = false): Promise<T> {
  const { json, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(path, {
      ...rest,
      headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...(rest.headers ?? {}) },
      body: json !== undefined ? JSON.stringify(json) : rest.body,
      credentials: "same-origin",
    });
  } catch {
    throw new ApiClientError(0, "offline", "We couldn't reach the server. Check your connection and try again.");
  }
  if (res.status === 401 && !retried && !path.startsWith("/api/auth/")) {
    if (await tryRefresh()) return api<T>(path, init, true);
    if (typeof window !== "undefined") {
      const back = encodeURIComponent(window.location.pathname + window.location.search);
      window.location.assign(`/?expired=1&return=${back}`);
    }
  }
  if (!res.ok) {
    let body: { code?: string; message?: string; fieldErrors?: Record<string, string> } & Record<string, unknown> = {};
    try {
      body = await res.json();
    } catch {
      /* non-JSON error: use generic copy */
    }
    const message = typeof body.message === "string" ? body.message : res.status >= 500 ? "Something went wrong on our side. Try again in a moment." : "That didn't work. Try again.";
    throw new ApiClientError(res.status, body.code ?? "error", message, body.fieldErrors, body);
  }
  const ct = res.headers.get("content-type") ?? "";
  return (ct.includes("application/json") ? res.json() : res.text()) as Promise<T>;
}

/** A request ID that stays stable across retries of the same user intent. Call `next()` after success. */
export function newRequestId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export const errMsg = (e: unknown) => (e instanceof ApiClientError ? e.message : "Something went wrong. Try again.");

/** Upload one file through the guarded intent → content → verify flow. Returns the clean file id. */
export async function uploadFile(accountId: string, file: File, purpose: "brief" | "version" | "reference" | "brand" | "comment", type = file.type) {
  const intent = await api<{ id: string; uploadUrl: string; uploadMethod?: "PUT" | "POST" }>(`/api/portal/clients/${accountId}/uploads`, { method: "POST", json: { filename: file.name, mime: type, bytes: file.size, purpose } });
  if (intent.uploadMethod === "PUT") {
    // Straight to private storage with a one-time signed URL (hosted deployments).
    let ok = false;
    try {
      const r = await fetch(intent.uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": "application/octet-stream", "x-upsert": "false" } });
      ok = r.ok;
    } catch {
      ok = false;
    }
    if (!ok) throw new ApiClientError(503, "upload_failed", "The file didn't upload. Check your connection and try again.");
  } else {
    await api(intent.uploadUrl, { method: "POST", body: file, headers: { "Content-Type": "application/octet-stream" } });
  }
  await api(`/api/portal/clients/${accountId}/uploads/${intent.id}/complete`, { method: "POST" });
  return intent.id;
}

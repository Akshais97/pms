import "server-only";
import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";

export type FieldErrors = Record<string, string>;

/** A failure whose message is safe to show to the user. */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fieldErrors?: FieldErrors,
    public extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const notFound = () => new ApiError(404, "not_found", "We couldn't find that, or you don't have access to it.");
export const forbidden = (msg = "Your account can't do that here.") => new ApiError(403, "forbidden", msg);
export const unauthorized = () => new ApiError(401, "unauthenticated", "Your session has ended. Sign in again to continue.");
export const conflict = (msg: string, extra?: Record<string, unknown>) => new ApiError(409, "conflict", msg, undefined, extra);
export const invalid = (fieldErrors: FieldErrors, msg = "Some fields need attention.") => new ApiError(422, "invalid", msg, fieldErrors);

/** Map an error to a safe JSON response. Never leaks raw server text. */
export function errorResponse(e: unknown, requestId?: string) {
  const rid = requestId ?? randomUUID();
  if (e instanceof ApiError) {
    return NextResponse.json({ code: e.code, message: e.message, fieldErrors: e.fieldErrors, requestId: rid, ...e.extra }, { status: e.status });
  }
  const pg = e as { code?: string };
  if (pg?.code === "40001" || pg?.code === "40P01") {
    return NextResponse.json({ code: "conflict", message: "Someone else changed this at the same time. Reload and try again.", requestId: rid }, { status: 409 });
  }
  // Log a redacted category only: no message bodies, tokens or SQL.
  console.error(`[portal] unhandled error rid=${rid} category=${pg?.code ?? (e as Error)?.name ?? "unknown"}`);
  return NextResponse.json({ code: "server_error", message: "Something went wrong on our side. Try again in a moment.", requestId: rid }, { status: 500 });
}

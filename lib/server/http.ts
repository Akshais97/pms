import "server-only";
import { NextResponse, type NextRequest, after } from "next/server";
import type { z } from "zod";
import { requireUser, type SessionUser } from "./auth";
import { resolveAccount, type AccessCtx } from "./access";
import { agencyCtx, type AgencyCtx } from "./agency";
import { ApiError, errorResponse, invalid } from "./errors";
import { now } from "./clock";

type Handler<P> = (req: NextRequest, params: P) => Promise<unknown>;

function toResponse(out: unknown) {
  if (out instanceof Response) return out;
  return NextResponse.json(out ?? {}, { headers: { "Cache-Control": "no-store" } });
}

/** Same-origin check for state-changing requests (cookie auth). */
function checkOrigin(req: NextRequest) {
  if (req.method === "GET" || req.method === "HEAD") return;
  const origin = req.headers.get("origin");
  if (!origin) return; // non-browser clients (tests) send no Origin; cookies are SameSite=Lax
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    if (new URL(origin).host !== host) throw new ApiError(403, "bad_origin", "This request came from an unexpected site.");
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(403, "bad_origin", "This request came from an unexpected site.");
  }
}

export function route<P = Record<string, string>>(fn: Handler<P>) {
  return async (req: NextRequest, ctx: { params: Promise<P> }) => {
    try {
      checkOrigin(req);
      const res = toResponse(await fn(req, await ctx.params));
      const job = (await import("./services/jobs")).kickJobs();
      if (job) after(job);
      return res;
    } catch (e) {
      return errorResponse(e);
    }
  };
}

export function userRoute<P = Record<string, string>>(fn: (req: NextRequest, user: SessionUser, params: P) => Promise<unknown>) {
  return route<P>(async (req, params) => fn(req, await requireUser(), params));
}

/** Resolves the session and the `clientId` account on every request (revocation applies on the next call). */
export function accountRoute<P extends { clientId: string }>(fn: (req: NextRequest, ctx: AccessCtx, params: P) => Promise<unknown>) {
  return route<P>(async (req, params) => {
    const user = await requireUser();
    const ctx = await resolveAccount(user, params.clientId);
    return fn(req, ctx, params);
  });
}

/** Agency workspace routes read across clients. They answer 404 to client users, like any unknown address. */
export function agencyRoute<P extends Record<string, string> = Record<string, string>>(fn: (req: NextRequest, a: AgencyCtx, params: P) => Promise<unknown>) {
  return route<P>(async (req, params) => fn(req, await agencyCtx(await requireUser()), params));
}

export async function body<S extends z.ZodTypeAny>(req: NextRequest, schema: S): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw invalid({}, "The request couldn't be read. Reload and try again.");
  }
  const r = schema.safeParse(raw);
  if (!r.success) {
    const fe: Record<string, string> = {};
    for (const i of r.error.issues) {
      const k = i.path.join(".") || "_";
      if (!fe[k]) fe[k] = i.code === "unrecognized_keys" ? "Unexpected field." : i.message;
    }
    throw invalid(fe);
  }
  return r.data;
}

export const asOf = () => now().toISOString();

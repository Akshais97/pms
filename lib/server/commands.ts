import "server-only";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { one, tx } from "./db";
import { ApiError, conflict, invalid } from "./errors";
import type { AccessCtx } from "./access";

function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${stableStringify((v as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

export const payloadHash = (p: unknown) => createHash("sha256").update(stableStringify(p)).digest("hex");

const REQ_ID = /^[A-Za-z0-9_-]{8,80}$/;

/**
 * Idempotent state change. Authorisation must already have run (and is re-run by the caller on replay,
 * because the caller resolved ctx on this request). The same actor+account+command+requestId with the
 * same payload returns the stored receipt; a different payload is rejected.
 * `fn` runs inside one transaction with the receipt insert, so side effects (activity, notifications,
 * outbox rows) commit together or not at all.
 */
export async function runCommand<T extends Record<string, unknown>>(
  ctx: AccessCtx,
  command: string,
  requestId: unknown,
  payload: unknown,
  fn: (c: PoolClient) => Promise<T>,
): Promise<T & { replayed?: boolean }> {
  if (typeof requestId !== "string" || !REQ_ID.test(requestId)) throw invalid({ requestId: "A request ID is required." });
  const hash = payloadHash(payload);
  const existing = await findReceipt(ctx, command, requestId);
  if (existing) return replay(existing, hash);
  try {
    return await tx(async (c) => {
      const result = await fn(c);
      await c.query(
        `insert into portal.command_receipts(actor_id, account_id, command, request_id, payload_hash, result) values ($1,$2,$3,$4,$5,$6)`,
        [ctx.user.id, ctx.accountId, command, requestId, hash, JSON.stringify(result)],
      );
      return result;
    });
  } catch (e) {
    // A concurrent retry of the same request won: return its receipt.
    if ((e as { code?: string }).code === "23505" && (e as { constraint?: string }).constraint?.startsWith("command_receipts")) {
      const won = await findReceipt(ctx, command, requestId);
      if (won) return replay(won, hash);
    }
    throw e;
  }
}

async function findReceipt(ctx: AccessCtx, command: string, requestId: string) {
  return one<{ payload_hash: string; result: Record<string, unknown> }>(
    `select payload_hash, result from portal.command_receipts where actor_id=$1 and account_id=$2 and command=$3 and request_id=$4`,
    [ctx.user.id, ctx.accountId, command, requestId],
  );
}

function replay<T>(r: { payload_hash: string; result: Record<string, unknown> }, hash: string): T & { replayed: boolean } {
  if (r.payload_hash !== hash) throw new ApiError(409, "request_reused", "This request was already used for different details. Reload and try again.");
  return { ...(r.result as T), replayed: true };
}

/** Compare-and-set on a mutable row's revision. Locks the row for the rest of the transaction. */
export async function lockRevision(c: PoolClient, table: string, id: string, expected: unknown, msg = "This was changed by someone else. Reload to see the latest version.") {
  if (!/^portal\.[a-z_]+$/.test(table)) throw new Error("bad table");
  if (typeof expected !== "number" || !Number.isInteger(expected)) throw invalid({ expectedRevision: "The current revision is required." });
  const row = await c.query<{ revision: number }>(`select revision from ${table} where id = $1 for update`, [id]);
  if (!row.rows[0]) throw new ApiError(404, "not_found", "We couldn't find that, or you don't have access to it.");
  if (row.rows[0].revision !== expected) throw conflict(msg, { currentRevision: row.rows[0].revision });
  await c.query(`update ${table} set revision = revision + 1 where id = $1`, [id]);
  return expected + 1;
}

import { z } from "zod";
/** Field rules shared by the agency routes. */
export const rq = { requestId: z.string().min(8).max(80) };
export const rev = { expectedRevision: z.number().int() };
export const id = z.string().uuid();
export const when = z.string().max(40).refine((v) => !Number.isNaN(Date.parse(v)), "Choose a valid date and time.");
export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date.");
export const minutes = z.number().int().min(0).max(60 * 500);
export const text = (max: number) => z.string().max(max, `Keep this under ${max.toLocaleString("en")} characters.`);

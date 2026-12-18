import "server-only";
import { randomUUID } from "node:crypto";
export const newId = () => randomUUID();

import path from "node:path";
import { loadPortalEnv } from "../lib/env/load";
loadPortalEnv(path.resolve(__dirname, ".."));

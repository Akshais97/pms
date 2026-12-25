// Minimal types for the parts of `clamscan` (kylefarris/clamscan) the portal uses.
declare module "clamscan" {
  import type { Readable } from "node:stream";
  export default class NodeClam {
    init(options: Record<string, unknown>): Promise<NodeClam>;
    scanStream(stream: Readable): Promise<{ isInfected: boolean | null; viruses: string[] }>;
    getVersion(): Promise<string>;
  }
}

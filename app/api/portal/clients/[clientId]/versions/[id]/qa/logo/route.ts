import { z } from "zod";
import OpenAI from "openai";
import { accountRoute, body } from "@/lib/server/http";
import { requireAgency } from "@/lib/server/access";
import { ApiError, invalid } from "@/lib/server/errors";
import { getVersionLogoFiles } from "@/lib/server/services/reviews";
import { inspectLogo, type Picture } from "@/lib/server/services/quality-logo";
import { readObject } from "@/lib/server/storage";

export const POST = accountRoute<{ clientId: string; id: string }>(async (req, ctx, params) => {
  requireAgency(ctx);
  const { logoId } = await body(req, z.object({ logoId: z.string().uuid() }).strict());
  const model = process.env.PORTAL_QA_MODEL;
  if (!model || !process.env.OPENAI_API_KEY || process.env.PORTAL_AI_ENABLED === "false") {
    throw new ApiError(503, "logo_unavailable", "AI logo comparison is unavailable. Use the reference for a manual check.");
  }
  const files = await getVersionLogoFiles(ctx, params.id, logoId);
  const supported = ["image/png", "image/jpeg", "image/webp"];
  if (files.length > 9 || files.some(file => !supported.includes(file.verified_mime)) || files.reduce((total, f) => total + f.bytes, 0) > 16 * 1024 * 1024) {
    throw invalid({}, "Compare a PNG, JPEG or WebP logo with up to eight image slides under 16 MB total, or check this version manually.");
  }
  try {
    const pictures = await Promise.all(files.map(async (f): Promise<Picture> => ({
      name: f.filename, dataUrl: `data:${f.verified_mime};base64,${(await readObject(f.storage_key)).toString("base64")}`,
    })));
    const [logo, ...slides] = pictures;
    const ai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, maxRetries: 0 });
    return await inspectLogo({ ask: (request, options) => ai.responses.create(request, options), model, logo, slides, ms: 12000 });
  } catch {
    throw new ApiError(503, "logo_unavailable", "The logo comparison didn't finish. Try again or compare the artwork manually.");
  }
});

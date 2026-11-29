/* eslint-disable no-control-regex */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limiter.server";

const InputSchema = z.object({
  analysisId: z.string().uuid().optional(),
  documentId: z.string().uuid(),
  versionId: z.string().uuid(),
  ignoreReferences: z.boolean().optional().default(true),
});
type Ctx = { userId: string };
const STAGE_PCT: Record<string, number> = {
  extracting: 15,
  retrieving: 45,
  scoring: 75,
  rendering: 90,
};
const HEARTBEAT_MS = 30_000;
const STALE_AFTER_MS = 10 * 60 * 1000;

async function execute(
  context: Ctx,
  data: {
    analysisId: string;
    documentId: string;
    versionId: string;
    ignoreReferences?: boolean;
    attemptCount: number;
  },
) {
  const { analyzeDocument } = await import("@/lib/analysis-engine.server");
  const { extractText } = await import("@/lib/text-extract.server");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  let ownershipVerified = false;
  let heartbeat: ReturnType<typeof setInterval> | undefined;

  try {
    const { data: owned, error: ownershipError } = await supabaseAdmin
      .from("analyses")
      .select(
        "id,document_id,version_id,attempt_count,documents!inner(id,owner_id,name,doc_type,author_name,paper_title)",
      )
      .eq("id", data.analysisId)
      .eq("document_id", data.documentId)
      .eq("version_id", data.versionId)
      .eq("attempt_count", data.attemptCount)
      .eq("documents.owner_id", context.userId)
      .maybeSingle();
    if (ownershipError) throw ownershipError;
    if (!owned)
      throw new Error(
        "This analysis attempt is no longer active or does not belong to this account.",
      );
    ownershipVerified = true;

    heartbeat = setInterval(() => {
      void supabaseAdmin
        .from("analyses")
        .update({ updated_at: new Date().toISOString() })
        .eq("id", data.analysisId)
        .eq("status", "processing")
        .eq("attempt_count", data.attemptCount)
        .then(({ error }: { error: unknown }) => {
          if (error) console.warn("[Analysis] Heartbeat update failed:", error);
        });
    }, HEARTBEAT_MS);

    const doc = owned.documents as {
      id: string;
      owner_id: string;
      name: string;
      doc_type: string | null;
      author_name: string | null;
      paper_title: string | null;
    };
    const { data: version, error: versionError } = await supabaseAdmin
      .from("document_versions")
      .select("storage_path")
      .eq("id", data.versionId)
      .eq("document_id", data.documentId)
      .maybeSingle();
    if (versionError) throw versionError;
    if (!version?.storage_path) throw new Error("Stored file not found for this document version.");

    const setStage = async (stage: string) => {
      const { error } = await supabaseAdmin
        .from("analyses")
        .update({
          updated_at: new Date().toISOString(),
          results: { stage, stage_pct: STAGE_PCT[stage] ?? 0 },
        })
        .eq("id", data.analysisId)
        .eq("status", "processing")
        .eq("attempt_count", data.attemptCount);
      if (error) console.warn("[Analysis] Could not update progress:", error);
    };

    const { error: docProcessingError } = await supabaseAdmin
      .from("documents")
      .update({ status: "processing", updated_at: new Date().toISOString() })
      .eq("id", data.documentId)
      .eq("owner_id", context.userId);
    if (docProcessingError) throw docProcessingError;

    const { data: file, error: downloadError } = await supabaseAdmin.storage
      .from("documents")
      .download(version.storage_path);
    if (downloadError || !file)
      throw new Error(downloadError?.message ?? "Stored file could not be downloaded.");

    const buffer = await file.arrayBuffer();
    const { text, method } = await extractText(buffer, doc.name);
    const normalizedText = text
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/[ \t]+/g, " ")
      .replace(/\n[ \t]+/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/\uFFFD/g, " ")
      .trim();
    const extractedWords = normalizedText.match(/[\p{L}\p{N}]+/gu) ?? [];
    if (extractedWords.length < 10) {
      throw new Error(
        "Not enough readable text could be extracted. This appears to be a scanned or image-only document; OCR is required before analysis.",
      );
    }

    const result = await analyzeDocument(normalizedText, {
      extraction: method,
      docType: doc.doc_type ?? "other",
      title: doc.paper_title ?? null,
      author: doc.author_name ?? null,
      ignoreReferences: data.ignoreReferences ?? true,
      onStage: setStage,
    });

    function sanitize<T>(value: T): T {
      if (typeof value === "string")
        return value.replace(/\0/g, "").replace(/\u0000/g, "") as unknown as T;
      if (Array.isArray(value)) return value.map(sanitize) as unknown as T;
      if (value !== null && typeof value === "object") {
        const output: Record<string, unknown> = {};
        for (const [key, child] of Object.entries(value)) output[key] = sanitize(child);
        return output as T;
      }
      return value;
    }

    const { data: savedAnalysis, error: saveError } = await supabaseAdmin
      .from("analyses")
      .update({
        status: "completed",
        similarity_score: result.plagiarism.score,
        ai_score: result.ai_detection.score,
        grammar_score: result.grammar.score,
        citation_score: result.citations.score,
        results: sanitize({ ...result, stage: "completed", stage_pct: 100 }),
        error: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.analysisId)
      .eq("status", "processing")
      .eq("attempt_count", data.attemptCount)
      .select("id")
      .maybeSingle();
    if (saveError) throw saveError;
    if (!savedAnalysis)
      throw new Error("This analysis attempt expired before results could be saved.");

    const { error: documentSaveError } = await supabaseAdmin
      .from("documents")
      .update({ status: "analyzed", updated_at: new Date().toISOString() })
      .eq("id", data.documentId)
      .eq("owner_id", context.userId);
    if (documentSaveError) {
      // The analysis result is already committed. Keep it completed and log the
      // secondary document-status issue rather than falsely changing it to failed.
      console.error(
        "[Analysis] Results were saved, but the document status update failed:",
        documentSaveError,
      );
    }
    return { ok: true as const, analysisId: data.analysisId };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Analysis failed";
    console.error("[Analysis] Error analyzing document " + data.documentId + ":", message);
    if (ownershipVerified) {
      const { data: failedAnalysis, error: analysisFailureError } = await supabaseAdmin
        .from("analyses")
        .update({
          status: "failed",
          error: message.slice(0, 1000),
          results: { stage: "failed", error: message.slice(0, 1000) },
          updated_at: new Date().toISOString(),
        })
        .eq("id", data.analysisId)
        .eq("status", "processing")
        .eq("attempt_count", data.attemptCount)
        .select("id")
        .maybeSingle();
      if (analysisFailureError)
        console.error("[Analysis] Could not persist failure:", analysisFailureError);

      // Only update document state if this invocation still owned the matching
      // processing attempt. A stale invocation must not break a newer retry.
      if (failedAnalysis) {
        const { error: documentFailureError } = await supabaseAdmin
          .from("documents")
          .update({ status: "failed", updated_at: new Date().toISOString() })
          .eq("id", data.documentId)
          .eq("owner_id", context.userId);
        if (documentFailureError)
          console.error(
            "[Analysis] Could not persist document failure:",
            documentFailureError,
          );
      }
    }
    return { ok: false as const, error: message };
  } finally {
    if (heartbeat) clearInterval(heartbeat);
  }
}

/** Runs analysis in the authenticated request; uploads and re-runs use this same path. */
export const runAnalysis = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => InputSchema.parse(input))
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    const rateLimit = checkRateLimit(ctx.userId, RATE_LIMITS.ANALYSIS_RUN);
    if (!rateLimit.isAllowed) {
      return {
        ok: false as const,
        error:
          rateLimit.message ||
          "Rate limit reached. Please wait " +
            rateLimit.retryAfterSeconds +
            "s before re-analyzing.",
        retryAfter: rateLimit.retryAfterSeconds,
      };
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: ownedVersion, error: ownershipError } = await supabaseAdmin
      .from("document_versions")
      .select("id,document_id,documents!inner(owner_id)")
      .eq("id", data.versionId)
      .eq("document_id", data.documentId)
      .eq("documents.owner_id", ctx.userId)
      .maybeSingle();
    if (ownershipError) throw ownershipError;
    if (!ownedVersion)
      return {
        ok: false as const,
        error: "The requested document version does not belong to your account.",
      };

    let analysisQuery = supabaseAdmin
      .from("analyses")
      .select("id,status,attempt_count,updated_at")
      .eq("document_id", data.documentId)
      .eq("version_id", data.versionId);
    if (data.analysisId) analysisQuery = analysisQuery.eq("id", data.analysisId);
    else analysisQuery = analysisQuery.order("created_at", { ascending: false }).limit(1);
    const { data: existingAnalysis, error: analysisLookupError } =
      await analysisQuery.maybeSingle();
    if (analysisLookupError) throw analysisLookupError;
    if (data.analysisId && !existingAnalysis)
      return { ok: false as const, error: "The requested analysis was not found." };
    const processingIsStale =
      existingAnalysis?.status === "processing" &&
      Date.now() - new Date(existingAnalysis.updated_at).getTime() >= STALE_AFTER_MS;
    if (existingAnalysis?.status === "processing" && !processingIsStale) {
      return { ok: true as const, alreadyProcessing: true as const };
    }

    const attemptCount = Number(existingAnalysis?.attempt_count ?? 0) + 1;
    const analysisValues = {
      status: "processing",
      attempt_count: attemptCount,
      ignore_references: data.ignoreReferences ?? true,
      error: null,
      results: { stage: "extracting", stage_pct: STAGE_PCT.extracting },
      updated_at: new Date().toISOString(),
    };
    const claimQuery = existingAnalysis
      ? supabaseAdmin
          .from("analyses")
          .update(analysisValues)
          .eq("id", existingAnalysis.id)
          .eq("status", existingAnalysis.status)
          .eq("attempt_count", Number(existingAnalysis.attempt_count ?? 0))
      : supabaseAdmin
          .from("analyses")
          .insert({
            ...analysisValues,
            document_id: data.documentId,
            version_id: data.versionId,
          });
    const { data: claimedAnalysis, error: claimError } = await claimQuery
      .select("id,attempt_count")
      .maybeSingle();
    if (claimError) throw claimError;
    if (!claimedAnalysis)
      return { ok: true as const, alreadyProcessing: true as const };

    const result = await execute(
      { userId: ctx.userId },
      {
        analysisId: claimedAnalysis.id,
        documentId: data.documentId,
        versionId: data.versionId,
        ignoreReferences: data.ignoreReferences ?? true,
        attemptCount: Number(claimedAnalysis.attempt_count),
      },
    );
    return { ...result, analysisId: claimedAnalysis.id };
  });

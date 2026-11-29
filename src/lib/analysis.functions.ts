/* eslint-disable @typescript-eslint/no-explicit-any, no-control-regex */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limiter.server";
import { ANALYSIS_QUEUE_ENABLED } from "@/lib/analysis-queue";

const InputSchema = z.object({
  analysisId: z.string().uuid(),
  documentId: z.string().uuid(),
  versionId: z.string().uuid(),
  ignoreReferences: z.boolean().optional().default(true),
});
type Ctx = { supabase: any; userId: string };
const STAGE_PCT: Record<string, number> = {
  extracting: 15,
  retrieving: 45,
  scoring: 75,
  rendering: 90,
};
const HEARTBEAT_MS = 30_000;
const STALE_AFTER_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 3;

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
        "The analysis job is no longer owned by this worker or does not belong to this account.",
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
          if (error) console.warn("[Analysis Worker] Heartbeat update failed:", error);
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
      if (error) console.warn("[Analysis Worker] Could not update progress:", error);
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
      throw new Error("The analysis worker lease expired before results could be saved.");

    const { error: documentSaveError } = await supabaseAdmin
      .from("documents")
      .update({ status: "analyzed", updated_at: new Date().toISOString() })
      .eq("id", data.documentId)
      .eq("owner_id", context.userId);
    if (documentSaveError) {
      // The analysis result is already committed. Keep it completed and log the
      // secondary document-status issue rather than falsely changing it to failed.
      console.error(
        "[Analysis Worker] Analysis completed but document status update failed:",
        documentSaveError,
      );
    }
    return { ok: true as const, analysisId: data.analysisId };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Analysis failed";
    console.error("[Analysis Worker] Error analyzing document " + data.documentId + ":", message);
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
        console.error("[Analysis Worker] Could not persist failure:", analysisFailureError);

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
            "[Analysis Worker] Could not persist document failure:",
            documentFailureError,
          );
      }
    }
    return { ok: false as const, error: message };
  } finally {
    if (heartbeat) clearInterval(heartbeat);
  }
}

function getOwner(row: any): string | null {
  const relation = Array.isArray(row.documents) ? row.documents[0] : row.documents;
  return typeof relation?.owner_id === "string" ? relation.owner_id : null;
}

async function recoverStaleAnalyses(admin: any, userId?: string) {
  const cutoff = new Date(Date.now() - STALE_AFTER_MS).toISOString();
  let query = admin
    .from("analyses")
    .select("id,document_id,attempt_count,updated_at,documents!inner(owner_id)")
    .eq("status", "processing")
    .lt("updated_at", cutoff)
    .order("updated_at", { ascending: true })
    .limit(25);
  if (userId) query = query.eq("documents.owner_id", userId);
  const { data: staleRows, error } = await query;
  if (error) throw error;

  for (const row of staleRows ?? []) {
    const attempts = Number(row.attempt_count ?? 0);
    const exhausted = attempts >= MAX_ATTEMPTS;
    const now = new Date().toISOString();
    const message = exhausted
      ? "Analysis could not finish after three background-worker attempts. Please retry the document."
      : "The analysis worker stopped before completion. The job has been re-queued.";
    const { data: recovered, error: recoveryError } = await admin
      .from("analyses")
      .update({
        status: exhausted ? "failed" : "pending",
        error: message,
        results: exhausted
          ? { stage: "failed", error: message, attempts }
          : { stage: "queued", stage_pct: 0, retry_attempt: attempts },
        updated_at: now,
      })
      .eq("id", row.id)
      .eq("status", "processing")
      .eq("updated_at", row.updated_at)
      .select("id")
      .maybeSingle();
    if (recoveryError) throw recoveryError;
    if (!recovered) continue;

    const ownerId = getOwner(row);
    let docQuery = admin
      .from("documents")
      .update({ status: exhausted ? "failed" : "queued", updated_at: now })
      .eq("id", row.document_id);
    if (ownerId) docQuery = docQuery.eq("owner_id", ownerId);
    const { error: docError } = await docQuery;
    if (docError) console.warn("[Analysis Worker] Could not update recovered document:", docError);
  }
}

async function processNextAnalysis(userId?: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  await recoverStaleAnalyses(supabaseAdmin, userId);

  let activeQuery = supabaseAdmin
    .from("analyses")
    .select("id,updated_at,documents!inner(owner_id)")
    .eq("status", "processing")
    .order("updated_at", { ascending: true })
    .limit(1);
  if (userId) activeQuery = activeQuery.eq("documents.owner_id", userId);
  const { data: active, error: activeError } = await activeQuery;
  if (activeError) throw activeError;
  if (active?.length)
    return { started: false as const, reason: "busy" as const, activeId: active[0].id };

  let pendingQuery = supabaseAdmin
    .from("analyses")
    .select("id,document_id,version_id,ignore_references,attempt_count,documents!inner(owner_id)")
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(1);
  if (userId) pendingQuery = pendingQuery.eq("documents.owner_id", userId);
  const { data: pending, error: pendingError } = await pendingQuery;
  if (pendingError) throw pendingError;
  const next = pending?.[0];
  if (!next) return { started: false as const, reason: "empty" as const };

  const ownerId = getOwner(next);
  if (!ownerId) {
    const message = "The analysis is not linked to an owned document.";
    await supabaseAdmin
      .from("analyses")
      .update({ status: "failed", error: message, results: { stage: "failed", error: message } })
      .eq("id", next.id)
      .eq("status", "pending");
    return { started: true as const, ok: false as const, error: message };
  }

  // Compare-and-set claim. The attempt number is also a lease generation, so a
  // stale worker cannot overwrite a later retry's progress or final result.
  const { data: claimed, error: claimError } = await supabaseAdmin
    .from("analyses")
    .update({
      status: "processing",
      attempt_count: Number(next.attempt_count ?? 0) + 1,
      error: null,
      results: { stage: "extracting", stage_pct: STAGE_PCT.extracting },
      updated_at: new Date().toISOString(),
    })
    .eq("id", next.id)
    .eq("status", "pending")
    .select("id,attempt_count")
    .maybeSingle();
  if (claimError) throw claimError;
  if (!claimed) return { started: false as const, reason: "claimed" as const };

  const result = await execute(
    { supabase: null, userId: ownerId },
    {
      analysisId: next.id,
      documentId: next.document_id,
      versionId: next.version_id,
      ignoreReferences: next.ignore_references ?? true,
      attemptCount: Number(claimed.attempt_count),
    },
  );
  return { started: true as const, ...result };
}

/** Called by the authenticated-secret cron endpoint, with no browser session. */
export async function processBackgroundAnalysisQueue() {
  if (!ANALYSIS_QUEUE_ENABLED) return { started: false as const, reason: "paused" as const };
  return processNextAnalysis();
}

/** Re-analysis is enqueued for the scheduled background worker. */
export const runAnalysis = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => InputSchema.parse(input))
  .handler(async ({ data, context }) => {
    if (!ANALYSIS_QUEUE_ENABLED) {
      return { ok: false as const, error: "Analysis is temporarily paused." };
    }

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
    const { data: ownedAnalysis, error: ownershipError } = await supabaseAdmin
      .from("analyses")
      .select("id,status,documents!inner(owner_id)")
      .eq("id", data.analysisId)
      .eq("document_id", data.documentId)
      .eq("version_id", data.versionId)
      .eq("documents.owner_id", ctx.userId)
      .maybeSingle();
    if (ownershipError) throw ownershipError;
    if (!ownedAnalysis)
      return {
        ok: false as const,
        error: "The requested analysis does not belong to your account.",
      };
    if (ownedAnalysis.status === "processing") {
      return { ok: true as const, queued: false as const, alreadyProcessing: true as const };
    }

    const { data: queued, error: queueError } = await supabaseAdmin
      .from("analyses")
      .update({
        status: "pending",
        attempt_count: 0,
        ignore_references: data.ignoreReferences ?? true,
        error: null,
        results: { stage: "queued", stage_pct: 0 },
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.analysisId)
      .eq("document_id", data.documentId)
      .eq("version_id", data.versionId)
      .eq("status", ownedAnalysis.status)
      .select("id")
      .maybeSingle();
    if (queueError) throw queueError;
    if (!queued)
      return { ok: true as const, queued: false as const, alreadyProcessing: true as const };

    const { error: docError } = await supabaseAdmin
      .from("documents")
      .update({ status: "queued", updated_at: new Date().toISOString() })
      .eq("id", data.documentId)
      .eq("owner_id", ctx.userId);
    if (docError) throw docError;
    return { ok: true as const, queued: true as const, analysisId: data.analysisId };
  });

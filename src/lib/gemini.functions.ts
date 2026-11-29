import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limiter.server";

type AuthCtx = { userId: string };

/** Returns only whether the server has a Gemini key; never exposes the key itself. */
export const getGeminiConfigurationFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const { hasServerGeminiKey, DEFAULT_GEMINI_MODEL } = await import("@/lib/gemini.server");
    return { configured: hasServerGeminiKey(), model: DEFAULT_GEMINI_MODEL };
  });

const AnalysisFeedbackSchema = z.object({
  analysisId: z.string().uuid(),
  module: z.enum(["similarity", "ai_writing", "grammar", "citation", "overall_report"]),
  outcome: z.enum(["accurate", "false_positive", "missed_issue", "uncertain"]),
  allowTraining: z.boolean().default(false),
});

/**
 * Save an explicit human assessment. The server verifies analysis ownership;
 * training consent is off by default and can be revoked by updating the row.
 */
export const saveAnalysisFeedbackFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => AnalysisFeedbackSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { userId } = context as unknown as AuthCtx;
    const rl = checkRateLimit(userId, {
      maxRequests: 20,
      windowMs: 60_000,
      actionName: "Analysis Feedback",
    });
    if (!rl.isAllowed) throw new Error(rl.message ?? "Feedback rate limit exceeded.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: ownedAnalysis, error: ownershipError } = await supabaseAdmin
      .from("analyses")
      .select("id,documents!inner(owner_id)")
      .eq("id", data.analysisId)
      .eq("documents.owner_id", userId)
      .maybeSingle();

    if (ownershipError) throw ownershipError;
    if (!ownedAnalysis) throw new Error("The requested analysis was not found in your account.");

    const { error: saveError } = await supabaseAdmin.from("analysis_feedback").upsert(
      {
        analysis_id: data.analysisId,
        user_id: userId,
        module: data.module,
        outcome: data.outcome,
        allow_training: data.allowTraining,
        review_status: "pending",
      },
      { onConflict: "analysis_id,user_id,module" },
    );
    if (saveError) throw saveError;

    return { saved: true as const, allowTraining: data.allowTraining };
  });

const ImprovePaperSchema = z.object({
  documentName: z.string().min(1).max(255),
  similarityScore: z.number().min(0).max(100),
  text: z.string().min(20, "Document text is too short to analyze.").max(120000),
  matches: z
    .array(
      z.object({
        source: z.string().max(300),
        similarity: z.number().min(0).max(100),
        snippet: z.string().max(2000).optional(),
        url: z.string().max(1000).optional(),
      }),
    )
    .max(25)
    .default([]),
  model: z.string().max(64).optional(),
});

export const getPaperImprovementsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => ImprovePaperSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { userId } = context as unknown as AuthCtx;
    const rl = checkRateLimit(userId, RATE_LIMITS.GEMINI_AI);
    if (!rl.isAllowed) throw new Error(rl.message ?? "Rate limit exceeded.");

    const { generateImprovementSuggestions } = await import("@/lib/gemini.server");
    return generateImprovementSuggestions(
      {
        documentName: data.documentName,
        similarityScore: data.similarityScore,
        text: data.text,
        matches: data.matches,
      },
      { model: data.model },
    );
  });

const HumanizeSchema = z.object({
  text: z.string().min(15, "Please provide at least 15 characters to humanize.").max(60000),
  tone: z.enum(["academic", "natural", "concise", "conversational"]).default("academic"),
  intensity: z.enum(["light", "balanced", "deep"]).default("balanced"),
  preserveCitations: z.boolean().default(true),
  model: z.string().max(64).optional(),
});

export const humanizeTextFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => HumanizeSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { userId } = context as unknown as AuthCtx;
    const rl = checkRateLimit(userId, RATE_LIMITS.GEMINI_AI);
    if (!rl.isAllowed) throw new Error(rl.message ?? "Rate limit exceeded.");

    const { humanizeText } = await import("@/lib/gemini.server");
    return humanizeText(
      {
        text: data.text,
        tone: data.tone,
        intensity: data.intensity,
        preserveCitations: data.preserveCitations,
      },
      { model: data.model },
    );
  });

const FindReferencesSchema = z.object({
  textOrQuery: z
    .string()
    .min(10, "Please enter a topic, claim, or passage (min 10 chars).")
    .max(15000),
  citationStyle: z.enum(["APA", "MLA", "IEEE", "Chicago", "BibTeX"]).default("APA"),
  count: z.number().int().min(3).max(10).default(5),
  model: z.string().max(64).optional(),
});

export const findReferencesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => FindReferencesSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { userId } = context as unknown as AuthCtx;
    const rl = checkRateLimit(userId, RATE_LIMITS.GEMINI_AI);
    if (!rl.isAllowed) throw new Error(rl.message ?? "Rate limit exceeded.");

    const { findReferences } = await import("@/lib/gemini.server");
    return findReferences(
      {
        textOrQuery: data.textOrQuery,
        citationStyle: data.citationStyle,
        count: data.count,
      },
      { model: data.model },
    );
  });

const ReportSummarySchema = z.object({
  analysisId: z.string().uuid(),
  model: z.string().max(64).optional(),
});

export const generateReportSummaryFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => ReportSummarySchema.parse(input))
  .handler(async ({ data, context }) => {
    const { userId } = context as unknown as AuthCtx;
    const rl = checkRateLimit(userId, RATE_LIMITS.GEMINI_AI);
    if (!rl.isAllowed) throw new Error(rl.message ?? "Rate limit exceeded.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row, error } = await supabaseAdmin
      .from("analyses")
      .select(
        "id,document_id,similarity_score,ai_score,grammar_score,citation_score,results,documents!inner(owner_id,name,paper_title)",
      )
      .eq("id", data.analysisId)
      .eq("documents.owner_id", userId)
      .maybeSingle();

    if (error) throw error;
    if (!row) throw new Error("The requested report was not found in your account.");

    type StoredMatch = {
      source?: string;
      url?: string;
      similarity?: number;
      snippet?: string;
      matched_snippet?: string;
    };
    type StoredGrammarIssue = {
      type?: string;
      severity?: string;
      text?: string;
      suggestion?: string;
      message?: string;
    };
    type StoredResults = {
      document_text?: string;
      text_excerpt?: string;
      plagiarism?: { score?: number; matches?: StoredMatch[] };
      ai_detection?: { score?: number; confidence?: string; reasoning?: string };
      grammar?: { score?: number; issues?: StoredGrammarIssue[] };
      citations?: {
        score?: number | null;
        status?: string;
        total?: number;
        verified?: number;
        issues?: string[];
      };
    };
    const results = (row.results ?? {}) as StoredResults;
    const document = row.documents as unknown as {
      owner_id: string;
      name: string;
      paper_title: string | null;
    };
    const citationStatus =
      results.citations?.status === "complete" ||
      results.citations?.status === "partial" ||
      results.citations?.status === "unavailable" ||
      results.citations?.status === "no_references"
        ? results.citations.status
        : (results.citations?.total ?? 0) === 0
          ? "no_references"
          : "partial";
    const matches = (results.plagiarism?.matches ?? []).slice(0, 12);
    const grammarIssues = (results.grammar?.issues ?? []).slice(0, 20);
    const aiConfidence =
      results.ai_detection?.confidence === "high" ||
      results.ai_detection?.confidence === "medium"
        ? results.ai_detection.confidence
        : "low";

    const { generateReportSummary } = await import("@/lib/gemini.server");
    return generateReportSummary(
      {
        documentName: document.paper_title || document.name,
        similarity: Number(row.similarity_score ?? results.plagiarism?.score ?? 0),
        aiScore: Number(row.ai_score ?? results.ai_detection?.score ?? 0),
        grammarScore: Number(row.grammar_score ?? results.grammar?.score ?? 0),
        citationScore:
          citationStatus === "complete" &&
          (row.citation_score != null || results.citations?.score != null)
            ? Number(row.citation_score ?? results.citations?.score)
            : null,
        citationStatus,
        aiConfidence,
        aiReasoning: String(results.ai_detection?.reasoning ?? ""),
        matchesCount: matches.length,
        matchedSources: matches.map((match) => ({
          source: String(match.source ?? "Unknown source"),
          url: match.url,
          overlap: Number(match.similarity ?? 0),
          submissionPassage: match.snippet,
          sourcePassage: match.matched_snippet,
        })),
        grammarIssues: grammarIssues.map((issue) => ({
          type: String(issue.type ?? "Language"),
          severity: String(issue.severity ?? "medium"),
          passage: String(issue.text ?? ""),
          suggestion: String(issue.suggestion ?? ""),
          message: String(issue.message ?? ""),
        })),
        citationWarnings: (results.citations?.issues ?? []).slice(0, 20),
        textExcerpt: String(results.document_text ?? results.text_excerpt ?? "").slice(0, 3500),
      },
      { model: data.model },
    );
  });

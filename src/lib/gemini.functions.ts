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

const ImprovePaperSchema = z.object({
  documentName: z.string().min(1).max(255),
  similarityScore: z.number().min(0).max(100),
  text: z.string().min(20, "Document text is too short to analyze.").max(30000),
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
  text: z.string().min(15, "Please provide at least 15 characters to humanize.").max(30000),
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
  documentName: z.string().min(1).max(255),
  similarity: z.number().min(0).max(100),
  aiScore: z.number().min(0).max(100),
  grammarScore: z.number().min(0).max(100),
  citationScore: z.number().min(0).max(100).nullable().default(null),
  citationStatus: z.enum(["complete", "partial", "unavailable", "no_references"]).default("no_references"),
  aiConfidence: z.enum(["low", "medium", "high"]).default("low"),
  aiReasoning: z.string().max(1500).default(""),
  matchesCount: z.number().int().min(0).max(10000),
  matchedSources: z.array(z.object({
    source: z.string().max(300),
    url: z.string().max(1000).optional(),
    overlap: z.number().min(0).max(100),
    submissionPassage: z.string().max(1000).optional(),
    sourcePassage: z.string().max(1000).optional(),
  })).max(12).default([]),
  grammarIssues: z.array(z.object({
    type: z.string().max(100),
    severity: z.string().max(30),
    passage: z.string().max(500),
    suggestion: z.string().max(500),
    message: z.string().max(500).optional(),
  })).max(20).default([]),
  citationWarnings: z.array(z.string().max(500)).max(20).default([]),
  textExcerpt: z.string().max(25000),
  model: z.string().max(64).optional(),
});

export const generateReportSummaryFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => ReportSummarySchema.parse(input))
  .handler(async ({ data, context }) => {
    const { userId } = context as unknown as AuthCtx;
    const rl = checkRateLimit(userId, RATE_LIMITS.GEMINI_AI);
    if (!rl.isAllowed) throw new Error(rl.message ?? "Rate limit exceeded.");

    const { generateReportSummary } = await import("@/lib/gemini.server");
    return generateReportSummary(
      {
        documentName: data.documentName,
        similarity: data.similarity,
        aiScore: data.aiScore,
        grammarScore: data.grammarScore,
        citationScore: data.citationScore,
        citationStatus: data.citationStatus,
        aiConfidence: data.aiConfidence,
        aiReasoning: data.aiReasoning,
        matchesCount: data.matchesCount,
        matchedSources: data.matchedSources,
        grammarIssues: data.grammarIssues,
        citationWarnings: data.citationWarnings,
        textExcerpt: data.textExcerpt,
      },
      { model: data.model },
    );
  });

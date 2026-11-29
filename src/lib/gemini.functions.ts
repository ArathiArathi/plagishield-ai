import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limiter.server";

type AuthCtx = { userId: string };

const GeminiOptsSchema = z.object({
  apiKey: z.string().optional(),
  model: z.string().optional(),
});

export const getGeminiStatusFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => z.object({}).optional().parse(input))
  .handler(async () => {
    const { hasServerGeminiKey, DEFAULT_GEMINI_MODEL } = await import("@/lib/gemini.server");
    return {
      serverKeyConfigured: hasServerGeminiKey(),
      defaultModel: DEFAULT_GEMINI_MODEL,
    };
  });

export const testGeminiConnectionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => GeminiOptsSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { userId } = context as unknown as AuthCtx;
    const rl = checkRateLimit(userId, RATE_LIMITS.QUEUE_PROCESS);
    if (!rl.isAllowed) throw new Error(rl.message ?? "Rate limit exceeded.");

    const { testGeminiConnection } = await import("@/lib/gemini.server");
    return testGeminiConnection({ apiKey: data.apiKey, model: data.model });
  });

const ImprovePaperSchema = z.object({
  documentName: z.string().min(1),
  similarityScore: z.number().min(0).max(100),
  text: z.string().min(20, "Document text is too short to analyze."),
  matches: z
    .array(
      z.object({
        source: z.string(),
        similarity: z.number(),
        snippet: z.string().optional(),
        url: z.string().optional(),
      }),
    )
    .default([]),
  apiKey: z.string().optional(),
  model: z.string().optional(),
});

export const getPaperImprovementsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => ImprovePaperSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { userId } = context as unknown as AuthCtx;
    const rl = checkRateLimit(userId, RATE_LIMITS.ANALYSIS_RUN);
    if (!rl.isAllowed) throw new Error(rl.message ?? "Rate limit exceeded.");

    const { generateImprovementSuggestions } = await import("@/lib/gemini.server");
    return generateImprovementSuggestions(
      {
        documentName: data.documentName,
        similarityScore: data.similarityScore,
        text: data.text,
        matches: data.matches,
      },
      { apiKey: data.apiKey, model: data.model },
    );
  });

const HumanizeSchema = z.object({
  text: z.string().min(15, "Please provide at least 15 characters to humanize."),
  tone: z.enum(["academic", "natural", "concise", "conversational"]).default("academic"),
  intensity: z.enum(["light", "balanced", "deep"]).default("balanced"),
  preserveCitations: z.boolean().default(true),
  apiKey: z.string().optional(),
  model: z.string().optional(),
});

export const humanizeTextFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => HumanizeSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { userId } = context as unknown as AuthCtx;
    const rl = checkRateLimit(userId, RATE_LIMITS.ANALYSIS_RUN);
    if (!rl.isAllowed) throw new Error(rl.message ?? "Rate limit exceeded.");

    const { humanizeText } = await import("@/lib/gemini.server");
    return humanizeText(
      {
        text: data.text,
        tone: data.tone,
        intensity: data.intensity,
        preserveCitations: data.preserveCitations,
      },
      { apiKey: data.apiKey, model: data.model },
    );
  });

const FindReferencesSchema = z.object({
  textOrQuery: z.string().min(10, "Please enter a topic, claim, or passage (min 10 chars)."),
  citationStyle: z.enum(["APA", "MLA", "IEEE", "Chicago", "BibTeX"]).default("APA"),
  count: z.number().int().min(3).max(10).default(5),
  apiKey: z.string().optional(),
  model: z.string().optional(),
});

export const findReferencesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => FindReferencesSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { userId } = context as unknown as AuthCtx;
    const rl = checkRateLimit(userId, RATE_LIMITS.ANALYSIS_RUN);
    if (!rl.isAllowed) throw new Error(rl.message ?? "Rate limit exceeded.");

    const { findReferences } = await import("@/lib/gemini.server");
    return findReferences(
      {
        textOrQuery: data.textOrQuery,
        citationStyle: data.citationStyle,
        count: data.count,
      },
      { apiKey: data.apiKey, model: data.model },
    );
  });

const ReportSummarySchema = z.object({
  documentName: z.string().min(1),
  similarity: z.number(),
  aiScore: z.number(),
  grammarScore: z.number(),
  citationScore: z.number(),
  matchesCount: z.number(),
  textExcerpt: z.string(),
  apiKey: z.string().optional(),
  model: z.string().optional(),
});

export const generateReportSummaryFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => ReportSummarySchema.parse(input))
  .handler(async ({ data, context }) => {
    const { userId } = context as unknown as AuthCtx;
    const rl = checkRateLimit(userId, RATE_LIMITS.QUEUE_PROCESS);
    if (!rl.isAllowed) throw new Error(rl.message ?? "Rate limit exceeded.");

    const { generateReportSummary } = await import("@/lib/gemini.server");
    return generateReportSummary(
      {
        documentName: data.documentName,
        similarity: data.similarity,
        aiScore: data.aiScore,
        grammarScore: data.grammarScore,
        citationScore: data.citationScore,
        matchesCount: data.matchesCount,
        textExcerpt: data.textExcerpt,
      },
      { apiKey: data.apiKey, model: data.model },
    );
  });

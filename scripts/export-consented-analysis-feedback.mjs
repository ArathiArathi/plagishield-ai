#!/usr/bin/env node
/**
 * Export human-labelled, explicitly consented, admin-approved analysis feedback
 * into Vertex AI Gemini supervised-tuning JSONL files.
 *
 * Required:
 *   SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 *   AI_TRAINING_EXPORT_REVIEWED=true
 *
 * This script does NOT start a tuning job or deploy a model. It only creates
 * candidate train/validation files for human review.
 */
import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const supabaseUrl = process.env.SUPABASE_URL?.trim();
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

if (!supabaseUrl || !serviceRoleKey) {
  throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment.");
}
if (process.env.AI_TRAINING_EXPORT_REVIEWED !== "true") {
  throw new Error(
    "Export blocked. Review consent, data rights, and labels first, then set AI_TRAINING_EXPORT_REVIEWED=true.",
  );
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const pageSize = 500;
const approvedOutcomes = new Set(["accurate", "false_positive", "missed_issue"]);
const rows = [];

for (let offset = 0; ; offset += pageSize) {
  const { data, error } = await supabase
    .from("analysis_feedback")
    .select(
      "id,analysis_id,module,outcome,review_status,created_at,analyses!inner(id,document_id,results,documents!inner(name,paper_title,doc_type))",
    )
    .eq("allow_training", true)
    .eq("review_status", "approved")
    .neq("outcome", "uncertain")
    .order("created_at", { ascending: true })
    .range(offset, offset + pageSize - 1);

  if (error) throw new Error(`Could not read approved feedback: ${error.message}`);
  rows.push(...(data ?? []));
  if (!data || data.length < pageSize) break;
}

function asRecord(value) {
  if (Array.isArray(value)) return value[0] ?? {};
  return value && typeof value === "object" ? value : {};
}

function redactSensitiveText(value) {
  return String(value ?? "")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[REDACTED_EMAIL]")
    .replace(/\b(?:\+?\d[\d .()\-]{7,}\d)\b/g, "[REDACTED_PHONE]")
    .replace(/https?:\/\/[^\s)\]}]+/gi, "[REDACTED_URL]")
    .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/gi, "[REDACTED_ID]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1800);
}

function evidenceFor(module, results) {
  switch (module) {
    case "similarity":
      return {
        score: results.plagiarism?.score,
        matchedWords: results.plagiarism?.matched_words,
        eligibleWords: results.plagiarism?.eligible_words,
        sources: (results.plagiarism?.matches ?? []).slice(0, 5).map((match) => ({
          source: redactSensitiveText(match.source),
          similarity: match.similarity,
          submissionPassage: redactSensitiveText(match.snippet),
          sourcePassage: redactSensitiveText(match.matched_snippet),
        })),
      };
    case "ai_writing":
      return {
        score: results.ai_detection?.score,
        confidence: results.ai_detection?.confidence,
        reasoning: redactSensitiveText(results.ai_detection?.reasoning),
        flaggedPassages: (results.ai_detection?.highlights ?? []).slice(0, 5).map((item) => ({
          text: redactSensitiveText(item.text ?? item.snippet),
          reason: redactSensitiveText(item.reason ?? item.description),
        })),
      };
    case "grammar":
      return {
        score: results.grammar?.score,
        issues: (results.grammar?.issues ?? []).slice(0, 10).map((item) => ({
          type: redactSensitiveText(item.type),
          severity: item.severity,
          passage: redactSensitiveText(item.text),
          suggestion: redactSensitiveText(item.suggestion),
        })),
      };
    case "citation":
      return {
        status: results.citations?.status,
        score: results.citations?.score,
        total: results.citations?.total,
        verified: results.citations?.verified,
        warnings: (results.citations?.issues ?? []).slice(0, 10).map(redactSensitiveText),
      };
    default:
      return {
        similarityScore: results.plagiarism?.score,
        aiWritingSignal: results.ai_detection?.score,
        grammarScore: results.grammar?.score,
        citationStatus: results.citations?.status,
        citationScore: results.citations?.score,
        matchCount: results.plagiarism?.matches?.length ?? 0,
        grammarIssueCount: results.grammar?.issues?.length ?? 0,
        citationWarningCount: results.citations?.issues?.length ?? 0,
        excerpt: redactSensitiveText(results.document_text ?? results.text_excerpt),
      };
  }
}

const systemInstruction = {
  role: "system",
  parts: [{
    text:
      "You are an academic-integrity analysis quality evaluator. You classify whether the supplied module evidence was assessed accurately by the human reviewer. " +
      "Use only the supplied evidence. Do not infer authorship, misconduct, identity, or intent. " +
      "Return exactly one JSON object with module and humanAssessment.",
  }],
};

const samples = [];
for (const row of rows) {
  if (!approvedOutcomes.has(row.outcome)) continue;
  const analysis = asRecord(row.analyses);
  const document = asRecord(analysis.documents);
  const results = asRecord(analysis.results);
  const excerpt = redactSensitiveText(results.document_text ?? results.text_excerpt);
  const input = {
    task: "Classify the quality of this module's system assessment using the human-reviewed label space.",
    module: row.module,
    documentType: redactSensitiveText(document.doc_type),
    evidence: evidenceFor(row.module, results),
    submissionExcerpt: excerpt.slice(0, 1200),
    allowedLabels: ["accurate", "false_positive", "missed_issue"],
  };
  const output = {
    module: row.module,
    humanAssessment: row.outcome,
  };
  // Keep repeated analyses of the same source document in one partition to
  // avoid leakage between training and validation sets.
  const splitKey = String(analysis.document_id ?? row.analysis_id);
  const bucket = createHash("sha256").update(splitKey).digest()[0] % 5;
  samples.push({
    bucket,
    line: JSON.stringify({
      systemInstruction,
      contents: [
        { role: "user", parts: [{ text: JSON.stringify(input) }] },
        { role: "model", parts: [{ text: JSON.stringify(output) }] },
      ],
    }),
  });
}

const train = samples.filter((sample) => sample.bucket !== 0).map((sample) => sample.line);
const validation = samples.filter((sample) => sample.bucket === 0).map((sample) => sample.line);
const ready = train.length >= 100 && validation.length >= 20;

const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const outputDir = path.resolve(
  process.env.AI_TRAINING_EXPORT_DIR || path.join("training-exports", timestamp),
);
await mkdir(outputDir, { recursive: true });
await writeFile(path.join(outputDir, "train.jsonl"), train.join("\n") + (train.length ? "\n" : ""));
await writeFile(
  path.join(outputDir, "validation.jsonl"),
  validation.join("\n") + (validation.length ? "\n" : ""),
);
const manifest = {
  task: "analysis-quality-labeler",
  generatedAt: new Date().toISOString(),
  feedbackRowsRead: rows.length,
  eligibleLabelCount: samples.length,
  trainingExamples: train.length,
  validationExamples: validation.length,
  excludedUncertainOrUnsupportedLabels: rows.length - samples.length,
  minimumsMet: ready,
  releaseGate:
    "Do not start tuning until a domain expert reviews every label, checks the redacted samples, confirms consent and data rights, and evaluates a candidate model on a separate holdout set.",
  note:
    "This dataset tunes a human-feedback quality classifier only. It does not train the similarity engine, create a Turnitin/Drillbit-sized corpus, or automatically change the production model.",
};
await writeFile(path.join(outputDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

process.stdout.write(JSON.stringify({ outputDir, ...manifest }, null, 2) + "\n");
if (!ready) {
  process.stderr.write(
    "Not enough approved labelled examples yet. Target at least 100 training examples and 20 validation examples before requesting a tuning run.\n",
  );
  process.exitCode = 2;
}

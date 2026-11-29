import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  Bot,
  Download,
  FileBarChart,
  FileSearch,
  FileStack,
  Loader2,
  Quote,
  Sparkles,
  SpellCheck,
} from "lucide-react";
import { toast } from "sonner";
import type { ReportInput, ReportKind } from "@/lib/report-pdf";
import { generateReportSummaryFn, saveAnalysisFeedbackFn } from "@/lib/gemini.functions";
import { useGeminiSettings } from "@/hooks/use-gemini-settings";

import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceData } from "@/hooks/use-workspace-data";
import { HighlightedDocument } from "@/components/analysis/HighlightedDocument";
import { IssueList } from "@/components/analysis/IssueList";
import {
  resolvePercentScore,
  resolveSimilarityScore,
  resolveWordCount,
  SIMILARITY_BASIS_LABEL,
  type CompositionSlice,
  type Highlight,
  type IssueItem,
} from "@/components/analysis/analysis-shared";

export const Route = createFileRoute("/reports")({
  head: () => ({
    meta: [
      { title: "Reports — PlagiShield AI" },
      {
        name: "description",
        content: "Generate and export integrity reports from real document analysis results.",
      },
      { property: "og:title", content: "Reports — PlagiShield AI" },
      {
        property: "og:description",
        content: "Generate and export integrity reports from real document analysis results.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  validateSearch: (search: Record<string, unknown>) => ({
    doc: typeof search.doc === "string" ? search.doc : undefined,
  }),
  component: ReportsPage,
});

type Results = {
  text_excerpt?: string;
  document_text?: string;
  meta?: {
    engine_version?: string;
    extraction?: string;
    words?: number;
    sentences?: number;
    sources_queried?: number;
    checked_at?: string;
    truncated?: boolean;
    character_limit?: number;
  };
  plagiarism?: {
    score?: number;
    matched_words?: number;
    eligible_words?: number;
    excluded_words?: number;
    matches?: Array<{
      source?: string;
      url?: string;
      similarity?: number;
      snippet?: string;
      matched_snippet?: string;
      type?: string;
      provider?: string;
      matched_words?: number;
      match_count?: number;
      domain?: string;
    }>;
    highlights?: Highlight[];
    source_coverage?: {
      sources_retrieved?: number;
      providers?: string[];
      matching_method?: string;
      limitation?: string;
    };
  };
  ai_detection?: {
    score?: number;
    confidence?: string;
    reasoning?: string;
    highlights?: Highlight[];
  };
  grammar?: {
    score?: number;
    issues?: Array<{
      type?: string;
      severity?: string;
      text?: string;
      suggestion?: string;
      message?: string;
    }>;
    highlights?: Highlight[];
  };
  citations?: {
    score?: number | null;
    status?: "complete" | "partial" | "unavailable" | "no_references";
    total?: number;
    verified?: number;
    issues?: string[];
  };
  composition?: CompositionSlice[];
  issues?: IssueItem[];
};

function ReportsPage() {
  const { doc } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data, isLoading } = useWorkspaceData();
  const { settings, geminiRequestOpts, isLoading: geminiStatusLoading } = useGeminiSettings();
  const generateAiSummary = useServerFn(generateReportSummaryFn);
  const saveFeedback = useServerFn(saveAnalysisFeedbackFn);
  const [aiDownloading, setAiDownloading] = useState(false);
  const [feedbackModule, setFeedbackModule] = useState<
    "similarity" | "ai_writing" | "grammar" | "citation" | "overall_report"
  >("overall_report");
  const [feedbackOutcome, setFeedbackOutcome] = useState<
    "accurate" | "false_positive" | "missed_issue" | "uncertain"
  >("accurate");
  const [allowTraining, setAllowTraining] = useState(false);
  const [feedbackSaving, setFeedbackSaving] = useState(false);
  const [feedbackSaved, setFeedbackSaved] = useState(false);

  const analyses = (data?.analyses ?? []).filter((a) => a.status === "completed");
  const reportable = (data?.documents ?? []).filter((d) =>
    analyses.some((a) => a.document_id === d.id),
  );
  const selected = reportable.find((d) => d.id === doc) ?? reportable[0];
  const analysis = analyses.find((a) => a.document_id === selected?.id);
  const results = (analysis?.results ?? {}) as Results;

  if (isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Reports"
          description="Professional, exportable summaries of every analysis."
        />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  if (!selected || !analysis) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Reports"
          description="Professional, exportable summaries of every analysis."
        />
        <Card className="p-10 text-center">
          <FileBarChart className="mx-auto h-6 w-6 text-muted-foreground" />
          <h3 className="mt-3 text-base font-semibold text-foreground">No reports yet</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Reports are generated automatically once a document has been analyzed.
          </p>
          <Button asChild size="sm" className="mt-4">
            <Link to="/documents">Upload a document</Link>
          </Button>
        </Card>
      </div>
    );
  }

  const similarityResolution = resolveSimilarityScore({
    matchedWords: results.plagiarism?.matched_words,
    eligibleWords: results.plagiarism?.eligible_words,
    nestedScore: results.plagiarism?.score,
    storedScore: analysis.similarity_score,
  });
  const similarity = similarityResolution.percent;
  const matchedWordCount = resolveWordCount(results.plagiarism?.matched_words);
  const eligibleWordCount = resolveWordCount(results.plagiarism?.eligible_words);
  const similarityCountSummary =
    eligibleWordCount === 0
      ? "No eligible compared words were available for a similarity score."
      : matchedWordCount === null
        ? "Matched-word counts are unavailable."
        : `It matched ${matchedWordCount.toLocaleString()} words in the compared text.`;
  const ai = resolvePercentScore(analysis.ai_score ?? results.ai_detection?.score);
  const grammar = resolvePercentScore(analysis.grammar_score ?? results.grammar?.score);
  const citation =
    results.citations?.status && results.citations.status !== "complete"
      ? null
      : results.citations?.status === "complete"
        ? (() => {
            const score = analysis.citation_score ?? results.citations?.score;
            return resolvePercentScore(score);
          })()
        : null;
  const matches = results.plagiarism?.matches ?? [];
  const grammarIssues = results.grammar?.issues ?? [];
  const citationIssues = results.citations?.issues ?? [];

  const engineIssues = results.issues ?? [];
  const allHighlights: Highlight[] = [
    ...(results.plagiarism?.highlights ?? []),
    ...(results.ai_detection?.highlights ?? []),
    ...(results.grammar?.highlights ?? []),
  ];

  const reportTextSample = results.document_text || results.text_excerpt || "";
  const hasCorruptedCid =
    reportTextSample.length >= 15 &&
    (reportTextSample.match(/\b[ĉĻ][\p{L}\p{N}]\b/gu) ?? []).length >= 2;

  const reportInput: ReportInput = {
    documentName: selected.name,
    fileType: selected.file_type,
    version: selected.latest_version,
    analysisId: analysis.id,
    generatedAt: results.meta?.checked_at
      ? new Date(results.meta.checked_at).toLocaleString()
      : new Date(analysis.updated_at ?? analysis.created_at).toLocaleString(),
    docType: selected.doc_type,
    authorName: selected.author_name,
    paperTitle: selected.paper_title,
    similarity,
    similarityBasis: similarityResolution.basis,
    ai,
    grammar,
    citation,
    results: results as ReportInput["results"],
  };

  const bundle: Array<{
    kind: ReportKind;
    title: string;
    desc: string;
    icon: typeof FileSearch;
    metric: string;
    colorClass: string;
    badgeClass: string;
  }> = [
    {
      kind: "similarity",
      title: "Similarity Report",
      desc: `Matched sources, overlap index and per-source match table (${matches.length} source${matches.length === 1 ? "" : "s"}).`,
      icon: FileSearch,
      metric: similarity === null ? "Similarity unavailable" : `${similarity}% similarity`,
      colorClass: "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20",
      badgeClass:
        similarity === null
          ? "text-muted-foreground bg-muted border-border"
          : similarity < 15
          ? "text-emerald-600 dark:text-emerald-400 bg-emerald-500/15 border-emerald-500/30"
          : similarity <= 30
            ? "text-amber-600 dark:text-amber-400 bg-amber-500/15 border-amber-500/30"
            : "text-red-600 dark:text-red-400 bg-red-500/15 border-red-500/30",
    },
    {
      kind: "ai",
      title: "Writing-pattern Review",
      desc: "Experimental style signals for cautious human review; not an authorship verdict.",
      icon: Bot,
      metric:
        ai === null
          ? "Score unavailable"
          : `${results.ai_detection?.highlights?.length ?? 0} passages`,
      colorClass: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20",
      badgeClass: "text-amber-600 dark:text-amber-400 bg-amber-500/15 border-amber-500/30",
    },
    {
      kind: "grammar",
      title: "Grammar & Language Report",
      desc: `Corrections returned by the enabled grammar checker (${grammarIssues.length} issues).`,
      icon: SpellCheck,
      metric: grammar === null ? "Score unavailable" : `${grammarIssues.length} issues`,
      colorClass: "bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20",
      badgeClass: "text-sky-600 dark:text-sky-400 bg-sky-500/15 border-sky-500/30",
    },
    {
      kind: "citation",
      title: "Reference Lookup Report",
      desc: `Reference-title lookups and warnings from connected scholarly indexes (${citationIssues.length}).`,
      icon: Quote,
      metric:
        results.citations?.status === "unavailable" ||
        results.citations?.status === "partial" ||
        results.citations?.status === "no_references"
          ? "Lookup unavailable"
          : `${citationIssues.length} warnings`,
      colorClass: "bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20",
      badgeClass: "text-purple-600 dark:text-purple-400 bg-purple-500/15 border-purple-500/30",
    },
    {
      kind: "full",
      title: "Comprehensive Report",
      desc: "All four modules combined into a single institutional integrity dossier.",
      icon: FileStack,
      metric: "All modules",
      colorClass: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
      badgeClass: "text-emerald-600 dark:text-emerald-400 bg-emerald-500/15 border-emerald-500/30",
    },
  ];

  const submitAnalysisFeedback = async () => {
    if (!analysis?.id) return;
    setFeedbackSaving(true);
    try {
      await saveFeedback({
        data: {
          analysisId: analysis.id,
          module: feedbackModule,
          outcome: feedbackOutcome,
          allowTraining,
        },
      });
      setFeedbackSaved(true);
      toast.success(
        allowTraining
          ? "Feedback saved. You explicitly opted in to evaluation and potential future tuning."
          : "Feedback saved. Your analysis was not opted in for model training.",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save analysis feedback.");
    } finally {
      setFeedbackSaving(false);
    }
  };

  const downloadWithAiSummary = async () => {
    if (!settings.enabled) {
      toast.error("Gemini AI is not configured on this deployment. Ask the administrator to set GEMINI_API_KEY.");
      return;
    }
    setAiDownloading(true);
    try {
      const summary = await generateAiSummary({
        data: {
          analysisId: reportInput.analysisId,
          ...geminiRequestOpts,
        },
      });
      const enrichedInput: ReportInput = {
        ...reportInput,
        results: {
          ...reportInput.results,
          ai_summary: summary,
        },
      };
      const { downloadReport } = await import("@/lib/report-pdf");
      downloadReport("full", enrichedInput);
      toast.success("AI-Enhanced Comprehensive Dossier downloaded");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to generate AI summary.");
    } finally {
      setAiDownloading(false);
    }
  };

  const download = async (kind: ReportKind) => {
    try {
      const { downloadReport } = await import("@/lib/report-pdf");
      downloadReport(kind, reportInput);
      toast.success(`${bundle.find((b) => b.kind === kind)?.title} downloaded`);
    } catch (e: unknown) {
      console.error(`Could not generate ${kind} report:`, e);
      toast.error("Could not generate the PDF. Please try again.");
    }
  };

  const downloadAll = async () => {
    try {
      const { downloadReport } = await import("@/lib/report-pdf");
      downloadReport("full", reportInput);
      toast.success("Comprehensive Integrity Dossier (All Modules) downloaded");
    } catch (e: unknown) {
      console.error("Could not generate Comprehensive Dossier:", e);
      toast.error(
        "Could not generate the dossier PDF. Please try downloading individual module reports.",
      );
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports"
        description="Professional summaries generated from real analysis results."
        actions={
          <>
            <Select value={selected.id} onValueChange={(v) => navigate({ search: { doc: v } })}>
              <SelectTrigger className="h-9 w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {reportable.map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    {d.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button variant="outline" size="sm" onClick={downloadWithAiSummary} disabled={aiDownloading || geminiStatusLoading || !settings.enabled}>
              {aiDownloading ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="mr-1.5 h-4 w-4 text-primary" />
              )}
              {aiDownloading ? "Generating AI Summary..." : "AI Summary & PDF"}
            </Button>
            <Button size="sm" onClick={downloadAll}>
              <Download className="mr-1.5 h-4 w-4" />
              Download Full Dossier (PDF)
            </Button>
          </>
        }
      />


      {!geminiStatusLoading && !settings.enabled && (
        <Card className="border-warning/30 bg-warning/5 p-3">
          <p className="text-xs leading-relaxed text-muted-foreground">
            Gemini AI is not configured on this deployment. An administrator must set the server-side
            <code className="mx-1 rounded bg-muted px-1 py-0.5">GEMINI_API_KEY</code>
            environment variable before this tool can run.
          </p>
        </Card>
      )}

      <Card className="border-warning/30 bg-warning/5 p-4">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">
              Interpret automated findings with care
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Similarity scores depend on the sources retrieved for this document and do not
              guarantee complete repository coverage. AI-style indicators cannot prove who wrote a
              passage. Open the matched-source evidence and review context before drawing
              conclusions.
            </p>
          </div>
        </div>
      </Card>

      <Card className="p-6 space-y-4">
        <div>
          <h3 className="text-base font-semibold text-foreground">Help improve analysis quality</h3>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Optional human feedback helps us measure false positives and missed findings. Feedback is linked to your account and this analysis.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1.5 text-xs font-medium text-foreground">
            Module
            <select
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={feedbackModule}
              onChange={(event) => {
                setFeedbackModule(event.target.value as typeof feedbackModule);
                setFeedbackSaved(false);
              }}
            >
              <option value="overall_report">Overall report</option>
              <option value="similarity">Text similarity</option>
              <option value="ai_writing">AI writing-pattern signal</option>
              <option value="grammar">Grammar</option>
              <option value="citation">Citation verification</option>
            </select>
          </label>
          <label className="space-y-1.5 text-xs font-medium text-foreground">
            Assessment
            <select
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={feedbackOutcome}
              onChange={(event) => {
                setFeedbackOutcome(event.target.value as typeof feedbackOutcome);
                setFeedbackSaved(false);
              }}
            >
              <option value="accurate">Accurate</option>
              <option value="false_positive">False positive</option>
              <option value="missed_issue">Missed issue</option>
              <option value="uncertain">Not sure</option>
            </select>
          </label>
        </div>
        <label className="flex items-start gap-2 rounded-md border border-border p-3 text-xs leading-relaxed">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
            checked={allowTraining}
            onChange={(event) => {
              setAllowTraining(event.target.checked);
              setFeedbackSaved(false);
            }}
          />
          <span>
            <strong>Optional: allow this saved analysis and my feedback to be used for evaluation and potential future model tuning.</strong>
            {" "}Leave unchecked to submit feedback without training consent. Only opt in if you have the right to share this work and it contains no confidential, personal, or third-party sensitive information. Feedback alone does not automatically train a model.
          </span>
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" onClick={() => void submitAnalysisFeedback()} disabled={feedbackSaving}>
            {feedbackSaving ? "Saving feedback…" : feedbackSaved ? "Update feedback" : "Submit feedback"}
          </Button>
          {feedbackSaved && <Badge variant="outline">Saved</Badge>}
        </div>
      </Card>

      <Card className="p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-foreground">Report files</h3>
            <p className="text-sm text-muted-foreground">
              Each module is exported from the saved analysis evidence. No sample metrics are added.
            </p>
          </div>
          <Badge variant="secondary">{bundle.length} files available</Badge>
        </div>
        <div className="mt-5 grid gap-3 md:grid-cols-2">
          {bundle.map((b) => (
            <div
              key={b.kind}
              className="flex items-start gap-3 rounded-lg border border-border bg-card p-4 transition-colors hover:border-border/80"
            >
              <div className={`rounded-md p-2 border ${b.colorClass}`}>
                <b.icon className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="truncate text-sm font-semibold text-foreground">{b.title}</p>
                  <Badge
                    variant="outline"
                    className={`shrink-0 text-[10px] font-medium border ${b.badgeClass}`}
                  >
                    {b.metric}
                  </Badge>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{b.desc}</p>
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-3"
                  onClick={() => download(b.kind)}
                >
                  <Download className="mr-1.5 h-3.5 w-3.5" />
                  Download PDF
                </Button>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="border-b border-border bg-[image:var(--gradient-subtle)] p-6 min-w-0">
          <div className="flex items-center gap-2">
            <FileBarChart className="h-5 w-5 text-primary shrink-0" />
            <Badge variant="secondary">Report · {analysis.id.slice(0, 8).toUpperCase()}</Badge>
          </div>
          <h2 className="mt-3 text-2xl font-semibold text-foreground break-words [overflow-wrap:anywhere]">
            {selected.name}
          </h2>
          <p className="text-sm text-muted-foreground break-words [overflow-wrap:anywhere]">
            Generated{" "}
            {new Date(
              results.meta?.checked_at ?? analysis.updated_at ?? analysis.created_at,
            ).toLocaleString()}{" "}
            · version {selected.latest_version} · {selected.file_type}
          </p>
        </div>

        <div className="space-y-8 p-6">
          <Section title="Analysis Summary">
            <p className="text-sm leading-relaxed text-muted-foreground">
              The analysis found {matches.length} source record(s) with exact phrase matches.{" "}
              {similarityCountSummary} The score reflects only the sources retrieved for this run
              and is not a plagiarism verdict.
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              Similarity basis: {SIMILARITY_BASIS_LABEL[similarityResolution.basis]}.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <KPI label="Observed similarity" value={similarity === null ? "N/A" : `${similarity}%`} />
              <KPI label="Writing-pattern signal" value={ai === null ? "N/A" : `${ai}%`} />
              <KPI label="Grammar quality" value={grammar === null ? "N/A" : `${grammar}%`} />
              <KPI label="Citation verification" value={citation === null ? "N/A" : `${citation}%`} />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
              <KPI
                label="Matched words"
                value={matchedWordCount?.toLocaleString() ?? "N/A"}
              />
              <KPI
                label="Compared words"
                value={eligibleWordCount?.toLocaleString() ?? "N/A"}
              />
              <KPI label="Matched sources" value={String(matches.length)} />
            </div>
            <p className="mt-3 text-xs leading-5 text-muted-foreground">
              Writing-pattern signals are experimental and cannot establish authorship. Grammar
              scores reflect detected issues; citation scores reflect lookup coverage, not a full
              bibliographic audit. Unavailable scores are shown as N/A.
            </p>
          </Section>

          <Separator />

          <Section title="Highlighted Submission Text">
            {!results.document_text && (
              <p className="mb-3 rounded-md border border-warning/30 bg-warning/5 p-3 text-xs leading-5 text-muted-foreground">
                This saved analysis contains only a stored excerpt. Re-run the analysis to include
                the complete extracted paper in the report.
              </p>
            )}
            {hasCorruptedCid && (
              <p className="mb-3 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-5 text-amber-700 dark:text-amber-300">
                This document contains custom font glyph encodings from a previous run. Visit the{" "}
                <Link
                  to="/analysis"
                  search={{ doc: selected.id }}
                  className="underline font-semibold"
                >
                  Analysis workspace
                </Link>{" "}
                and click <strong>Re-run analysis</strong> to generate clean decoded text, source
                matching, and in-text highlights.
              </p>
            )}
            <HighlightedDocument
              text={results.document_text || results.text_excerpt || ""}
              highlights={allHighlights}
            />
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              The report reproduces extracted text in reading order. Original page layout, embedded
              images and typography are not retained by the current text extractor.
            </p>
          </Section>

          <Separator />

          <Section title="Issue Log">
            <IssueList issues={engineIssues} />
          </Section>

          <Separator />

          <Section title="Source Search Coverage">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-md border border-border bg-muted/20 p-3">
                <p className="text-xs text-muted-foreground">Retrieved source records</p>
                <p className="mt-1 text-xl font-semibold text-foreground">
                  {resolveWordCount(
                    results.plagiarism?.source_coverage?.sources_retrieved,
                  )?.toLocaleString() ??
                    (matches.length > 0 ? String(matches.length) : "N/A")}
                </p>
              </div>
              <div className="rounded-md border border-border bg-muted/20 p-3">
                <p className="text-xs text-muted-foreground">Matched words</p>
                <p className="mt-1 text-xl font-semibold text-foreground">
                  {matchedWordCount?.toLocaleString() ?? "N/A"}
                </p>
              </div>
              <div className="rounded-md border border-border bg-muted/20 p-3">
                <p className="text-xs text-muted-foreground">Matching method</p>
                <p className="mt-1 text-sm font-medium text-foreground">Exact phrase evidence</p>
              </div>
            </div>
            <p className="mt-3 text-xs leading-5 text-muted-foreground">
              {results.plagiarism?.source_coverage?.limitation ??
                "Only the source records retrieved for this analysis were compared. This is not an exhaustive web, journal, or student-paper repository search."}
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              Providers:{" "}
              {(results.plagiarism?.source_coverage?.providers ?? []).join(", ") || "Not recorded"}.
              Excluded words:{" "}
              {resolveWordCount(results.plagiarism?.excluded_words)?.toLocaleString() ?? "N/A"}{" "}
              (clearly quoted passages, inline citation markers and detected reference section).
            </p>
          </Section>

          <Separator />

          <Section title="Similarity Analysis">
            <p className="mb-3 text-xs leading-5 text-muted-foreground">
              Per-source percentages are overlapping portions of the document, not additive. The overall
              percentage is the union of matched word ranges across sources.
            </p>
            {matches.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No source matches were recorded for this document.
              </p>
            ) : (
              <ul className="space-y-2">
                {matches.map((m, i) => (
                  <li key={i} className="rounded-md border border-border p-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        {m.url ? (
                          <a
                            href={m.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-sm font-medium text-primary hover:underline"
                          >
                            {m.source ?? "Unknown source"}
                          </a>
                        ) : (
                          <p className="text-sm font-medium text-foreground">
                            {m.source ?? "Unknown source"}
                          </p>
                        )}
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {[m.domain, m.type, m.provider].filter(Boolean).join(" · ")}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant="secondary">
                          {resolvePercentScore(m.similarity) === null
                            ? "Overlap unavailable"
                            : `${resolvePercentScore(m.similarity)}% document overlap`}
                        </Badge>
                        <span className="text-xs text-muted-foreground">
                          {resolveWordCount(m.matched_words)?.toLocaleString() ?? "N/A"} words
                        </span>
                      </div>
                    </div>
                    {m.snippet && (
                      <div className="mt-3 rounded-md bg-muted/40 p-2.5">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Submission passage
                        </p>
                        <p className="mt-1 text-xs leading-5 text-foreground">{m.snippet}</p>
                      </div>
                    )}
                    {m.matched_snippet && (
                      <div className="mt-2 rounded-md bg-primary/5 p-2.5">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Matched source evidence
                        </p>
                        <p className="mt-1 text-xs leading-5 text-foreground">
                          {m.matched_snippet}
                        </p>
                      </div>
                    )}
                    <p className="mt-2 text-[11px] text-muted-foreground">
                      {resolveWordCount(m.match_count)?.toLocaleString() ?? "N/A"} exact passage
                      match(es) · the same passage may appear in multiple source records
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Separator />

          <Section title="Recommendations">
            <ul className="space-y-2">
              {buildRecommendations({
                matchCount: matches.length,
                grammarCount: grammarIssues.length,
                citationCount: citationIssues.length,
                aiPassages: results.ai_detection?.highlights?.length ?? 0,
              }).map((r, i) => (
                <li
                  key={i}
                  className="flex items-start justify-between gap-3 rounded-md border border-border p-3"
                >
                  <div>
                    <p className="text-sm font-medium text-foreground">{r.action}</p>
                    <p className="text-xs text-muted-foreground">{r.group}</p>
                  </div>
                  <Badge variant="secondary">Review</Badge>
                </li>
              ))}
            </ul>
          </Section>
        </div>
      </Card>
    </div>
  );
}

function buildRecommendations({
  matchCount,
  grammarCount,
  citationCount,
  aiPassages,
}: {
  matchCount: number;
  grammarCount: number;
  citationCount: number;
  aiPassages: number;
}) {
  const recommendations: Array<{ group: string; action: string }> = [];
  if (matchCount > 0)
    recommendations.push({
      group: "Text similarity",
      action: `Inspect all ${matchCount} matched source record(s), cite the source, use quotation marks for verbatim language, and rewrite only with genuinely original wording while retaining citations.`,
    });
  if (aiPassages > 0)
    recommendations.push({
      group: "Writing patterns",
      action:
        "Review experimental writing-style flags manually; they are not evidence of authorship.",
    });
  if (grammarCount > 0)
    recommendations.push({
      group: "Grammar",
      action: `Review the ${grammarCount} language issue(s) returned by the checker.`,
    });
  if (citationCount > 0)
    recommendations.push({
      group: "References",
      action: `Check the ${citationCount} reference warning(s) against the original publications.`,
    });
  if (recommendations.length === 0)
    recommendations.push({
      group: "Review",
      action: "No actionable findings were returned. This is not certification of originality.",
    });
  return recommendations;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-3 text-base font-semibold text-foreground">{title}</h3>
      {children}
    </section>
  );
}
function KPI({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-border bg-muted/30 p-3">
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 text-xl font-semibold text-foreground">{value}</p>
    </div>
  );
}

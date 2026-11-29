import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  BookOpen,
  Check,
  Copy,
  Lightbulb,
  Loader2,
  Sparkles,
  Wand2,
  AlertTriangle,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useGeminiSettings } from "@/hooks/use-gemini-settings";
import { getPaperImprovementsFn } from "@/lib/gemini.functions";
import type { PaperImprovementResult } from "@/lib/gemini.server";

interface ImprovementPanelProps {
  documentId: string;
  documentName: string;
  similarityScore: number | null;
  documentText: string;
  matches: Array<{
    source?: string;
    similarity?: number;
    snippet?: string;
    url?: string;
  }>;
}

export function ImprovementPanel({
  documentId,
  documentName,
  similarityScore,
  documentText,
  matches,
}: ImprovementPanelProps) {
  const { settings, geminiRequestOpts } = useGeminiSettings();
  const runImprove = useServerFn(getPaperImprovementsFn);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<PaperImprovementResult | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  const handleGenerate = async () => {
    if (!settings.enabled) {
      toast.error("Gemini AI is disabled in Settings > Gemini AI.");
      return;
    }
    if (similarityScore === null) {
      toast.error("Similarity is unavailable because no valid count or saved score exists.");
      return;
    }
    if (!documentText || documentText.trim().length < 20) {
      toast.error("Extracted document text is too short to analyze.");
      return;
    }
    setLoading(true);
    try {
      const res = await runImprove({
        data: {
          documentName,
          similarityScore,
          text: documentText.slice(0, 25000),
          matches: matches.map((m) => ({
            source: m.source || "Matched Source",
            similarity: Number(m.similarity ?? 0),
            snippet: m.snippet?.slice(0, 1500),
            url: m.url,
          })),
          ...geminiRequestOpts,
        },
      });
      setResult(res);
      toast.success("Paper improvement suggestions generated with Gemini AI.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to generate suggestions.");
    } finally {
      setLoading(false);
    }
  };

  const copyRewrite = async (text: string, idx: number) => {
    await navigator.clipboard.writeText(text);
    setCopiedIdx(idx);
    toast.success("Rewrite copied to clipboard.");
    setTimeout(() => setCopiedIdx(null), 2000);
  };

  const highRisk = similarityScore !== null && (similarityScore >= 15 || matches.length > 0);

  return (
    <div className="space-y-4">
      <Card className="p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Lightbulb className="h-4 w-4 text-amber-500" />
            <h3 className="text-sm font-semibold">
              AI Paper Improvement & Plagiarism Remediation Advisor
            </h3>
            {highRisk && (
              <Badge variant="destructive" className="text-[11px]">
                <AlertTriangle className="mr-1 h-3 w-3" />
                Similarity Detected ({similarityScore.toFixed(1)}%)
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Uses Gemini AI ({settings.model}) to suggest ethical paraphrasing rewrites, synthesis
            improvements, and citation fixes for matched passages.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link to="/humanizer" search={{ doc: documentId }}>
              <Wand2 className="mr-1.5 h-3.5 w-3.5" />
              Open in Humanizer
            </Link>
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link to="/references" search={{ doc: documentId }}>
              <BookOpen className="mr-1.5 h-3.5 w-3.5" />
              Find References
            </Link>
          </Button>
          <Button size="sm" onClick={handleGenerate} disabled={loading}>
            {loading ? (
              <>
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                Analyzing Paper...
              </>
            ) : (
              <>
                <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                {result ? "Regenerate Suggestions" : "Generate Paper Improvements"}
              </>
            )}
          </Button>
        </div>
      </Card>

      {result && (
        <div className="space-y-4">
          <Card className="p-4 space-y-3 border-primary/20 bg-primary/5">
            <h4 className="text-sm font-semibold flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              Improvement Strategy Summary
            </h4>
            <p className="text-sm text-foreground/90 leading-relaxed">{result.summary}</p>
            {result.originalityStrategy.length > 0 && (
              <ul className="list-disc pl-5 space-y-1 text-xs text-muted-foreground">
                {result.originalityStrategy.map((tip, idx) => (
                  <li key={idx}>{tip}</li>
                ))}
              </ul>
            )}
          </Card>

          {result.suggestions.length > 0 && (
            <div className="grid gap-3">
              {result.suggestions.map((item, idx) => (
                <Card key={idx} className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline">Suggestion #{idx + 1}</Badge>
                      <Badge variant="secondary" className="capitalize">
                        {item.issueType}
                      </Badge>
                      <Badge
                        variant={
                          item.priority === "high"
                            ? "destructive"
                            : item.priority === "medium"
                              ? "default"
                              : "outline"
                        }
                        className="uppercase text-[10px]"
                      >
                        {item.priority} priority
                      </Badge>
                    </div>

                    <div className="flex items-center gap-2">
                      <Button variant="ghost" size="sm" asChild>
                        <Link to="/humanizer" search={{ text: item.originalPassage }}>
                          <Wand2 className="mr-1 h-3.5 w-3.5" />
                          Humanize
                        </Link>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => copyRewrite(item.improvedRewrite, idx)}
                      >
                        {copiedIdx === idx ? (
                          <Check className="mr-1 h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="mr-1 h-3.5 w-3.5" />
                        )}
                        {copiedIdx === idx ? "Copied" : "Copy Rewrite"}
                      </Button>
                    </div>
                  </div>

                  <p className="text-xs text-muted-foreground">{item.reason}</p>

                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 space-y-1">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-destructive">
                        Original Passage
                      </span>
                      <p className="text-xs leading-relaxed text-foreground/90">
                        {item.originalPassage}
                      </p>
                    </div>

                    <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-1">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                        Suggested Academic Rewrite
                      </span>
                      <p className="text-xs leading-relaxed text-foreground/90">
                        {item.improvedRewrite}
                      </p>
                    </div>
                  </div>

                  {item.citationTip && (
                    <p className="text-xs text-muted-foreground bg-muted/50 rounded px-2.5 py-1.5">
                      <span className="font-semibold text-foreground">Citation Tip:</span>{" "}
                      {item.citationTip}
                    </p>
                  )}
                </Card>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

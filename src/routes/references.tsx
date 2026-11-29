import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  BookOpen,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  Loader2,
  Quote,
  Search,
  Sparkles,
  AlertCircle,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useWorkspaceData } from "@/hooks/use-workspace-data";
import { useGeminiSettings } from "@/hooks/use-gemini-settings";
import { findReferencesFn } from "@/lib/gemini.functions";
import type { CitationStyle, ReferenceFinderResult } from "@/lib/gemini.server";

export const Route = createFileRoute("/references")({
  head: () => ({
    meta: [
      { title: "Reference Finder — PlagiShield AI" },
      {
        name: "description",
        content:
          "Discover relevant scholarly references, detect citation gaps, and format citations in APA, MLA, IEEE, Chicago, or BibTeX using Gemini AI.",
      },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): { doc?: string } => ({
    doc: typeof search.doc === "string" ? search.doc : undefined,
  }),
  component: ReferencesPage,
});

function ReferencesPage() {
  const search = Route.useSearch();
  const { data } = useWorkspaceData();
  const documents = useMemo(() => data?.documents ?? [], [data?.documents]);
  const analyses = useMemo(() => data?.analyses ?? [], [data?.analyses]);
  const { settings, geminiRequestOpts, isLoading: geminiStatusLoading } = useGeminiSettings();
  const runFindRefs = useServerFn(findReferencesFn);

  const [selectedDocId, setSelectedDocId] = useState<string>(search.doc ?? "");
  const [queryText, setQueryText] = useState("");
  const [citationStyle, setCitationStyle] = useState<CitationStyle>("APA");
  const [count, setCount] = useState<string>("5");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ReferenceFinderResult | null>(null);

  useEffect(() => {
    if (!selectedDocId) return;
    const analysis = analyses.find((a) => a.document_id === selectedDocId);
    const results = analysis?.results as { document_text?: string; text_excerpt?: string } | null;
    const extracted = results?.document_text ?? results?.text_excerpt;
    if (extracted) {
      setQueryText(extracted.slice(0, 6500));
    }
  }, [selectedDocId, analyses]);

  const handleFindReferences = async () => {
    if (!settings.enabled) {
      toast.error("Gemini AI is not configured on this deployment. Ask the administrator to set GEMINI_API_KEY.");
      return;
    }
    if (queryText.trim().length < 10) {
      toast.error("Please enter at least 10 characters of text or a research topic.");
      return;
    }
    setLoading(true);
    try {
      const res = await runFindRefs({
        data: {
          textOrQuery: queryText,
          citationStyle,
          count: Number(count),
          ...geminiRequestOpts,
        },
      });
      setResult(res);
      toast.success(`Found ${res.references.length} scholarly reference(s).`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to find references.");
    } finally {
      setLoading(false);
    }
  };

  const copyText = async (txt: string, label: string) => {
    await navigator.clipboard.writeText(txt);
    toast.success(`${label} copied to clipboard.`);
  };

  const copyAllBibliography = () => {
    if (!result?.references.length) return;
    const all = result.references.map((r) => r.formattedCitation).join("\n\n");
    void copyText(all, "Full bibliography");
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Reference Finder & Citation Studio"
        description="Find relevant scholarly papers, identify unsupported claims, and format citations with Gemini AI and CrossRef verification."
        actions={
          <Badge variant="outline" className="gap-1.5 px-2.5 py-1 text-xs">
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            {geminiStatusLoading ? "Checking Gemini AI…" : settings.enabled ? "Gemini AI available" : "Gemini AI not configured"}
          </Badge>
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

      <Card className="p-4 space-y-4">
        <div className="grid gap-4 md:grid-cols-4 items-end">
          <div className="space-y-1.5">
            <Label className="text-xs">Load from Document</Label>
            <Select value={selectedDocId} onValueChange={setSelectedDocId}>
              <SelectTrigger>
                <SelectValue placeholder="Choose document..." />
              </SelectTrigger>
              <SelectContent>
                {documents.map((doc) => (
                  <SelectItem key={doc.id} value={doc.id}>
                    <span className="flex items-center gap-1.5 truncate">
                      <FileText className="h-3.5 w-3.5 shrink-0" />
                      {doc.name}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Citation Style</Label>
            <Select value={citationStyle} onValueChange={(v) => setCitationStyle(v as CitationStyle)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="APA">APA 7th Edition</SelectItem>
                <SelectItem value="MLA">MLA 9th Edition</SelectItem>
                <SelectItem value="IEEE">IEEE</SelectItem>
                <SelectItem value="Chicago">Chicago</SelectItem>
                <SelectItem value="BibTeX">BibTeX</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Number of References</Label>
            <Select value={count} onValueChange={setCount}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="3">3 References</SelectItem>
                <SelectItem value="5">5 References</SelectItem>
                <SelectItem value="8">8 References</SelectItem>
                <SelectItem value="10">10 References</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <Button onClick={handleFindReferences} disabled={loading || geminiStatusLoading || !settings.enabled} className="w-full">
            {loading ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Searching Literature...
              </>
            ) : (
              <>
                <Search className="mr-2 h-4 w-4" />
                Find References
              </>
            )}
          </Button>
        </div>

        <div className="space-y-1.5">
          <Label className="text-xs">Research Paragraph, Claim, or Topic</Label>
          <Textarea
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Paste a section of your paper or describe the claim you need scholarly citations for..."
            className="min-h-[140px] text-sm"
          />
        </div>
      </Card>

      {result && (
        <div className="space-y-6">
          {/* Topic Summary & Citation Gaps */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <BookOpen className="h-4 w-4 text-primary" />
                Topic & Context Analysis
              </div>
              <p className="text-sm text-muted-foreground leading-relaxed">
                {result.topicSummary || "Analyzed submitted text for scholarly citation opportunities."}
              </p>
            </Card>

            <Card className="p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <AlertCircle className="h-4 w-4 text-amber-600" />
                Detected Citation Gaps
              </div>
              {result.citationGaps.length > 0 ? (
                <ul className="space-y-1.5 text-sm text-muted-foreground list-disc pl-4">
                  {result.citationGaps.map((gap, i) => (
                    <li key={i}>{gap}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No major unsupported claims detected in the provided excerpt.
                </p>
              )}
            </Card>
          </div>

          {/* References List */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">
                Recommended Scholarly References ({result.references.length})
              </h3>
              <Button variant="outline" size="sm" onClick={copyAllBibliography}>
                <Copy className="mr-1.5 h-3.5 w-3.5" />
                Copy All ({citationStyle})
              </Button>
            </div>

            <div className="grid gap-3">
              {result.references.map((ref, idx) => (
                <Card key={idx} className="p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge variant="outline">#{idx + 1}</Badge>
                        <h4 className="font-semibold text-sm">{ref.title}</h4>
                        {ref.verifiedViaCrossRef && (
                          <Badge className="bg-emerald-600 text-white hover:bg-emerald-600 gap-1 text-[11px]">
                            <CheckCircle2 className="h-3 w-3" />
                            CrossRef Verified
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {ref.authors} ({ref.year}) · {ref.venue}
                      </p>
                    </div>

                    {ref.doiOrUrl && (
                      <Button variant="ghost" size="sm" asChild>
                        <a href={ref.doiOrUrl} target="_blank" rel="noreferrer">
                          <ExternalLink className="mr-1 h-3.5 w-3.5" />
                          View Source
                        </a>
                      </Button>
                    )}
                  </div>

                  <p className="text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">Why it fits:</span>{" "}
                    {ref.relevanceReason}
                    {ref.targetClaim ? ` — Supports: "${ref.targetClaim}"` : ""}
                  </p>

                  <div className="rounded-md bg-muted/50 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                        <Quote className="h-3 w-3" />
                        {citationStyle} Bibliography Entry
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 text-xs"
                          onClick={() => copyText(ref.inTextCitation, "In-text citation")}
                        >
                          Copy In-Text: {ref.inTextCitation}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 text-xs"
                          onClick={() => copyText(ref.formattedCitation, "Citation")}
                        >
                          <Copy className="mr-1 h-3 w-3" />
                          Copy
                        </Button>
                      </div>
                    </div>
                    <p className="font-mono text-xs leading-relaxed select-all">
                      {ref.formattedCitation}
                    </p>
                  </div>
                </Card>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

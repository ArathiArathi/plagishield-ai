import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Check,
  Copy,
  Download,
  FileText,
  Loader2,
  Sparkles,
  Wand2,
  ArrowRight,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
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
import { humanizeTextFn } from "@/lib/gemini.functions";
import type { HumanizeIntensity, HumanizeResult, HumanizeTone } from "@/lib/gemini.server";

export const Route = createFileRoute("/humanizer")({
  head: () => ({
    meta: [
      { title: "AI Humanizer — PlagiShield AI" },
      {
        name: "description",
        content:
          "Transform AI-flagged or robotic passages into natural, authentic human-written academic prose.",
      },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): { doc?: string; text?: string } => ({
    doc: typeof search.doc === "string" ? search.doc : undefined,
    text: typeof search.text === "string" ? search.text : undefined,
  }),
  component: HumanizerPage,
});

function HumanizerPage() {
  const search = Route.useSearch();
  const { data } = useWorkspaceData();
  const documents = useMemo(() => data?.documents ?? [], [data?.documents]);
  const analyses = useMemo(() => data?.analyses ?? [], [data?.analyses]);
  const { settings, geminiRequestOpts, isLoading: geminiStatusLoading } = useGeminiSettings();
  const runHumanize = useServerFn(humanizeTextFn);

  const [selectedDocId, setSelectedDocId] = useState<string>(search.doc ?? "");
  const [inputText, setInputText] = useState<string>(search.text ?? "");
  const [tone, setTone] = useState<HumanizeTone>("academic");
  const [intensity, setIntensity] = useState<HumanizeIntensity>("balanced");
  const [preserveCitations, setPreserveCitations] = useState(true);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<HumanizeResult | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (search.text) {
      setInputText(search.text);
    }
  }, [search.text]);

  useEffect(() => {
    if (!selectedDocId) return;
    const analysis = analyses.find((a) => a.document_id === selectedDocId);
    const results = analysis?.results as { document_text?: string; text_excerpt?: string } | null;
    const extracted = results?.document_text ?? results?.text_excerpt;
    if (extracted) {
      setInputText(extracted.slice(0, 10000));
    }
  }, [selectedDocId, analyses]);

  const wordCount = inputText.trim() ? inputText.trim().split(/\s+/).filter(Boolean).length : 0;

  const handleHumanize = async () => {
    if (!settings.enabled) {
      toast.error("Gemini AI is not configured on this deployment. Ask the administrator to set GEMINI_API_KEY.");
      return;
    }
    if (inputText.trim().length < 15) {
      toast.error("Please enter at least 15 characters to humanize.");
      return;
    }
    setLoading(true);
    try {
      const res = await runHumanize({
        data: {
          text: inputText,
          tone,
          intensity,
          preserveCitations,
          ...geminiRequestOpts,
        },
      });
      setResult(res);
      toast.success("Text humanized successfully with Gemini AI.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to humanize text.");
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async () => {
    if (!result?.humanizedText) return;
    await navigator.clipboard.writeText(result.humanizedText);
    setCopied(true);
    toast.success("Copied humanized text to clipboard.");
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadTxt = () => {
    if (!result?.humanizedText) return;
    const blob = new Blob([result.humanizedText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "humanized-document.txt";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Humanizer & Rewriter"
        description="Refine robotic or AI-flagged passages into natural, authentic human-written prose powered by Gemini AI."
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

      {/* Controls Bar */}
      <Card className="p-4">
        <div className="grid gap-4 md:grid-cols-4 lg:grid-cols-5 items-end">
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
            <Label className="text-xs">Writing Tone</Label>
            <Select value={tone} onValueChange={(v) => setTone(v as HumanizeTone)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="academic">Academic & Scholarly</SelectItem>
                <SelectItem value="natural">Natural & Authentic</SelectItem>
                <SelectItem value="concise">Concise & Direct</SelectItem>
                <SelectItem value="conversational">Conversational</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Rewrite Intensity</Label>
            <Select value={intensity} onValueChange={(v) => setIntensity(v as HumanizeIntensity)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="light">Light Polish</SelectItem>
                <SelectItem value="balanced">Balanced (Recommended)</SelectItem>
                <SelectItem value="deep">Deep Rewrite</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center justify-between rounded-md border px-3 py-2">
            <Label htmlFor="preserve-citations" className="text-xs cursor-pointer">
              Preserve Citations
            </Label>
            <Switch
              id="preserve-citations"
              checked={preserveCitations}
              onCheckedChange={setPreserveCitations}
            />
          </div>

          <Button onClick={handleHumanize} disabled={loading || geminiStatusLoading || !settings.enabled} className="w-full">
            {loading ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Humanizing...
              </>
            ) : (
              <>
                <Wand2 className="mr-2 h-4 w-4" />
                Humanize Text
              </>
            )}
          </Button>
        </div>
      </Card>

      {/* Side-by-side Editor */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="flex flex-col p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold">Original Text</h3>
              <p className="text-xs text-muted-foreground">
                Paste AI-flagged, repetitive, or high-similarity text here
              </p>
            </div>
            <Badge variant="secondary">{wordCount.toLocaleString()} words</Badge>
          </div>
          <Textarea
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder="Paste your paragraph or load a document above..."
            className="min-h-[340px] resize-y font-sans text-sm leading-relaxed"
          />
        </Card>

        <Card className="flex flex-col p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">Humanized Output</h3>
              <p className="text-xs text-muted-foreground">
                Natural cadence, varied sentence structure, preserved meaning
              </p>
            </div>
            <div className="flex items-center gap-2">
              {result && (
                <>
                  <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">
                    {result.estimatedHumanScore}% Human Flow
                  </Badge>
                  <Badge variant="outline">{result.wordCountAfter.toLocaleString()} words</Badge>
                </>
              )}
            </div>
          </div>

          <Textarea
            readOnly
            value={result?.humanizedText ?? ""}
            placeholder="Your humanized text will appear here..."
            className="min-h-[340px] resize-y bg-muted/30 font-sans text-sm leading-relaxed"
          />

          {result && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap gap-1.5">
                {result.changesSummary.slice(0, 3).map((change, idx) => (
                  <Badge key={idx} variant="secondary" className="text-[11px] font-normal">
                    <ArrowRight className="mr-1 h-3 w-3 text-primary" />
                    {change}
                  </Badge>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={handleCopy}>
                  {copied ? (
                    <Check className="mr-1.5 h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  {copied ? "Copied" : "Copy"}
                </Button>
                <Button variant="outline" size="sm" onClick={handleDownloadTxt}>
                  <Download className="mr-1.5 h-3.5 w-3.5" />
                  Export .txt
                </Button>
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

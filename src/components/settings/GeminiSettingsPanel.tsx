import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  RotateCcw,
  Sparkles,
  Zap,
  AlertCircle,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useGeminiSettings, type GeminiModelOption } from "@/hooks/use-gemini-settings";
import { getGeminiStatusFn, testGeminiConnectionFn } from "@/lib/gemini.functions";

export function GeminiSettingsPanel() {
  const { settings, updateSettings, resetSettings, geminiRequestOpts } = useGeminiSettings();
  const checkStatus = useServerFn(getGeminiStatusFn);
  const testConn = useServerFn(testGeminiConnectionFn);

  const [showKey, setShowKey] = useState(false);
  const [serverKeyConfigured, setServerKeyConfigured] = useState<boolean | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    model: string;
    latencyMs: number;
    reply: string;
  } | null>(null);

  useEffect(() => {
    void checkStatus({ data: {} })
      .then((res) => setServerKeyConfigured(res.serverKeyConfigured))
      .catch(() => setServerKeyConfigured(false));
  }, [checkStatus]);

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testConn({ data: geminiRequestOpts });
      setTestResult(res);
      toast.success(`Gemini AI connected (${res.latencyMs}ms)`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gemini connection test failed.");
    } finally {
      setTesting(false);
    }
  };

  return (
    <Card className="p-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            <h3 className="text-base font-semibold">Google Gemini AI Integration</h3>
            {serverKeyConfigured ? (
              <Badge className="bg-emerald-600 text-white hover:bg-emerald-600 gap-1 text-[11px]">
                <CheckCircle2 className="h-3 w-3" />
                Server .env Key Active
              </Badge>
            ) : settings.apiKey.trim() ? (
              <Badge variant="secondary" className="gap-1 text-[11px]">
                <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                Custom Key Configured
              </Badge>
            ) : (
              <Badge variant="outline" className="gap-1 text-[11px] text-amber-600 border-amber-500/40">
                <AlertCircle className="h-3 w-3" />
                API Key Required
              </Badge>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            Powers Paper Improvement Suggestions, the AI Humanizer, Reference Finder, and AI
            Executive Summaries in PDF reports via{" "}
            <code className="text-xs bg-muted px-1 py-0.5 rounded">
              generativelanguage.googleapis.com
            </code>
            .
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Label htmlFor="gemini-enabled" className="text-sm">
            Enable Gemini AI
          </Label>
          <Switch
            id="gemini-enabled"
            checked={settings.enabled}
            onCheckedChange={(checked) => updateSettings({ enabled: checked })}
          />
        </div>
      </div>

      <Separator />

      <div className="grid gap-5 md:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="gemini-api-key">
            Gemini API Key{" "}
            <span className="text-xs text-muted-foreground font-normal">
              (Optional if GEMINI_API_KEY is set in .env)
            </span>
          </Label>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Input
                id="gemini-api-key"
                type={showKey ? "text" : "password"}
                value={settings.apiKey}
                onChange={(e) => updateSettings({ apiKey: e.target.value })}
                placeholder={
                  serverKeyConfigured
                    ? "Using server GEMINI_API_KEY (enter key to override)"
                    : "Enter your Gemini API key"
                }
                className="pr-10"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                aria-label={showKey ? "Hide API key" : "Show API key"}
              >
                {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="gemini-model">Default Gemini Model</Label>
          <Select
            value={settings.model}
            onValueChange={(v) => updateSettings({ model: v as GeminiModelOption })}
          >
            <SelectTrigger id="gemini-model">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="gemini-flash-latest">
                gemini-flash-latest (Recommended)
              </SelectItem>
              <SelectItem value="gemini-2.5-flash">gemini-2.5-flash</SelectItem>
              <SelectItem value="gemini-2.5-pro">gemini-2.5-pro</SelectItem>
              <SelectItem value="gemini-2.0-flash">gemini-2.0-flash</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-3">
        <h4 className="text-sm font-medium">AI Capabilities</h4>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <p className="text-xs font-medium">Paper Improvement</p>
              <p className="text-[11px] text-muted-foreground">Plagiarism rewrites & tips</p>
            </div>
            <Switch
              checked={settings.autoImprovementSuggestions}
              onCheckedChange={(v) => updateSettings({ autoImprovementSuggestions: v })}
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <p className="text-xs font-medium">PDF Report Summaries</p>
              <p className="text-[11px] text-muted-foreground">Executive AI assessment</p>
            </div>
            <Switch
              checked={settings.autoReportSummary}
              onCheckedChange={(v) => updateSettings({ autoReportSummary: v })}
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <p className="text-xs font-medium">Reference Finder</p>
              <p className="text-[11px] text-muted-foreground">CrossRef + citation lookup</p>
            </div>
            <Switch
              checked={settings.autoReferenceCheck}
              onCheckedChange={(v) => updateSettings({ autoReferenceCheck: v })}
            />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <div className="flex items-center gap-2">
          <Button onClick={handleTestConnection} disabled={testing} variant="default" size="sm">
            {testing ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <Zap className="mr-1.5 h-4 w-4" />
            )}
            {testing ? "Testing Gemini API..." : "Test Gemini Connection"}
          </Button>
          <Button
            onClick={() => {
              resetSettings();
              toast.success("Gemini settings reset to defaults.");
            }}
            variant="ghost"
            size="sm"
          >
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
            Reset Defaults
          </Button>
        </div>
      </div>

      {testResult && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3.5 space-y-1 text-xs">
          <div className="flex items-center justify-between font-medium text-emerald-700 dark:text-emerald-400">
            <span>Connection Verified ({testResult.model})</span>
            <span>{testResult.latencyMs} ms</span>
          </div>
          <p className="text-muted-foreground">Response: {testResult.reply}</p>
        </div>
      )}
    </Card>
  );
}

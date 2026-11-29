import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("server admin client requires a service-role secret and never falls back to a public key", async () => {
  const source = await read("../src/integrations/supabase/client.server.ts");
  assert.match(source, /process\.env\.SUPABASE_SERVICE_ROLE_KEY/);
  assert.doesNotMatch(source, /process\.env\.SUPABASE_PUBLISHABLE_KEY/);
  assert.doesNotMatch(source, /process\.env\.VITE_SUPABASE_PUBLISHABLE_KEY/);
});

test("user auth middleware accepts only publishable credentials and bearer tokens", async () => {
  const source = await read("../src/integrations/supabase/auth-middleware.ts");
  assert.match(source, /VITE_SUPABASE_PUBLISHABLE_KEY/);
  assert.match(source, /Authorization/);
  assert.match(source, /getClaims\(token\)/);
  assert.match(source, /getUser\(token\)/);
  assert.doesNotMatch(source, /SUPABASE_SERVICE_ROLE_KEY/);
});

test("realtime publication migration closes each PL/pgSQL conditional correctly", async () => {
  const migration = await read(
    "../supabase/migrations/20261129184222_enable_workspace_realtime.sql",
  );
  const blocks = [...migration.matchAll(/do\s+\$\$([\s\S]*?)\$\$;/gi)];
  assert.equal(blocks.length, 2);
  for (const [, body] of blocks) {
    assert.match(body, /if not exists[\s\S]*?\)\s*then[\s\S]*?end if;\s*end;/i);
  }
});

test("analysis queue claims pending jobs atomically and recovers abandoned work", async () => {
  const source = await read("../src/lib/analysis.functions.ts");
  const queue = source.slice(source.indexOf("async function processNextAnalysis"), source.indexOf("/** Called by the authenticated-secret cron endpoint"));
  assert.match(queue, /\.eq\("status", "pending"\)[\s\S]*?\.select\("id,attempt_count"\)/);
  assert.match(queue, /if \(!claimed\) return \{ started: false as const, reason: "claimed" as const \}/);
  assert.match(queue, /\.eq\("status", "processing"\)[\s\S]*?if \(active\?\.length\)[\s\S]*?reason: "busy"/);
  assert.match(queue, /const result = await execute\(/);
  assert.match(source, /recoverStaleAnalyses/);
  assert.match(source, /HEARTBEAT_MS/);
  assert.match(source, /attempt_count/);
});

test("analysis queue dispatches immediately on enqueue and after a job finishes", async () => {
  const migration = await read(
    "../supabase/migrations/20261129200200_dispatch_analysis_worker_immediately.sql",
  );
  assert.match(migration, /AFTER INSERT OR UPDATE OF status ON public\.analyses/);
  assert.match(migration, /NEW\.status = 'pending'/);
  assert.match(migration, /OLD\.status = 'processing' AND NEW\.status IN \('completed', 'failed'\)/);
  assert.match(migration, /vault\.decrypted_secrets/);
  assert.match(migration, /net\.http_post/);
  assert.match(migration, /REVOKE ALL ON FUNCTION/);
});

test("analysis requests enqueue work and a secured cron worker runs without a browser session", async () => {
  const functions = await read("../src/lib/analysis.functions.ts");
  const route = await read("../src/routes/api/cron/analysis-worker.ts");
  const migration = await read("../supabase/migrations/20261129160000_add_analysis_queue_reliability.sql");
  const schedule = await read("../supabase/worker/setup-analysis-worker-cron.sql");
  const enqueue = functions.slice(functions.indexOf("export const runAnalysis"));

  assert.doesNotMatch(enqueue, /execute\(/);
  assert.match(enqueue, /status: "pending"/);
  assert.match(enqueue, /attempt_count: 0/);
  assert.match(route, /ANALYSIS_WORKER_SECRET/);
  assert.match(route, /timingSafeEqual/);
  assert.match(route, /processBackgroundAnalysisQueue/);
  const routeTree = await read("../src/routeTree.gen.ts");
  assert.match(routeTree, /ApiCronAnalysisWorkerRouteImport/);
  assert.match(routeTree, /\/api\/cron\/analysis-worker/);
  assert.match(migration, /attempt_count SMALLINT NOT NULL DEFAULT 0/);
  assert.match(migration, /ignore_references BOOLEAN NOT NULL DEFAULT TRUE/);
  assert.match(schedule, /cron\.schedule/);
  assert.match(schedule, /\* \* \* \* \*/);
  assert.match(schedule, /vault\.decrypted_secrets/);
});

test("analysis queue is paused without deleting existing pending jobs", async () => {
  const flag = await read("../src/lib/analysis-queue.ts");
  const functions = await read("../src/lib/analysis.functions.ts");
  const documents = await read("../src/routes/documents.tsx");
  const analysis = await read("../src/routes/analysis.tsx");

  assert.match(flag, /ANALYSIS_QUEUE_ENABLED = false/);
  assert.match(functions, /reason: "paused"/);
  assert.match(functions, /Analysis is temporarily paused/);
  assert.match(documents, /if \(ANALYSIS_QUEUE_ENABLED\) \{[\s\S]*from\("analyses"\)\.insert/);
  assert.match(documents, /analysis is paused/);
  assert.match(analysis, /Analysis is paused/);
  assert.match(analysis, /disabled=\{isProcessing \|\| !ANALYSIS_QUEUE_ENABLED\}/);
});

test("analysis worker commits and fails jobs only while it owns the attempt lease", async () => {
  const source = await read("../src/lib/analysis.functions.ts");
  assert.match(source, /\.eq\("attempt_count", data\.attemptCount\)/);
  assert.match(source, /\.select\("id"\)\s*\.maybeSingle\(\)/);
  assert.match(source, /if \(failedAnalysis\)/);
});


test("analysis page does not update processing status before the worker validates the request", async () => {
  const source = await read("../src/routes/analysis.tsx");
  assert.doesNotMatch(source, /Immediately mark as processing/);
  assert.doesNotMatch(source, /normally within one minute/);
  assert.match(source, /runAnalysisFn\(/);
});

test("protected app route allow-list uses exact auth paths", async () => {
  const source = await read("../src/routes/__root.tsx");
  assert.match(source, /pathname === route \|\| pathname\.startsWith\(\`\$\{route\}\/\`\)/);
  assert.doesNotMatch(source, /pathname\.startsWith\("\/login"\)/);
});

test("workspace realtime listener ref-counts mounted query clients", async () => {
  const source = await read("../src/hooks/use-workspace-data.ts");
  assert.match(source, /new Map<ReturnType<typeof useQueryClient>, number>/);
  assert.match(source, /activeClients\.forEach\(\(_count, qc\)/);
  assert.match(source, /if \(activeClients\.size === 0 && activeChannel\)/);
});

test("workspace realtime subscription stays mounted across authenticated route changes", async () => {
  const hook = await read("../src/hooks/use-workspace-data.ts");
  const root = await read("../src/routes/__root.tsx");
  assert.match(hook, /export function WorkspaceRealtimeSync\(\)/);
  assert.match(root, /<WorkspaceRealtimeSync \/>/);
  assert.match(hook, /error\?\.message === "socket closed: 1000"/);
  assert.doesNotMatch(hook, /status === "CLOSED"/);
});

test("deployment configuration no longer opts into the vulnerable TanStack override", async () => {
  const source = await read("../vercel.json");
  assert.doesNotMatch(source, /DANGEROUSLY_DEPLOY_VULNERABLE_TANSTACK_START_XSS/);
});

test("all first-level app routes exist for sidebar navigation and 404 recovery links", async () => {
  const tree = await read("../src/components/layout/AppSidebar.tsx");
  const root = await read("../src/routes/__root.tsx");
  const routeFiles = [
    "index", "analysis", "analytics", "dashboard", "documents", "forgot-password", "humanizer",
    "login", "references", "register", "reports", "repository", "reset-password", "settings",
    "verify-email", "auth.callback", "auth.google.callback",
  ];
  for (const name of routeFiles) {
    const route = await read(`../src/routes/${name}.tsx`);
    assert.match(route, /createFileRoute\(/, `${name} route should declare a TanStack file route`);
  }
  const routeTree = await read("../src/routeTree.gen.ts");
  assert.match(tree, /to=\{item\.url\}/);
  for (const name of routeFiles) {
    assert.ok(routeTree.includes("./routes/" + name), `${name} must be present in the generated route tree`);
  }
  assert.match(root, /to="\/analysis"/);
});


test("production auth redirects always use the canonical PlagiShield origin", async () => {
  const appUrl = await read("../src/lib/app-url.ts");
  const start = await read("../src/start.ts");
  const root = await read("../src/routes/__root.tsx");
  const home = await read("../src/routes/index.tsx");
  const login = await read("../src/routes/login.tsx");
  const register = await read("../src/routes/register.tsx");
  const forgot = await read("../src/routes/forgot-password.tsx");
  const verify = await read("../src/routes/verify-email.tsx");

  assert.match(appUrl, /https:\/\/plagishieldai\.vercel\.app/);
  assert.match(start, /canonicalHostMiddleware/);
  assert.match(start, /status: 308/);
  assert.match(start, /VERCEL_ENV === "preview"/);
  assert.match(start, /requestMiddleware: \[canonicalHostMiddleware/);
  assert.doesNotMatch(root, /rel: "canonical"/);
  assert.match(home, /rel: "canonical", href: APP_URLS\.home/);
  assert.match(login, /APP_URLS\.authCallback/);
  assert.match(register, /APP_URLS\.authCallback/);
  assert.match(register, /emailRedirectTo: APP_URLS\.authCallback/);
  assert.match(forgot, /APP_URLS\.passwordReset/);
  assert.match(verify, /emailRedirectTo: APP_URLS\.authCallback/);
  for (const source of [login, register, forgot, verify]) {
    assert.doesNotMatch(source, /window\.location\.origin/);
  }
});


test("Vercel is configured for TanStack Start and does not force a static-only output directory", async () => {
  const config = JSON.parse(await read("../vercel.json"));
  assert.equal(config.framework, "tanstack-start");
  assert.equal("outputDirectory" in config, false);
  assert.equal("buildCommand" in config, false);
});


test("Vercel builds explicitly select the Nitro Vercel runtime preset", async () => {
  const vite = await read("../vite.config.ts");
  assert.match(vite, /preset: process\.env\.VERCEL \? "vercel" : undefined/);
});


test("Google Drive import cannot fabricate content or report a local placeholder as a successful import", async () => {
  const documents = await read("../src/routes/documents.tsx");
  assert.doesNotMatch(documents, /mockContent|handleImportDriveFile|Research_Ethics_Paper_2026/);
  assert.match(documents, /Google Drive unavailable/);
  assert.match(documents, /disabled[\s\S]*?Google Drive OAuth and API integration are not configured yet/);
});

test("external integrations cannot be marked connected by storing profile details locally", async () => {
  const settings = await read("../src/routes/settings.tsx");
  assert.doesNotMatch(settings, /setIntegrations|plagishield_integrations_.*setItem|Sync complete: Google Drive|OneDrive folder refreshed|Moodle successfully connected/);
  assert.match(settings, /Not configured/);
  assert.match(settings, /Integration unavailable/);
  assert.doesNotMatch(settings, /Authorize & Connect|Connect OneDrive|Save Connector/);
});

test("email notification preferences persist via user_notification_preferences", async () => {
  const settings = await read("../src/routes/settings.tsx");
  const card = await read("../src/components/settings/NotificationPrefsCard.tsx");
  assert.match(settings, /<NotificationPrefsCard/);
  assert.match(card, /user_notification_preferences/);
  assert.match(card, /SMTP Active/);
});

test("security settings wire real Supabase TOTP MFA and session inspection", async () => {
  const settings = await read("../src/routes/settings.tsx");
  const twoFactor = await read("../src/components/settings/TwoFactorCard.tsx");
  const security = settings.slice(
    settings.indexOf('<TabsContent value="security"'),
    settings.indexOf('</TabsContent>', settings.indexOf('<TabsContent value="security"')),
  );
  assert.match(security, /Verify setup/);
  assert.match(security, /<TwoFactorCard/);
  assert.match(twoFactor, /supabase\.auth\.mfa\.enroll/);
  assert.match(twoFactor, /supabase\.auth\.mfa\.challengeAndVerify/);
  assert.match(settings, /supabase\.auth\.getSession\(\)/);
});


test("Gemini availability comes from an authenticated server check and never exposes the API key", async () => {
  const functions = await read("../src/lib/gemini.functions.ts");
  const hook = await read("../src/hooks/use-gemini-settings.ts");
  const server = await read("../src/lib/gemini.server.ts");
  assert.match(functions, /getGeminiConfigurationFn/);
  assert.match(functions, /middleware\(\[requireSupabaseAuth\]\)/);
  assert.match(functions, /hasServerGeminiKey/);
  assert.match(functions, /return \{ configured: hasServerGeminiKey\(\), model: DEFAULT_GEMINI_MODEL \}/);
  assert.doesNotMatch(functions, /return \{[^}]*apiKey/);
  assert.match(hook, /getGeminiConfigurationFn/);
  assert.match(hook, /enabled: status\.data\?\.configured === true/);
  assert.match(server, /server-side GEMINI_API_KEY/);
});

test("Gemini-powered routes do not refer users to a nonexistent Gemini settings screen", async () => {
  const humanizer = await read("../src/routes/humanizer.tsx");
  const references = await read("../src/routes/references.tsx");
  const reports = await read("../src/routes/reports.tsx");
  for (const source of [humanizer, references, reports]) {
    assert.doesNotMatch(source, /Settings > Gemini AI/);
    assert.match(source, /GEMINI_API_KEY/);
    assert.match(source, /geminiStatusLoading \|\| !settings\.enabled/);
  }
});


test("document upload checks every persistence step and compensates failed partial uploads", async () => {
  const source = await read("../src/routes/documents.tsx");
  const upload = source.slice(source.indexOf("const uploadFile"), source.indexOf("const startUpload"));
  for (const assertion of [
    /if \(docError\) throw docError/,
    /if \(uploadError\) throw uploadError/,
    /if \(versionError\) throw versionError/,
    /if \(documentUpdateError\) throw documentUpdateError/,
    /if \(analysisError\) throw analysisError/,
    /\.remove\(\[storagePath\]\)/,
    /\.from\("document_versions"\)[\s\S]*?\.delete\(\)/,
    /Could not restore document metadata/,
  ]) {
    assert.match(upload, assertion);
  }
  assert.match(upload, /committed = true/);
  assert.match(upload, /cache failure must not report it as a failed upload/);
});

test("re-analysis surfaces Supabase lookup and queue insertion errors", async () => {
  const source = await read("../src/routes/documents.tsx");
  const reanalyze = source.slice(source.indexOf("const reanalyze"), source.indexOf("const handleDrop"));
  assert.match(reanalyze, /if \(versionError\) throw versionError/);
  assert.match(reanalyze, /if \(analysisLookupError\) throw analysisLookupError/);
  assert.match(reanalyze, /if \(insertError\) throw insertError/);
  assert.match(reanalyze, /catch \(error: unknown\)/);
  assert.doesNotMatch(reanalyze, /storagePath:/);
});


test("Gemini report summaries are built from owned server-side analysis records, not client scores", async () => {
  const functions = await read("../src/lib/gemini.functions.ts");
  const reports = await read("../src/routes/reports.tsx");
  const handler = functions.slice(functions.indexOf("export const generateReportSummaryFn"));
  assert.match(functions, /analysisId: z\.string\(\)\.uuid\(\)/);
  assert.doesNotMatch(handler, /similarity: z\.number|matchedSources: z\.array|grammarIssues: z\.array/);
  assert.match(handler, /documents\.owner_id/);
  assert.match(handler, /supabaseAdmin/);
  assert.match(handler, /confidence === "high"/);
  assert.match(handler, /row\.citation_score != null \|\| results\.citations\?\.score != null/);
  assert.match(reports, /analysisId: reportInput\.analysisId/);
  assert.doesNotMatch(reports.slice(reports.indexOf("const downloadWithAiSummary"), reports.indexOf("const download =")), /similarity: reportInput\.similarity/);
});

test("feedback is owner-scoped, opt-in by default, and requires administrator approval for export", async () => {
  const functions = await read("../src/lib/gemini.functions.ts");
  const migration = await read("../supabase/migrations/20261129131000_create_analysis_feedback.sql");
  const exporter = await read("../scripts/export-consented-analysis-feedback.mjs");
  const handler = functions.slice(
    functions.indexOf("export const saveAnalysisFeedbackFn"),
    functions.indexOf("const ImprovePaperSchema"),
  );
  assert.match(functions, /allowTraining: z\.boolean\(\)\.default\(false\)/);
  assert.match(handler, /documents\.owner_id/);
  assert.match(handler, /review_status: "pending"/);
  assert.match(migration, /enable row level security/);
  assert.match(migration, /review_status text not null default 'pending'/);
  assert.match(migration, /prevent_client_feedback_approval/);
  assert.match(migration, /review_status = 'pending'/);
  assert.match(exporter, /AI_TRAINING_EXPORT_REVIEWED !== "true"/);
  assert.match(exporter, /\.eq\("allow_training", true\)/);
  assert.match(exporter, /\.eq\("review_status", "approved"\)/);
  assert.match(exporter, /\.neq\("outcome", "uncertain"\)/);
  assert.match(exporter, /train\.length >= 100 && validation\.length >= 20/);
  assert.match(exporter, /train\.jsonl/);
  assert.match(exporter, /validation\.jsonl/);
  assert.match(exporter, /const systemInstruction = \{\s*role: "system"/);
  assert.match(exporter, /analysis\.document_id/);
  assert.match(exporter, /\.update\(splitKey\)/);
  assert.doesNotMatch(exporter, /aiplatform|tuningJobs\.create|deployModel/);
  assert.match(migration, /new\.review_status <> 'pending'/);
});

test("auth screens do not expose unverified demo credentials or hard-coded Supabase project ids", async () => {
  const login = await read("../src/routes/login.tsx");
  const register = await read("../src/routes/register.tsx");
  const callback = await read("../src/routes/auth.callback.tsx");
  const forgot = await read("../src/routes/forgot-password.tsx");
  const verify = await read("../src/routes/verify-email.tsx");
  const lovable = await read("../src/integrations/lovable/index.ts");
  for (const source of [login, register]) {
    assert.doesNotMatch(source, /demo@plagishield\.ai|DemoPassword123|handleDemoLogin|efqiekytujylkcnlxnod/);
    assert.match(source, /APP_URLS\.authCallback/);
    assert.match(source, /https:\/\/plagishieldai\.vercel\.app/);
  }
  assert.match(callback, /exchangeCodeForSession\(code\)/);
  assert.match(callback, /setSession\(/);
  assert.match(forgot, /try \{[\s\S]*resetPasswordForEmail[\s\S]*finally/);
  assert.match(verify, /emailRedirectTo: APP_URLS\.authCallback/);
  assert.doesNotMatch(lovable, /efqiekytujylkcnlxnod|auth\/v1\/settings/);
});

test("humanizer does not fabricate a human-authorship score or promise detector evasion", async () => {
  const server = await read("../src/lib/gemini.server.ts");
  const route = await read("../src/routes/humanizer.tsx");
  assert.doesNotMatch(server, /estimatedHumanScore/);
  assert.doesNotMatch(route, /Human Flow|estimatedHumanScore/);
  assert.match(server, /Do not attempt to evade AI-writing detectors/);
});

test("Gemini-generated summaries are not used as literal plagiarism source documents", async () => {
  const engine = await read("../src/lib/analysis-engine.server.ts");
  assert.doesNotMatch(engine, /geminiSearchCandidates|docGeminiWeb/);
  assert.match(engine, /truncated: textTruncated/);
  assert.match(engine, /experimental writing-pattern review/i);
});

test("citation lookup preserves the difference between not found and index unavailable", async () => {
  const engine = await read("../src/lib/analysis-engine.server.ts");
  const pdf = await read("../src/lib/report-pdf.ts");
  assert.match(engine, /verification_status: "verified" \| "not_found" \| "unavailable"/);
  assert.match(engine, /status: "complete" \| "partial" \| "unavailable" \| "no_references"/);
  assert.match(engine, /score: null/);
  assert.match(pdf, /Citation verification is incomplete/);
  assert.match(pdf, /value: citationAssessed \? `\$\{cit\.toFixed\(0\)\}%` : "N\/A"/);
});


test("analysis detail screen and quick PDF do not turn unavailable citation checks into zero", async () => {
  const analysis = await read("../src/routes/analysis.tsx");
  assert.match(analysis, /status\?: "complete" \| "partial" \| "unavailable" \| "no_references"/);
  assert.match(analysis, /results\.citations\?\.status === "partial"/);
  assert.match(analysis, /Citation verification is incomplete/);
  assert.match(analysis, /Citation health was not assessed/);
  assert.match(analysis, /: null,/);
});

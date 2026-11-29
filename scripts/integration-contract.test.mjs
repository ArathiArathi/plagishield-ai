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

test("analysis queue uses an atomic pending-to-processing claim", async () => {
  const source = await read("../src/lib/analysis.functions.ts");
  const queue = source.slice(source.indexOf("export const processQueue"));
  assert.match(queue, /\.eq\("status", "pending"\)[\s\S]*?\.select\("id"\)/);
  assert.match(queue, /if \(!claimed\) return \{ started: false as const, reason: "claimed" as const \}/);
  assert.match(queue, /const res = await execute\(ctx/);
  assert.match(queue, /return \{ started: true as const, \.\.\.res \}/);
});

test("analysis page does not update processing status before the worker validates the request", async () => {
  const source = await read("../src/routes/analysis.tsx");
  assert.doesNotMatch(source, /Immediately mark as processing/);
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

test("deployment configuration no longer opts into the vulnerable TanStack override", async () => {
  const source = await read("../vercel.json");
  assert.doesNotMatch(source, /DANGEROUSLY_DEPLOY_VULNERABLE_TANSTACK_START_XSS/);
});

test("all first-level app routes exist for sidebar navigation and 404 recovery links", async () => {
  const tree = await read("../src/components/layout/AppSidebar.tsx");
  const root = await read("../src/routes/__root.tsx");
  const routeFiles = [
    "analysis", "analytics", "dashboard", "documents", "humanizer", "references",
    "reports", "repository", "settings",
  ];
  for (const name of routeFiles) {
    const route = await read(`../src/routes/${name}.tsx`);
    assert.match(route, /createFileRoute\(/, `${name} route should declare a TanStack file route`);
  }
  assert.match(tree, /to=\{item\.url\}/);
  assert.match(root, /to="\/analysis"/);
});

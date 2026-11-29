import { timingSafeEqual } from "node:crypto";
import process from "node:process";
import { createFileRoute } from "@tanstack/react-router";
import { processBackgroundAnalysisQueue } from "@/lib/analysis.functions";

function matchesWorkerSecret(provided: string, expected: string): boolean {
  const providedBytes = new TextEncoder().encode(provided);
  const expectedBytes = new TextEncoder().encode(expected);
  return providedBytes.length === expectedBytes.length &&
    timingSafeEqual(providedBytes, expectedBytes);
}

export const Route = createFileRoute("/api/cron/analysis-worker")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const expectedSecret = process.env.ANALYSIS_WORKER_SECRET;
        if (!expectedSecret || expectedSecret.length < 32) {
          return Response.json({ ok: false, error: "Background analysis worker is not configured." }, {
            status: 503, headers: { "Cache-Control": "no-store" },
          });
        }

        const authorization = request.headers.get("authorization") ?? "";
        const providedSecret = authorization.startsWith("Bearer ")
          ? authorization.slice("Bearer ".length) : "";
        if (!providedSecret || !matchesWorkerSecret(providedSecret, expectedSecret)) {
          return Response.json({ ok: false, error: "Unauthorized." }, {
            status: 401, headers: { "Cache-Control": "no-store" },
          });
        }

        try {
          const result = await processBackgroundAnalysisQueue();
          return Response.json({ ok: true, ...result }, {
            headers: { "Cache-Control": "no-store" },
          });
        } catch (error) {
          console.error("[Background Analysis Worker] Invocation failed:", error);
          return Response.json({ ok: false, error: "Background analysis worker invocation failed." }, {
            status: 500, headers: { "Cache-Control": "no-store" },
          });
        }
      },
    },
  },
});

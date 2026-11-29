import { describe, expect, it } from "bun:test";
import { checkRateLimit, RATE_LIMITS, resetRateLimit } from "../rate-limiter.server";
import { sanitizePdfText } from "../report-pdf";
import { resolveGeminiApiKey } from "../gemini.server";

describe("Security Protocols & Rate Limiting", () => {
  it("enforces sliding-window rate limit on Gemini AI operations and recovers after reset", () => {
    const testUser = "pentest-user-001";
    resetRateLimit(testUser, RATE_LIMITS.GEMINI_AI.actionName);

    for (let i = 0; i < RATE_LIMITS.GEMINI_AI.maxRequests; i++) {
      const res = checkRateLimit(testUser, RATE_LIMITS.GEMINI_AI);
      expect(res.isAllowed).toBe(true);
    }

    const blocked = checkRateLimit(testUser, RATE_LIMITS.GEMINI_AI);
    expect(blocked.isAllowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(blocked.message).toContain("Rate limit exceeded");

    resetRateLimit(testUser, RATE_LIMITS.GEMINI_AI.actionName);
    const afterReset = checkRateLimit(testUser, RATE_LIMITS.GEMINI_AI);
    expect(afterReset.isAllowed).toBe(true);
  });

  it("enforces sliding-window rate limit on Analysis Engine runs", () => {
    const testUser = "pentest-user-002";
    resetRateLimit(testUser, RATE_LIMITS.ANALYSIS_RUN.actionName);

    for (let i = 0; i < RATE_LIMITS.ANALYSIS_RUN.maxRequests; i++) {
      expect(checkRateLimit(testUser, RATE_LIMITS.ANALYSIS_RUN).isAllowed).toBe(true);
    }

    const blocked = checkRateLimit(testUser, RATE_LIMITS.ANALYSIS_RUN);
    expect(blocked.isAllowed).toBe(false);
    resetRateLimit(testUser, RATE_LIMITS.ANALYSIS_RUN.actionName);
  });

  it("sanitizes control characters and null bytes from untrusted PDF/report inputs", () => {
    const malicious = "Normal text\0\x01\x07\x1F with quotes \u201Chello\u201D";
    const cleaned = sanitizePdfText(malicious);
    expect(cleaned).not.toContain("\0");
    expect(cleaned).not.toContain("\x01");
    expect(cleaned).toBe('Normal text with quotes "hello"');
  });

  it("never resolves empty or whitespace-only Gemini API keys", () => {
    const prev = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "   ";
    expect(() => resolveGeminiApiKey()).toThrow("Gemini API key is not configured");
    if (prev !== undefined) process.env.GEMINI_API_KEY = prev;
    else delete process.env.GEMINI_API_KEY;
  });
});


// Regression guards for the source-level integration contracts that previously
// allowed privileged Supabase operations to silently use a publishable key.
describe("Analysis queue ownership", () => {
  it("does not claim pending jobs before the guarded worker validates ownership", async () => {
    const { readFile } = await import("node:fs/promises");
    const source = await readFile(
      new URL("../analysis.functions.ts", import.meta.url),
      "utf8",
    );
    const queueHandler = source.slice(source.indexOf("export const processQueue"));
    expect(queueHandler).toContain("return execute(ctx");
    expect(queueHandler).not.toContain('.eq("status", "pending")\n      .select("id")');
  });
});

describe("Supabase integration configuration", () => {
  it("requires a dedicated service-role key for admin operations", async () => {
    const { readFile } = await import("node:fs/promises");
    const source = await readFile(
      new URL("../../integrations/supabase/client.server.ts", import.meta.url),
      "utf8",
    );
    expect(source).toContain("process.env.SUPABASE_SERVICE_ROLE_KEY");
    expect(source).not.toContain("process.env.SUPABASE_PUBLISHABLE_KEY");
    expect(source).not.toContain("process.env.VITE_SUPABASE_PUBLISHABLE_KEY");
  });

  it("does not let auth middleware silently fall back to service-role credentials", async () => {
    const { readFile } = await import("node:fs/promises");
    const source = await readFile(
      new URL("../../integrations/supabase/auth-middleware.ts", import.meta.url),
      "utf8",
    );
    expect(source).toContain("VITE_SUPABASE_PUBLISHABLE_KEY");
    expect(source).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
  });
});

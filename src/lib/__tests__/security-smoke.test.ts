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
    expect(() => resolveGeminiApiKey()).toThrow("Gemini AI is not configured on this deployment");
    if (prev !== undefined) process.env.GEMINI_API_KEY = prev;
    else delete process.env.GEMINI_API_KEY;
  });
});

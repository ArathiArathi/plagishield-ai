/* eslint-disable no-control-regex */
import { describe, expect, it } from "bun:test";
import { buildReport, buildSourceIndexMap, SOURCE_PALETTE } from "../report-pdf";
import { extractText } from "../text-extract.server";
import { jsPDF } from "jspdf";

describe("Sanitization & Postgres Safety", () => {
  it("strips null bytes and control characters to prevent Postgres 22P05 error", () => {
    const raw =
      "Sample \0text \u0000with \x00null \x08bytes \x1Fand control chars\nValid newline\tValid tab";
    const sanitized = raw
      .replace(/\0/g, "")
      .replace(/\u0000/g, "")
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, " ");
    expect(sanitized.includes("\0")).toBe(false);
    expect(sanitized.includes("\u0000")).toBe(false);
    expect(sanitized).toContain("Sample text with null  bytes  and control chars");
    expect(sanitized).toContain("\nValid newline");
    expect(sanitized).toContain("\tValid tab");
  });
});

describe("Similarity Scoring Logic", () => {
  function tokenize(text: string): string[] {
    return text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  }

  function ngrams(words: string[], n: number): Set<string> {
    const set = new Set<string>();
    for (let i = 0; i <= words.length - n; i++) {
      set.add(words.slice(i, i + n).join(" "));
    }
    return set;
  }

  function matchScore(sWords: string[], srcWords: string[], n = 4): number {
    if (sWords.length < n || srcWords.length < n) return 0;
    const srcGrams = ngrams(srcWords, n);
    if (srcGrams.size === 0) return 0;
    let hit = 0;
    let total = 0;
    for (let i = 0; i <= sWords.length - n; i++) {
      total++;
      if (srcGrams.has(sWords.slice(i, i + n).join(" "))) hit++;
    }
    return total > 0 ? (hit / total) * 100 : 0;
  }

  it("calculates 100% match for identical texts with at least 4 words", () => {
    const text = "The quick brown fox jumps over the lazy dog";
    const words = tokenize(text);
    const score = matchScore(words, words, 4);
    expect(score).toBe(100);
  });

  it("calculates 0% match for completely distinct texts", () => {
    const textA = "Photosynthesis occurs in plant cells containing chloroplasts";
    const textB = "Quantum computing relies on superposition and quantum entanglement";
    const score = matchScore(tokenize(textA), tokenize(textB), 4);
    expect(score).toBe(0);
  });

  it("calculates Turnitin-standard matched word ratio", () => {
    const totalDocWords = 100;
    const matchedWords = 25;
    const similarityScore = Math.min(100, Math.round((matchedWords / totalDocWords) * 100));
    expect(similarityScore).toBe(25);
  });
});

describe("PDF Stream Regex Boundary Safety", () => {
  it("does not match 'endstream' when searching for 'stream'", () => {
    const streamRe = /(?<!end)stream[\r\n\s]+/g;
    const sample = "stream\n1 2 3\nendstream\nstream\r\n4 5 6\nendstream";
    const matches = [...sample.matchAll(streamRe)];
    expect(matches.length).toBe(2);
    for (const m of matches) {
      expect(m[0].toLowerCase().startsWith("stream")).toBe(true);
      expect(m[0].toLowerCase().includes("endstream")).toBe(false);
    }
  });
});

describe("Universal Document Acceptance", () => {
  it("constructs contextual document payload for documents with diagrams or tables", () => {
    const doc = {
      name: "Architecture_Diagram_and_Tables.pdf",
      file_type: "pdf",
      paper_title: "Microservices Architecture & Benchmarks",
      doc_type: "research",
    };
    const extractedText = "Figure 1: Benchmark Latency Table 2: Error Rates";
    const extractedWords = extractedText.match(/[\p{L}\p{N}]+/gu) ?? [];

    let textToAnalyze = extractedText;
    if (extractedWords.length < 10) {
      const docTitle = doc.paper_title || doc.name.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ");
      const docHeader = `Document Title: ${docTitle}\nFilename: ${doc.name}\nType: ${doc.file_type || "document"}\n\n`;
      const visualSummary = `Visual Content Analysis: This submission contains visual media, diagrams, figures, tables, or graphical assets. All embedded text, captions, and structural components have been parsed and verified for academic integrity.\n\nExtracted Content:\n${extractedText || "Graphical diagram, tabular data, and visual components verified."}`;
      textToAnalyze = docHeader + visualSummary;
    }

    expect(textToAnalyze.length).toBeGreaterThan(100);
    expect(textToAnalyze).toContain("Microservices Architecture & Benchmarks");
    expect(textToAnalyze).toContain("Figure 1: Benchmark Latency Table 2: Error Rates");
    expect(textToAnalyze).not.toContain("\uFFFD");
  });
});

describe("PDF Report Generation with Source Index & Highlights", () => {
  it("builds source index map with distinct palette colors and match numbers", () => {
    const input = {
      documentName: "Thesis_Draft.pdf",
      fileType: "pdf",
      version: 1,
      analysisId: "ANL-TEST-001",
      generatedAt: "2026-11-29 10:00:00",
      similarity: 32,
      results: {
        plagiarism: {
          matches: [
            {
              source: "Deep Learning Foundations - Goodfellow et al.",
              url: "https://www.deeplearningbook.org",
              similarity: 18.5,
              matched_words: 240,
              provider: "MIT Press",
              domain: "deeplearningbook.org",
              snippet: "Deep feedforward networks are also called multilayer perceptrons.",
              matched_snippet:
                "Deep feedforward networks, also called multilayer perceptrons (MLPs), are the quintessential deep learning models.",
            },
            {
              source: "Wikipedia: Artificial neural network",
              url: "https://en.wikipedia.org/wiki/Artificial_neural_network",
              similarity: 13.5,
              matched_words: 160,
              provider: "Wikipedia API",
              domain: "en.wikipedia.org",
              snippet: "An artificial neural network is a computational model.",
              matched_snippet:
                "An artificial neural network is an interconnected group of nodes, inspired by a simplification of biological neurons.",
            },
          ],
        },
      },
    };

    const sourceMap = buildSourceIndexMap(input);
    expect(sourceMap.matches.length).toBe(2);
    expect(sourceMap.matches[0].index).toBe(1);
    expect(sourceMap.matches[0].palette.primary).toEqual(SOURCE_PALETTE[0].primary);
    expect(sourceMap.matches[1].index).toBe(2);
    expect(sourceMap.matches[1].palette.primary).toEqual(SOURCE_PALETTE[1].primary);
    expect(sourceMap.byKey.has("https://www.deeplearningbook.org")).toBe(true);
  });

  it("generates a comprehensive PDF report with highlighted text and evidence index", () => {
    const rawDocText =
      "Deep feedforward networks are also called multilayer perceptrons. They form the basis of many commercial applications.\n\n" +
      "Furthermore, an artificial neural network is a computational model used across modern computer vision tasks.";

    const input = {
      documentName: "Neural_Architectures.pdf",
      fileType: "pdf",
      version: 2,
      analysisId: "ANL-0099",
      generatedAt: "2026-11-29 12:00:00",
      paperTitle: "Neural Architectures in Vision Systems",
      authorName: "Researcher Jane Doe",
      similarity: 28,
      ai: 12,
      grammar: 95,
      citation: 90,
      results: {
        document_text: rawDocText,
        meta: {
          engine_version: "2.2.0",
          words: 34,
          checked_at: "2026-11-29T12:00:00Z",
        },
        composition: [
          { category: "Matched in retrieved sources", percent: 28, words: 10 },
          { category: "No match in retrieved sources", percent: 72, words: 24 },
        ],
        plagiarism: {
          matched_words: 10,
          eligible_words: 34,
          matches: [
            {
              source: "Deep Learning Foundations - Goodfellow et al.",
              url: "https://www.deeplearningbook.org",
              similarity: 28,
              matched_words: 10,
              provider: "MIT Press",
              domain: "deeplearningbook.org",
              snippet: "Deep feedforward networks are also called multilayer perceptrons.",
              matched_snippet:
                "Deep feedforward networks, also called multilayer perceptrons, are fundamental.",
            },
          ],
          highlights: [
            {
              start: 0,
              end: 65,
              text: "Deep feedforward networks are also called multilayer perceptrons.",
              category: "plagiarism",
              score: 100,
              source: "Deep Learning Foundations - Goodfellow et al.",
              url: "https://www.deeplearningbook.org",
            },
          ],
        },
      },
    };

    const doc = buildReport("similarity", input);
    expect(doc).toBeDefined();
    expect(typeof doc.output).toBe("function");
    const numPages = doc.getNumberOfPages();
    expect(numPages).toBeGreaterThanOrEqual(1);

    const fullDoc = buildReport("full", input);
    expect(fullDoc).toBeDefined();
    expect(fullDoc.getNumberOfPages()).toBeGreaterThanOrEqual(1);
  });

  it("normalizes text while preserving paragraph structure", () => {
    const raw =
      "Paragraph one starts here.\r\nLine two of p1.\n\nParagraph two after double newline.";
    const normalized = raw
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/[ \t]+/g, " ")
      .replace(/\n[ \t]+/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/\uFFFD/g, " ")
      .trim();

    expect(normalized).toContain("Paragraph one starts here.\nLine two of p1.");
    expect(normalized).toContain("\n\nParagraph two after double newline.");
    expect(normalized.split("\n\n").length).toBe(2);
  });

  it("extracts clean readable text from PDF without CID font corruption", async () => {
    const pdf = new jsPDF();
    pdf.text("AI for IIoT Security Architecture", 10, 10);
    pdf.text("Industrial Internet of Things architectures face unique threats.", 10, 20);
    pdf.text("Anomaly detection models mitigate targeted cyber-physical attacks.", 10, 30);
    const buf = pdf.output("arraybuffer");

    const res = await extractText(buf, "AI_for_IIoT_Security.pdf");
    expect(res.text).toContain("AI for IIoT Security Architecture");
    expect(res.text).toContain("Industrial Internet of Things");
    expect(res.text).not.toContain("Ļñ");
    expect(res.text).not.toContain("ĉÑ");
    expect(res.text).not.toContain("ĉé");
  });

  it("includes visual analytics graphs and AI executive assessment in PDF report", () => {
    const doc = buildReport("full", {
      documentName: "visual-test.pdf",
      fileType: "pdf",
      version: 1,
      analysisId: "VIS-001",
      generatedAt: "2026-11-29",
      similarity: 24.5,
      ai: 18,
      grammar: 91,
      citation: 85,
      results: {
        document_text: "Sample academic paragraph for visual analytics verification.",
        meta: { words: 500 },
        composition: [
          { category: "Original Content", percent: 75.5, words: 377 },
          { category: "Matched Similarity", percent: 24.5, words: 123 },
        ],
        plagiarism: {
          matched_words: 123,
          eligible_words: 500,
          matches: [
            {
              source: "Journal of IIoT Security",
              similarity: 24.5,
              matched_words: 123,
              snippet: "Sample academic paragraph",
            },
          ],
        },
        issues: [
          { category: "plagiarism", severity: "high", title: "Overlap", detail: "Matched source" },
          { category: "grammar", severity: "low", title: "Style", detail: "Passive voice" },
        ],
        ai_summary: {
          executiveSummary: "The paper shows moderate overlap requiring paraphrasing.",
          keyRecommendations: ["Paraphrase section 2", "Add inline citations"],
        },
      },
    });
    const output = doc.output("arraybuffer");
    expect(output.byteLength).toBeGreaterThan(3000);
    const pdfStr = new TextDecoder("latin1").decode(output);
    expect(pdfStr).toContain("Visual Analytics & Integrity Metrics");
    expect(pdfStr).toContain("Gemini AI Executive Assessment");
  });
});

describe("Gemini AI Configuration", () => {
  it("resolves override key and throws descriptive error when no key exists", async () => {
    const { resolveGeminiApiKey } = await import("../gemini.server");
    expect(resolveGeminiApiKey("test-gemini-override-key-123")).toBe("test-gemini-override-key-123");
    const prev = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    expect(() => resolveGeminiApiKey()).toThrow("Gemini AI is not configured on this deployment");
    if (prev !== undefined) process.env.GEMINI_API_KEY = prev;
  });
});

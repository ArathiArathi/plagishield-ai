/* eslint-disable no-control-regex */
import { jsPDF } from "jspdf";
import {
  buildSegments,
  resolvePercentScore,
  resolveWordCount,
  SIMILARITY_BASIS_LABEL,
  type Highlight,
  type SimilarityScoreBasis,
} from "@/components/analysis/analysis-shared";

/* ------------------------------------------------------------------ types */

export type PdfHighlight = {
  start?: number;
  end?: number;
  text?: string;
  category?: string;
  score?: number;
  source?: string;
  url?: string;
  note?: string;
  matched_snippet?: string;
  provider?: string;
  alternate_sources?: Array<{ source: string; url?: string; type: string }>;
};

export type PdfCompositionSlice = { category: string; percent: number; words: number };

export type PdfIssue = {
  category?: string;
  severity?: string;
  title?: string;
  detail?: string;
  excerpt?: string;
};

export type ReportResults = {
  text_excerpt?: string;
  document_text?: string;
  meta?: {
    engine_version?: string;
    extraction?: string;
    words?: number;
    sentences?: number;
    characters?: number;
    truncated?: boolean;
    character_limit?: number;
    sources_queried?: number;
    checked_at?: string;
  };
  plagiarism?: {
    matched_words?: number;
    eligible_words?: number;
    excluded_words?: number;
    matches?: Array<{
      source?: string;
      url?: string;
      similarity?: number;
      snippet?: string;
      type?: string;
      matched_snippet?: string;
      provider?: string;
      matched_words?: number;
      match_count?: number;
      match_strength?: number;
      domain?: string;
    }>;
    highlights?: PdfHighlight[];
    source_coverage?: {
      sources_retrieved?: number;
      providers?: string[];
      matching_method?: string;
      limitation?: string;
    };
  };
  ai_detection?: { confidence?: string; reasoning?: string; highlights?: PdfHighlight[] };
  grammar?: {
    issues?: Array<{ type?: string; severity?: string; text?: string; suggestion?: string }>;
    highlights?: PdfHighlight[];
  };
  citations?: {
    status?: "complete" | "partial" | "unavailable" | "no_references";
    total?: number;
    verified?: number;
    issues?: string[];
    highlights?: PdfHighlight[];
  };
  composition?: PdfCompositionSlice[];
  issues?: PdfIssue[];
  ai_summary?: {
    executiveSummary?: string;
    keyRecommendations?: string[];
  };
};

export type ReportInput = {
  documentName: string;
  fileType: string;
  version: number | string;
  analysisId: string;
  generatedAt: string;
  docType?: string | null;
  authorName?: string | null;
  paperTitle?: string | null;
  similarity: number | null;
  similarityBasis?: SimilarityScoreBasis;
  ai?: number | null;
  grammar?: number | null;
  citation?: number | null;
  results: ReportResults;
};

export type ReportKind = "similarity" | "ai" | "grammar" | "citation" | "full";

/* ------------------------------------------------------------- primitives */

const NAVY: [number, number, number] = [16, 36, 71];
const ACCENT: [number, number, number] = [37, 99, 235];
const MUTED: [number, number, number] = [110, 122, 140];
const LINE: [number, number, number] = [222, 228, 236];

const M = 15; // page margin
const W = 210;
const H = 297;

type Ctx = { doc: jsPDF; y: number; title: string; input: ReportInput; page: number };

export function sanitizePdfText(str: unknown): string {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/[\u201C\u201D\u201E\u201F\u00AB\u00BB]/g, '"')
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u2014]/g, " -- ")
    .replace(/[\u2013]/g, "-")
    .replace(/[\u2026]/g, "...")
    .replace(/[\u2022]/g, "* ")
    .replace(/[\u00B7]/g, "|")
    .replace(/[\u2212]/g, "-")
    .replace(/\u00A0/g, " ")
    .replace(/\0/g, "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
}

function header(ctx: Ctx) {
  const { doc } = ctx;
  doc.setFillColor(...NAVY);
  doc.rect(0, 0, W, 22, "F");

  // Logo shield crest
  doc.setFillColor(...ACCENT);
  doc.roundedRect(M, 5.5, 9, 11, 2, 2, "F");
  doc.setFillColor(255, 255, 255);
  doc.setFont("helvetica", "bold").setFontSize(7.5);
  doc.text("P", M + 4.5, 13, { align: "center" });

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold").setFontSize(13);
  doc.text("PlagiShield AI", M + 12.5, 12);
  doc.setFont("helvetica", "normal").setFontSize(8);
  doc.setTextColor(200, 214, 235);
  doc.text("Document Similarity & Writing Review", M + 12.5, 17.5);

  doc.setFont("helvetica", "bold").setFontSize(10);
  doc.setTextColor(255, 255, 255);
  doc.text(sanitizePdfText(ctx.title), W - M, 12, { align: "right" });
  doc.setFont("helvetica", "normal").setFontSize(8);
  doc.setTextColor(200, 214, 235);
  const refId = String(ctx.input.analysisId || "ANL-001")
    .slice(0, 8)
    .toUpperCase();
  doc.text(`Ref ${refId}`, W - M, 17.5, { align: "right" });
  ctx.y = 30;
}

function footer(ctx: Ctx) {
  const { doc } = ctx;
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.3);
  doc.line(M, H - 16, W - M, H - 16);
  doc
    .setFont("helvetica", "normal")
    .setFontSize(7.5)
    .setTextColor(...MUTED);
  const docName = sanitizePdfText(ctx.input.documentName || "document");
  const genAt = sanitizePdfText(ctx.input.generatedAt || new Date().toLocaleString());
  doc.text(`${docName} · generated ${genAt}`, M, H - 11);
  doc.text(`Page ${ctx.page}`, W - M, H - 11, { align: "right" });
}

function newPage(ctx: Ctx) {
  footer(ctx);
  ctx.doc.addPage();
  ctx.page += 1;
  header(ctx);
}

function ensure(ctx: Ctx, needed: number) {
  if (ctx.y + needed > H - 22) newPage(ctx);
}

function sectionTitle(ctx: Ctx, text: string) {
  ensure(ctx, 30);
  const { doc } = ctx;
  doc.setFillColor(...ACCENT);
  doc.rect(M, ctx.y - 3.5, 2.5, 5.5, "F");
  doc
    .setFont("helvetica", "bold")
    .setFontSize(11)
    .setTextColor(...NAVY);
  doc.text(sanitizePdfText(text), M + 5, ctx.y);
  ctx.y += 5;
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.3);
  doc.line(M, ctx.y, W - M, ctx.y);
  ctx.y += 7;
}

function paragraph(
  ctx: Ctx,
  text: string,
  opts: { size?: number; color?: [number, number, number] } = {},
) {
  const { doc } = ctx;
  const safeText = sanitizePdfText(text);
  doc
    .setFont("helvetica", "normal")
    .setFontSize(opts.size ?? 9.5)
    .setTextColor(...(opts.color ?? [60, 70, 85]));
  const lines = doc.splitTextToSize(safeText, W - 2 * M) as string[];
  for (const line of lines) {
    ensure(ctx, 6);
    doc.text(line, M, ctx.y);
    ctx.y += 4.8;
  }
  ctx.y += 3;
}

function metaTable(ctx: Ctx, rows: Array<[string, string]>) {
  const { doc } = ctx;
  const labelWidth = 58;
  const valueWidth = W - 2 * M - labelWidth - 8;
  for (const [key, value] of rows) {
    doc.setFont("helvetica", "normal").setFontSize(8);
    const lines = doc.splitTextToSize(
      sanitizePdfText(value || "Not provided"),
      valueWidth,
    ) as string[];
    const rowH = Math.max(7, lines.length * 3.8 + 3);
    ensure(ctx, rowH + 2);
    const y = ctx.y;
    doc
      .setFont("helvetica", "bold")
      .setFontSize(8)
      .setTextColor(...NAVY);
    doc.text(sanitizePdfText(key), M + 3, y);
    doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(60, 70, 85);
    lines.forEach((line, index) => doc.text(line, M + labelWidth, y + index * 3.8));
    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.2);
    doc.line(M, y + rowH - 1, W - M, y + rowH - 1);
    ctx.y += rowH;
  }
  ctx.y += 5;
}

function table(
  ctx: Ctx,
  columns: Array<{ header: string; width: number; align?: "left" | "right" }>,
  rows: string[][],
) {
  const { doc } = ctx;
  const total = columns.reduce((s, c) => s + c.width, 0) || 1;
  const scale = (W - 2 * M) / total;
  const widths = columns.map((c) => Math.max(12, c.width * scale));

  const drawHead = () => {
    ensure(ctx, 12);
    doc.setFillColor(...NAVY);
    doc.rect(M, ctx.y, W - 2 * M, 7.5, "F");
    doc.setFont("helvetica", "bold").setFontSize(8).setTextColor(255, 255, 255);
    let x = M;
    columns.forEach((c, i) => {
      const right = c.align === "right";
      const headerText = sanitizePdfText(c.header);
      doc.text(headerText, right ? x + widths[i]! - 3 : x + 3, ctx.y + 5, {
        align: right ? "right" : "left",
      });
      x += widths[i]!;
    });
    ctx.y += 7.5;
  };

  drawHead();

  rows.forEach((row, ri) => {
    doc.setFont("helvetica", "normal").setFontSize(8);
    const cellLines = row.map((cell, i) => {
      const colWidth = Math.max(10, (widths[i] ?? 20) - 6);
      const safeText = sanitizePdfText(cell ?? "");
      return doc.splitTextToSize(safeText, colWidth) as string[];
    });
    const maxLineCount = Math.max(1, ...cellLines.map((l) => l.length));
    const rowH = Math.max(7, maxLineCount * 3.8 + 3);
    if (ctx.y + rowH > H - 22) {
      newPage(ctx);
      drawHead();
      doc.setFont("helvetica", "normal").setFontSize(8);
    }
    if (ri % 2 === 0) {
      doc.setFillColor(247, 249, 252);
      doc.rect(M, ctx.y, W - 2 * M, rowH, "F");
    }
    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.2);
    doc.line(M, ctx.y + rowH, W - M, ctx.y + rowH);
    let x = M;
    cellLines.forEach((lines, i) => {
      const right = columns[i]?.align === "right";
      doc.setTextColor(50, 60, 75);
      lines.forEach((l, li) => {
        doc.text(l, right ? x + widths[i]! - 3 : x + 3, ctx.y + 4.8 + li * 3.8, {
          align: right ? "right" : "left",
        });
      });
      x += widths[i]!;
    });
    ctx.y += rowH;
  });
  ctx.y += 6;
}

function titleCase(v: string) {
  return v.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/* ------------------------------------------- submission metadata */

/** Formats the header and title block matching the academic paper layout
 *  (Title, Authors, Affiliation, Abstract Callout, Keywords, Institutional Seal). */
function documentBlock(ctx: Ctx, input: ReportInput) {
  const docName = sanitizePdfText(input.documentName || "document");
  const refId = input.analysisId ? input.analysisId.slice(0, 8).toUpperCase() : "Not recorded";
  const rows: Array<[string, string]> = [
    ["Document filename", docName],
    ["Paper title", input.paperTitle || docName.replace(/\.[a-z0-9]+$/i, "")],
    ["Author", input.authorName || "Author not provided"],
    ["Submission type", input.docType ? titleCase(input.docType) : "Not provided"],
    [
      "Format & version",
      `${String(input.fileType || "Not recorded").toUpperCase()} · ${input.version ? `v${input.version}` : "version not recorded"}`,
    ],
    ["Analysis reference ID", refId],
    ["Analysis engine", input.results.meta?.engine_version || "Not recorded"],
    [
      "Word count",
      resolveWordCount(input.results.meta?.words)?.toLocaleString() ?? "Unavailable",
    ],
    ["Extracted text", input.results.meta?.extraction || "Not recorded"],
    ["Analysis generated", input.generatedAt || "Not recorded"],
  ];
  metaTable(ctx, rows);
}

/* ------------------------------------------- report sections */

/* ------------------------------------------- composition, highlights, issues */

/* ------------------------------------------- composition, highlights, issues */

export type SourcePaletteColor = {
  primary: [number, number, number];
  highlightFill: [number, number, number];
  badgeBg: [number, number, number];
  badgeText: [number, number, number];
  hex: string;
};

export const SOURCE_PALETTE: SourcePaletteColor[] = [
  {
    primary: [220, 38, 38], // 1: Coral Red
    highlightFill: [254, 226, 226],
    badgeBg: [220, 38, 38],
    badgeText: [255, 255, 255],
    hex: "#DC2626",
  },
  {
    primary: [37, 99, 235], // 2: Royal Blue
    highlightFill: [219, 234, 254],
    badgeBg: [37, 99, 235],
    badgeText: [255, 255, 255],
    hex: "#2563EB",
  },
  {
    primary: [217, 119, 6], // 3: Amber Orange
    highlightFill: [254, 243, 199],
    badgeBg: [217, 119, 6],
    badgeText: [255, 255, 255],
    hex: "#D97706",
  },
  {
    primary: [5, 150, 105], // 4: Emerald Green
    highlightFill: [209, 250, 229],
    badgeBg: [5, 150, 105],
    badgeText: [255, 255, 255],
    hex: "#059669",
  },
  {
    primary: [124, 58, 237], // 5: Purple
    highlightFill: [237, 233, 254],
    badgeBg: [124, 58, 237],
    badgeText: [255, 255, 255],
    hex: "#7C3AED",
  },
  {
    primary: [8, 145, 178], // 6: Cyan Teal
    highlightFill: [207, 250, 254],
    badgeBg: [8, 145, 178],
    badgeText: [255, 255, 255],
    hex: "#0891B2",
  },
  {
    primary: [192, 38, 211], // 7: Fuchsia
    highlightFill: [250, 232, 255],
    badgeBg: [192, 38, 211],
    badgeText: [255, 255, 255],
    hex: "#C026D3",
  },
  {
    primary: [79, 70, 229], // 8: Indigo
    highlightFill: [224, 231, 255],
    badgeBg: [79, 70, 229],
    badgeText: [255, 255, 255],
    hex: "#4F46E5",
  },
  {
    primary: [225, 29, 72], // 9: Rose
    highlightFill: [255, 228, 230],
    badgeBg: [225, 29, 72],
    badgeText: [255, 255, 255],
    hex: "#E11D48",
  },
  {
    primary: [71, 85, 105], // 10: Slate Blue
    highlightFill: [241, 245, 249],
    badgeBg: [71, 85, 105],
    badgeText: [255, 255, 255],
    hex: "#475569",
  },
];

const CATEGORY_CONFIG: Record<
  string,
  { label: string; badge: string; palette: SourcePaletteColor }
> = {
  plagiarism: {
    label: "Text similarity match",
    badge: "1",
    palette: SOURCE_PALETTE[0]!,
  },
  ai: {
    label: "Writing-pattern signal",
    badge: "AI",
    palette: {
      primary: [180, 83, 9],
      highlightFill: [254, 243, 199],
      badgeBg: [180, 83, 9],
      badgeText: [255, 255, 255],
      hex: "#B45309",
    },
  },
  grammar: {
    label: "Language & grammar issue",
    badge: "G",
    palette: {
      primary: [2, 132, 199],
      highlightFill: [224, 242, 254],
      badgeBg: [2, 132, 199],
      badgeText: [255, 255, 255],
      hex: "#0284C7",
    },
  },
  citation: {
    label: "Scholarly citation",
    badge: "C",
    palette: {
      primary: [124, 58, 237],
      highlightFill: [243, 232, 255],
      badgeBg: [124, 58, 237],
      badgeText: [255, 255, 255],
      hex: "#7C3AED",
    },
  },
};

export type SourceMatchItem = {
  index: number;
  source: string;
  url?: string;
  similarity: number;
  domain?: string;
  snippet?: string;
  matched_snippet?: string;
  type?: string;
  provider?: string;
  matched_words?: number;
  match_count?: number;
  palette: SourcePaletteColor;
};

export type HighlightLocation = {
  sourceIndex: number;
  badgeLabel: string;
  page: number;
  paragraph: number;
  textSnippet: string;
};

export type SourceIndexMap = {
  matches: SourceMatchItem[];
  byKey: Map<string, SourceMatchItem>;
};

export function buildSourceIndexMap(input: ReportInput): SourceIndexMap {
  const rawMatches = input.results.plagiarism?.matches ?? [];
  const matches: SourceMatchItem[] = [];
  const byKey = new Map<string, SourceMatchItem>();

  rawMatches.forEach((m, idx) => {
    const index = idx + 1;
    const palette = SOURCE_PALETTE[idx % SOURCE_PALETTE.length]!;
    const item: SourceMatchItem = {
      index,
      source: m.source || `Matched Source #${index}`,
      url: m.url,
      similarity: resolvePercentScore(m.similarity) ?? -1,
      domain: m.domain,
      snippet: m.snippet,
      matched_snippet: m.matched_snippet,
      type: m.type,
      provider: m.provider,
      matched_words: m.matched_words,
      match_count: m.match_count,
      palette,
    };
    matches.push(item);
    if (m.url) byKey.set(m.url.toLowerCase(), item);
    if (m.source) byKey.set(m.source.toLowerCase(), item);
  });

  return { matches, byKey };
}

function resolveHighlightSource(
  h: PdfHighlight,
  sourceMap: SourceIndexMap,
): SourceMatchItem | null {
  if (h.url && sourceMap.byKey.has(h.url.toLowerCase())) {
    return sourceMap.byKey.get(h.url.toLowerCase())!;
  }
  if (h.source && sourceMap.byKey.has(h.source.toLowerCase())) {
    return sourceMap.byKey.get(h.source.toLowerCase())!;
  }
  if (h.category === "plagiarism") {
    if (sourceMap.matches.length > 0) {
      return sourceMap.matches[0]!;
    }
    const nextIdx = sourceMap.matches.length + 1;
    const palette = SOURCE_PALETTE[(nextIdx - 1) % SOURCE_PALETTE.length]!;
    const newItem: SourceMatchItem = {
      index: nextIdx,
      source: h.source || "Retrieved external source",
      url: h.url,
      similarity: resolvePercentScore(h.score) ?? -1,
      snippet: h.text,
      matched_snippet: h.matched_snippet,
      type: h.note,
      provider: h.provider,
      palette,
    };
    sourceMap.matches.push(newItem);
    if (h.url) sourceMap.byKey.set(h.url.toLowerCase(), newItem);
    if (h.source) sourceMap.byKey.set(h.source.toLowerCase(), newItem);
    return newItem;
  }
  return null;
}

function compositionSection(ctx: Ctx, input: ReportInput) {
  const slices = (input.results.composition ?? []).filter((slice) => slice && slice.words >= 0);
  sectionTitle(ctx, "Compared Text Coverage");
  if (slices.length === 0) {
    paragraph(ctx, "No comparison coverage breakdown was recorded for this analysis.");
    return;
  }
  table(
    ctx,
    [
      { header: "Comparison result", width: 86 },
      { header: "Share of compared text", width: 48, align: "right" },
      { header: "Words", width: 28, align: "right" },
    ],
    slices.map((slice) => [
      slice.category,
      `${resolvePercentScore(slice.percent)?.toFixed(1) ?? "N/A"}%`,
      resolveWordCount(slice.words)?.toLocaleString() ?? "N/A",
    ]),
  );
  const excluded = resolveWordCount(input.results.plagiarism?.excluded_words);
  const eligible = resolveWordCount(input.results.plagiarism?.eligible_words);
  paragraph(
    ctx,
    eligible === null
      ? "The eligible-word count is unavailable. Excluded word counts are also shown as unavailable when not recorded."
      : `${eligible.toLocaleString()} words were included in the comparison. ${excluded === null ? "The excluded-word count is unavailable" : `${excluded.toLocaleString()} words`} in clearly quoted passages, inline citation markers or the detected reference section were excluded from the score.`,
    { size: 7.5, color: MUTED },
  );
}

function legendRow(ctx: Ctx, categories: string[], sourceMap: SourceIndexMap) {
  const { doc } = ctx;
  ensure(ctx, 16);
  let x = M;

  doc
    .setFont("helvetica", "normal")
    .setFontSize(7.5)
    .setTextColor(...MUTED);

  // If plagiarism is enabled, show the numbered source pills
  if (categories.includes("plagiarism")) {
    if (sourceMap.matches.length > 0) {
      for (const m of sourceMap.matches.slice(0, 6)) {
        const badgeText = `[${m.index}]`;
        const labelText = `${badgeText} ${m.source.length > 24 ? m.source.slice(0, 24) + "..." : m.source} (${m.similarity.toFixed(1)}%)`;
        doc.setFont("helvetica", "bold").setFontSize(7.5);
        const w = doc.getTextWidth(labelText) + 6;
        if (x + w > W - M) {
          x = M;
          ctx.y += 6;
          ensure(ctx, 8);
        }
        // Badge indicator
        doc.setFillColor(...m.palette.badgeBg);
        doc.roundedRect(x, ctx.y - 3, 5, 4, 0.8, 0.8, "F");
        doc.setTextColor(255, 255, 255);
        doc.setFont("helvetica", "bold").setFontSize(6.5);
        doc.text(String(m.index), x + 2.5, ctx.y, { align: "center" });

        // Label
        doc.setTextColor(...NAVY);
        doc.setFont("helvetica", "normal").setFontSize(7.5);
        const srcText = `${m.source.length > 22 ? m.source.slice(0, 22) + "..." : m.source} (${m.similarity.toFixed(1)}%)`;
        doc.text(srcText, x + 6.5, ctx.y);
        x += 7 + doc.getTextWidth(srcText) + 5;
      }
    } else {
      doc.setFillColor(230, 245, 235);
      doc.roundedRect(x, ctx.y - 3, 4, 4, 0.8, 0.8, "F");
      doc.setTextColor(22, 101, 52);
      doc.text("Original content — No external match", x + 6, ctx.y);
      x += 6 + doc.getTextWidth("Original content — No external match") + 8;
    }
  }

  // Non-plagiarism categories (AI, Grammar, Citation)
  for (const cat of categories) {
    if (cat === "plagiarism") continue;
    const cfg = CATEGORY_CONFIG[cat];
    if (!cfg) continue;
    const label = cfg.label;
    const badgeText = cfg.badge;
    const itemW = 8 + doc.getTextWidth(label) + 6;
    if (x + itemW > W - M) {
      x = M;
      ctx.y += 6;
      ensure(ctx, 8);
    }
    doc.setFillColor(...cfg.palette.badgeBg);
    doc.roundedRect(x, ctx.y - 3, 6, 4, 0.8, 0.8, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold").setFontSize(6);
    doc.text(badgeText, x + 3, ctx.y, { align: "center" });

    doc.setTextColor(60, 70, 85);
    doc.setFont("helvetica", "normal").setFontSize(7.5);
    doc.text(label, x + 7.5, ctx.y);
    x += 8 + doc.getTextWidth(label) + 6;
  }

  ctx.y += 8;
}

function highlightedBody(
  ctx: Ctx,
  input: ReportInput,
  categories: string[],
  sourceMap: SourceIndexMap,
  locations: HighlightLocation[],
) {
  const raw = input.results.document_text || input.results.text_excerpt || "";
  const highlights = ([] as PdfHighlight[])
    .concat(input.results.plagiarism?.highlights ?? [])
    .concat(input.results.ai_detection?.highlights ?? [])
    .concat(input.results.grammar?.highlights ?? [])
    .concat(input.results.citations?.highlights ?? [])
    .filter((h) => categories.includes(String(h.category)));

  sectionTitle(ctx, "Submission Text — Annotated Document");
  if (!raw.trim()) {
    paragraph(
      ctx,
      "The extracted submission text is not stored for this analysis, so in-text highlighting is unavailable. Re-analyze the document to generate full annotations.",
    );
    return;
  }

  if (!input.results.document_text) {
    paragraph(
      ctx,
      "This older saved analysis contains only a text excerpt. Re-run the analysis to export the complete extracted submission. Original formatting, layout, and embedded images are not retained by the text extractor.",
      { size: 7.5, color: MUTED },
    );
  } else if (input.results.meta?.truncated) {
    paragraph(
      ctx,
      `The first ${Number(input.results.meta.character_limit ?? 120000).toLocaleString()} characters were analyzed and are reproduced below. Original page layout, embedded images and typography are not retained by the text extractor.`,
      { size: 7.5, color: MUTED },
    );
  } else {
    paragraph(
      ctx,
      "The complete extracted submission text is reproduced below in reading order. Matching passages are color-coded with numbered badges corresponding to the Matched Sources Index.",
      { size: 7.5, color: MUTED },
    );
  }

  legendRow(ctx, categories, sourceMap);

  const text = raw;
  const segments = buildSegments(text, highlights as unknown as Highlight[]);

  const { doc } = ctx;
  const lineH = 4.4;
  const setBody = () => doc.setFont("helvetica", "normal").setFontSize(8);
  setBody();

  let x = M;
  let paragraphCounter = 1;
  let lastHighlighted = false;
  let lastHighlightBadge = "";

  ensure(ctx, 14);

  for (const seg of segments) {
    const isHl = Boolean(seg.highlight);
    let palette: SourcePaletteColor = SOURCE_PALETTE[0]!;
    let badgeLabel = "";

    if (seg.highlight) {
      if (seg.highlight.category === "plagiarism") {
        const srcItem = resolveHighlightSource(seg.highlight, sourceMap);
        badgeLabel = String(srcItem?.index ?? 1);
        palette = srcItem?.palette ?? SOURCE_PALETTE[0]!;
      } else {
        const cfg = CATEGORY_CONFIG[seg.highlight.category] ?? CATEGORY_CONFIG.plagiarism!;
        badgeLabel = cfg.badge;
        palette = cfg.palette;
      }
    }

    const safeSegmentText = sanitizePdfText(seg.text);
    // Split into tokens while keeping whitespace and newlines
    const tokens = safeSegmentText.split(/(\r?\n\r?\n|\r?\n|\s+)/).filter((t) => t !== "");

    // If this segment is highlighted and wasn't highlighted before (or switched to a new source),
    // we place an inline badge indicator!
    const isNewHighlight = isHl && (!lastHighlighted || lastHighlightBadge !== badgeLabel);
    let badgePlaced = false;

    for (let ti = 0; ti < tokens.length; ti++) {
      const tk = tokens[ti]!;

      // Handle paragraph breaks (\n\n)
      if (/\n\s*\n/.test(tk)) {
        paragraphCounter++;
        x = M;
        ctx.y += lineH + 3.2; // Clean paragraph spacing
        if (ctx.y > H - 24) {
          newPage(ctx);
          setBody();
        }
        continue;
      }

      // Handle single newline (\n)
      if (/\n/.test(tk)) {
        x = M;
        ctx.y += lineH;
        if (ctx.y > H - 24) {
          newPage(ctx);
          setBody();
        }
        continue;
      }

      // Handle horizontal spaces
      if (/^\s+$/.test(tk)) {
        if (x > M) {
          x += doc.getTextWidth(" ");
        }
        continue;
      }

      // If we need to place the badge at the start of this highlighted word sequence
      if (isNewHighlight && !badgePlaced) {
        doc.setFont("helvetica", "bold").setFontSize(6.5);
        const badgeStr = `[${badgeLabel}]`;
        const badgeW = doc.getTextWidth(badgeStr) + 1.8;
        if (x + badgeW > W - M) {
          x = M;
          ctx.y += lineH;
          if (ctx.y > H - 24) {
            newPage(ctx);
            setBody();
          }
        }
        // Draw badge background & text
        doc.setFillColor(...palette.badgeBg);
        doc.roundedRect(x - 0.2, ctx.y - 2.8, badgeW, 3.8, 0.8, 0.8, "F");
        doc.setTextColor(...palette.badgeText);
        doc.text(badgeStr, x + 0.9, ctx.y);
        x += badgeW + 1.2;
        badgePlaced = true;
        setBody();

        // Record location for the source index cross-reference!
        locations.push({
          sourceIndex: Number(badgeLabel) || 0,
          badgeLabel,
          page: ctx.page,
          paragraph: paragraphCounter,
          textSnippet: safeSegmentText.slice(0, 180),
        });
      }

      // Measure word width
      setBody();
      const w = doc.getTextWidth(tk);
      if (x + w > W - M) {
        x = M;
        ctx.y += lineH;
        if (ctx.y > H - 24) {
          newPage(ctx);
          setBody();
        }
      }

      if (isHl) {
        // Draw background highlight box
        doc.setFillColor(...palette.highlightFill);
        doc.rect(x - 0.3, ctx.y - 3.1, w + 0.6, 4.2, "F");
        // Draw bottom accent line
        doc.setDrawColor(...palette.primary);
        doc.setLineWidth(0.3);
        doc.line(x - 0.3, ctx.y + 1.1, x + w + 0.3, ctx.y + 1.1);
      }

      doc.setTextColor(30, 41, 59);
      doc.text(tk, x, ctx.y);
      x += w;
    }

    lastHighlighted = isHl;
    lastHighlightBadge = badgeLabel;
  }

  ctx.y += lineH + 5;
}

function matchedSourcesIndexSection(
  ctx: Ctx,
  input: ReportInput,
  sourceMap: SourceIndexMap,
  locations: HighlightLocation[],
) {
  const { doc } = ctx;
  sectionTitle(ctx, "Matched Sources & In-Text Evidence Index");

  paragraph(
    ctx,
    "Index of retrieved external sources matching passages in this submission. For each source, this index cross-references where the match occurs in the document and from where the external evidence originated.",
    { size: 8, color: MUTED },
  );

  if (sourceMap.matches.length === 0) {
    paragraph(
      ctx,
      "No source matches meeting the minimum eight-consecutive-word rule were identified in the queried scholarly and web repositories.",
    );
    return;
  }

  for (const match of sourceMap.matches) {
    ensure(ctx, 42);

    // Source Card container
    const cardY = ctx.y;
    const cardW = W - 2 * M;

    // Header bar with badge and title
    doc.setFillColor(...match.palette.highlightFill);
    doc.rect(M, cardY, cardW, 8.5, "F");
    doc.setDrawColor(...match.palette.primary);
    doc.setLineWidth(0.8);
    doc.line(M, cardY, M, cardY + 8.5);

    // Badge
    doc.setFillColor(...match.palette.badgeBg);
    doc.roundedRect(M + 2.5, cardY + 1.8, 6.5, 5, 0.8, 0.8, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold").setFontSize(7.5);
    doc.text(String(match.index), M + 5.75, cardY + 5.3, { align: "center" });

    // Source Title
    doc.setTextColor(...NAVY);
    doc.setFont("helvetica", "bold").setFontSize(8.5);
    const titleText = sanitizePdfText(match.source);
    const maxTitleW = cardW - 60;
    const truncatedTitle = doc.splitTextToSize(titleText, maxTitleW)[0] ?? titleText;
    doc.text(truncatedTitle, M + 11.5, cardY + 5.3);

    // Overlap % & words (right aligned)
    doc.setTextColor(...match.palette.primary);
    doc.setFont("helvetica", "bold").setFontSize(8);
    const overlap = match.similarity >= 0 ? `${match.similarity.toFixed(1)}% overlap` : "Overlap unavailable";
    const matchedWords = resolveWordCount(match.matched_words);
    const statsText = `${overlap} · ${matchedWords === null ? "word count unavailable" : `${matchedWords.toLocaleString()} words`}`;
    doc.text(statsText, W - M - 3, cardY + 5.3, { align: "right" });

    ctx.y = cardY + 11.5;

    // "From where it is" metadata row
    doc
      .setFont("helvetica", "bold")
      .setFontSize(7.5)
      .setTextColor(...NAVY);
    doc.text("From where it is:", M + 3, ctx.y);
    doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(60, 70, 85);
    const providerStr =
      [match.provider, match.domain || match.type].filter(Boolean).join(" · ") ||
      "Academic Web Corpus";
    doc.text(sanitizePdfText(providerStr), M + 30, ctx.y);
    ctx.y += 4;

    if (match.url) {
      doc
        .setFont("helvetica", "bold")
        .setFontSize(7.5)
        .setTextColor(...NAVY);
      doc.text("Source URL:", M + 3, ctx.y);
      doc
        .setFont("helvetica", "normal")
        .setFontSize(7.5)
        .setTextColor(...ACCENT);
      const urlText = match.url.length > 80 ? match.url.slice(0, 80) + "..." : match.url;
      doc.text(urlText, M + 30, ctx.y);
      if (typeof doc.link === "function") {
        doc.link(M + 30, ctx.y - 3, Math.min(cardW - 30, doc.getTextWidth(urlText)), 4, {
          url: match.url,
        });
      }
      ctx.y += 4.5;
    }

    // "Where it is used" location row
    const locs = locations.filter((l) => l.sourceIndex === match.index);
    const pageList = [...new Set(locs.map((l) => l.page))];
    const paraList = [...new Set(locs.map((l) => l.paragraph))];
    const locString =
      pageList.length > 0
        ? `Report Page${pageList.length > 1 ? "s " + pageList.join(", ") : " " + pageList[0]}${paraList.length > 0 ? " · Paragraph " + (paraList.length > 3 ? paraList.slice(0, 3).join(", ") + "..." : paraList.join(", ")) : ""}`
        : "Submission Document";

    doc
      .setFont("helvetica", "bold")
      .setFontSize(7.5)
      .setTextColor(...NAVY);
    doc.text("Where it is used:", M + 3, ctx.y);
    doc
      .setFont("helvetica", "bold")
      .setFontSize(7.5)
      .setTextColor(...match.palette.primary);
    doc.text(locString, M + 30, ctx.y);
    ctx.y += 5.5;

    // Verbatim excerpt comparison
    const subSnippet = match.snippet || locs[0]?.textSnippet;
    if (subSnippet) {
      ensure(ctx, 16);
      doc.setFillColor(250, 250, 252);
      doc.setDrawColor(...LINE);
      doc.setLineWidth(0.2);
      const safeSub = sanitizePdfText(subSnippet);
      const subLines = doc.splitTextToSize(
        `Submission excerpt: "${safeSub}"`,
        cardW - 8,
      ) as string[];
      const boxH = subLines.length * 3.5 + 4;
      doc.roundedRect(M + 2, ctx.y, cardW - 4, boxH, 1, 1, "FD");
      doc.setDrawColor(...match.palette.primary);
      doc.setLineWidth(0.6);
      doc.line(M + 2, ctx.y, M + 2, ctx.y + boxH);

      doc.setFont("helvetica", "normal").setFontSize(7.2).setTextColor(45, 55, 72);
      subLines.forEach((l, idx) => {
        doc.text(l, M + 5, ctx.y + 3.2 + idx * 3.5);
      });
      ctx.y += boxH + 3;
    }

    if (match.matched_snippet) {
      ensure(ctx, 16);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(...LINE);
      doc.setLineWidth(0.2);
      const safeSrc = sanitizePdfText(match.matched_snippet);
      const srcLines = doc.splitTextToSize(`Source verbatim: "${safeSrc}"`, cardW - 8) as string[];
      const boxH = srcLines.length * 3.5 + 4;
      doc.roundedRect(M + 2, ctx.y, cardW - 4, boxH, 1, 1, "FD");
      doc.setDrawColor(100, 116, 139);
      doc.setLineWidth(0.6);
      doc.line(M + 2, ctx.y, M + 2, ctx.y + boxH);

      doc.setFont("helvetica", "normal").setFontSize(7.2).setTextColor(71, 85, 105);
      srcLines.forEach((l, idx) => {
        doc.text(l, M + 5, ctx.y + 3.2 + idx * 3.5);
      });
      ctx.y += boxH + 4;
    }

    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.3);
    doc.line(M, ctx.y, W - M, ctx.y);
    ctx.y += 6;
  }
}

function similaritySection(ctx: Ctx, input: ReportInput, sourceMap: SourceIndexMap) {
  const plagiarism = input.results.plagiarism ?? {};
  const matches = sourceMap.matches;
  sectionTitle(ctx, "Similarity Overview & Matched Sources Summary");
  const eligible = resolveWordCount(plagiarism.eligible_words);
  const matched = resolveWordCount(plagiarism.matched_words);
  const countSummary =
    eligible === 0
      ? "no eligible compared words were available"
      : matched !== null && eligible !== null
        ? `${matched.toLocaleString()} of ${eligible.toLocaleString()} compared words`
        : "matched/eligible word counts unavailable";
  const basis = input.similarityBasis
    ? SIMILARITY_BASIS_LABEL[input.similarityBasis]
    : "The score source was not recorded for this report.";
  paragraph(
    ctx,
    input.similarity === null || input.similarity === undefined
      ? `Observed similarity: unavailable (${countSummary}). ${basis}. This is a text-overlap measure, not an institutional plagiarism verdict.`
      : `Observed similarity: ${Number(input.similarity)}% of the compared text (${countSummary}). ${basis}. This is a text-overlap measure, not an institutional plagiarism verdict.`,
  );
  paragraph(
    ctx,
    `${matches.length} external source record(s) contained verbatim passage matches. Per-source percentages are overlapping portions of the document and are not additive; the overall percentage is the union of deduplicated matched word ranges across sources. In-text numbered badges correspond to each source in the index below.`,
    { size: 8, color: MUTED },
  );

  sectionTitle(ctx, "Source Overlap Overview Table");
  if (matches.length === 0) {
    paragraph(
      ctx,
      "No exact source passages meeting the minimum eight-consecutive-word rule were found in the retrieved source set. This does not establish that the paper is original.",
    );
  } else {
    table(
      ctx,
      [
        { header: "#", width: 7 },
        { header: "Source / Domain", width: 50 },
        { header: "Matched Database / URL", width: 52 },
        { header: "Words", width: 15, align: "right" },
        { header: "Doc %", width: 14, align: "right" },
      ],
      matches.map((match) => [
        String(match.index),
        [match.source, match.domain ? `(${match.domain})` : ""].filter(Boolean).join(" "),
        match.url || match.provider || "Academic Web Corpus",
        resolveWordCount(match.matched_words)?.toLocaleString() ?? "N/A",
        match.similarity >= 0 ? `${match.similarity.toFixed(1)}% overlap` : "Unavailable",
      ]),
    );
  }
}

function limitationsSection(ctx: Ctx, input: ReportInput) {
  const coverage = input.results.plagiarism?.source_coverage;
  const matches = input.results.plagiarism?.matches ?? [];
  sectionTitle(ctx, "Comparison Scope & Limitations");
  const providers = coverage?.providers?.length
    ? coverage.providers.join(", ")
    : "No provider details recorded";
  table(
    ctx,
    [
      { header: "Setting", width: 58 },
      { header: "Applied scope", width: 117 },
    ],
    [
      ["Source records compared", String(coverage?.sources_retrieved ?? matches.length)],
      ["Retrieval providers", providers],
      ["Matching rule", coverage?.matching_method || "Not recorded"],
      ["Private student-paper repository", "Not connected"],
      ["Licensed publisher full-text corpus", "Not connected"],
    ],
  );
  paragraph(
    ctx,
    coverage?.limitation ||
      "Only source records retrieved for this run were compared. Coverage is not exhaustive.",
    { size: 7.5, color: MUTED },
  );
}

function aiSection(ctx: Ctx, input: ReportInput) {
  const detection = input.results.ai_detection ?? {};
  sectionTitle(ctx, "Writing-pattern review (experimental)");
  const aiScore = resolvePercentScore(input.ai);
  if (aiScore === null) {
    paragraph(
      ctx,
      "Writing-pattern score unavailable. No validated AI authorship result was produced; any passages below remain experimental and must not be treated as evidence.",
    );
  } else {
    paragraph(ctx, `Saved experimental writing-pattern signal: ${aiScore}%.`);
  }
  paragraph(
    ctx,
    `Detector confidence recorded for this run: ${detection.confidence ?? "not recorded"}. This feature is not a validated authorship detector and does not provide a reliable probability that text was written by AI.`,
  );
  paragraph(
    ctx,
    "This experimental feature does not establish authorship. Treat any flagged passages as prompts for manual review only.",
  );
  const passages = detection.highlights ?? [];
  if (passages.length > 0) {
    sectionTitle(ctx, "Passages for human review");
    table(
      ctx,
      [
        { header: "#", width: 8 },
        { header: "Passage", width: 142 },
        { header: "Signal", width: 24, align: "right" },
      ],
      passages.map((passage, index) => [String(index + 1), passage.text ?? "", "Flagged"]),
    );
  }
}

function grammarSection(ctx: Ctx, input: ReportInput) {
  const issues = input.results.grammar?.issues ?? [];
  const grammarScore = resolvePercentScore(input.grammar);
  sectionTitle(ctx, "Grammar & Language Review");
  if (grammarScore === null) {
    paragraph(ctx, "Grammar quality score unavailable. Issue findings, if present, are still shown without a calibrated quality score.");
  } else {
    paragraph(ctx, `Saved grammar quality score: ${grammarScore}%. Higher means fewer detected issues.`);
  }
  paragraph(
    ctx,
    `${issues.length} language issue(s) were returned by the enabled grammar service. This is an issue count, not a calibrated writing-quality score.`,
  );
  sectionTitle(ctx, "Detected Language Issues");
  if (issues.length === 0)
    paragraph(
      ctx,
      "No grammar issues were returned by the enabled checker. This does not guarantee error-free writing.",
    );
  else
    table(
      ctx,
      [
        { header: "#", width: 8 },
        { header: "Type", width: 24 },
        { header: "Severity", width: 18 },
        { header: "Original passage", width: 57 },
        { header: "Suggested correction", width: 57 },
      ],
      issues.map((issue, index) => [
        String(index + 1),
        issue.type ?? "—",
        issue.severity ?? "—",
        issue.text ?? "—",
        issue.suggestion ?? "—",
      ]),
    );
}

function citationSection(ctx: Ctx, input: ReportInput) {
  const citations = input.results.citations ?? {};
  const total = resolveWordCount(citations.total);
  const verified = resolveWordCount(citations.verified);
  const issues = citations.issues ?? [];
  const status = citations.status;
  sectionTitle(ctx, "Reference Lookup");
  if (status === "unavailable" || status === "partial") {
    paragraph(
      ctx,
      status === "unavailable"
        ? "Scholarly index services were unavailable for this run. The references were not assessed, so no citation-health score is reported."
        : "One or more scholarly index requests were unavailable. Citation verification is incomplete, so no citation-health score is reported.",
    );
  } else if (status === "no_references" || total === 0) {
    paragraph(ctx, "No reference entries could be parsed from a clearly identified bibliography section. Citation health was not assessed.");
  } else if (total === null || verified === null) {
    paragraph(ctx, "Citation lookup counts were unavailable, so no citation-health score or count-based assessment is reported.");
  } else {
    paragraph(
      ctx,
      `${verified} of ${total} reference title(s) matched records in Crossref/OpenAlex. A title match confirms a catalog record, not the accuracy of every bibliographic field or whether the source supports the claim.`,
    );
  }
  sectionTitle(ctx, "Reference Warnings");
  if (issues.length === 0)
    paragraph(ctx, "No reference warnings were returned by the enabled checks.");
  else
    table(
      ctx,
      [
        { header: "#", width: 8 },
        { header: "Warning", width: 142 },
      ],
      issues.map((issue, index) => [String(index + 1), issue]),
    );
}

function issuesSection(ctx: Ctx, input: ReportInput, categories?: string[]) {
  const all = input.results.issues ?? [];
  const issues = categories
    ? all.filter((i) => categories.some((c) => i.category?.toLowerCase().includes(c.toLowerCase())))
    : all;
  sectionTitle(ctx, "Review Notes & Action Log");
  if (issues.length === 0) {
    paragraph(
      ctx,
      "No issues were returned by the enabled checks. This does not establish originality or error-free writing.",
    );
    return;
  }
  const bySeverity = issues.reduce<Record<string, number>>((acc, issue) => {
    const severity = (issue.severity ?? "low").toLowerCase();
    acc[severity] = (acc[severity] ?? 0) + 1;
    return acc;
  }, {});
  paragraph(
    ctx,
    `${issues.length} issue(s) were returned: ${bySeverity.high ?? 0} high, ${bySeverity.medium ?? 0} medium, and ${bySeverity.low ?? 0} low severity.`,
    { size: 8, color: MUTED },
  );
  table(
    ctx,
    [
      { header: "#", width: 8 },
      { header: "Category", width: 26 },
      { header: "Sev.", width: 16 },
      { header: "Issue Title", width: 50 },
      { header: "Detail / Excerpt", width: 66 },
    ],
    issues.map((i, n) => [
      String(n + 1),
      i.category ?? "—",
      (i.severity ?? "low").toUpperCase(),
      i.title ?? "—",
      [i.detail, i.excerpt ? `“${i.excerpt}”` : ""].filter(Boolean).join(" "),
    ]),
  );
}

function recommendations(input: ReportInput): Array<[string, string, string]> {
  const actions: Array<[string, string, string]> = [];
  const matches = input.results.plagiarism?.matches ?? [];
  const grammarCount = input.results.grammar?.issues?.length ?? 0;
  const citationWarnings = input.results.citations?.issues?.length ?? 0;
  if (matches.length > 0)
    actions.push([
      "Text similarity",
      `Review ${matches.length} matched source record(s), compare each highlighted passage with its source, and confirm quotation and citation context.`,
      "Review",
    ]);
  if ((input.results.ai_detection?.highlights?.length ?? 0) > 0)
    actions.push([
      "Writing patterns",
      "Review the flagged passages manually. Automated writing-style signals cannot establish authorship.",
      "Review",
    ]);
  if (grammarCount > 0)
    actions.push([
      "Grammar & language",
      `Review ${grammarCount} returned language issue(s) and accept only corrections that preserve the intended meaning.`,
      "Review",
    ]);
  if (citationWarnings > 0)
    actions.push([
      "References",
      `Check ${citationWarnings} reference warning(s) against the original publication records.`,
      "Review",
    ]);
  if (actions.length === 0)
    actions.push([
      "Review",
      "No actionable findings were returned by the enabled checks. This is not certification of originality or error-free writing.",
      "Manual review",
    ]);
  return actions;
}

/* ---------------------------------------------- visual graphs & charts */

const CHART_COLORS: Array<[number, number, number]> = [
  [16, 185, 129], // Emerald (Original)
  [220, 38, 38],  // Coral Red (Matched)
  [37, 99, 235],  // Royal Blue (Quoted/Cited)
  [217, 119, 6],  // Amber (Excluded / AI)
  [124, 58, 237], // Purple
];

function drawPieSlice(
  doc: jsPDF,
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number,
  color: [number, number, number],
) {
  const step = 4;
  doc.setFillColor(...color);
  doc.setDrawColor(...color);
  for (let a = startDeg; a < endDeg; a += step) {
    const a1 = (a * Math.PI) / 180;
    const a2 = (Math.min(endDeg, a + step) * Math.PI) / 180;
    const x1 = cx + r * Math.cos(a1);
    const y1 = cy + r * Math.sin(a1);
    const x2 = cx + r * Math.cos(a2);
    const y2 = cy + r * Math.sin(a2);
    doc.triangle(cx, cy, x1, y1, x2, y2, "F");
  }
}

function drawScoreCards(ctx: Ctx, input: ReportInput) {
  const { doc } = ctx;
  ensure(ctx, 28);
  const gap = 4;
  const cardW = (W - 2 * M - 3 * gap) / 4;
  const cardH = 22;

  const similarityAssessed = input.similarity !== null && input.similarity !== undefined && Number.isFinite(Number(input.similarity));
  const aiAssessed = input.ai !== null && input.ai !== undefined && Number.isFinite(Number(input.ai));
  const gramAssessed = input.grammar !== null && input.grammar !== undefined && Number.isFinite(Number(input.grammar));
  const sim = similarityAssessed ? Math.min(100, Math.max(0, Number(input.similarity))) : 0;
  const ai = aiAssessed ? Math.min(100, Math.max(0, Number(input.ai))) : 0;
  const gram = gramAssessed ? Math.min(100, Math.max(0, Number(input.grammar))) : 0;
  const citationAssessed = input.citation !== null && input.citation !== undefined;
  const cit = citationAssessed ? Math.min(100, Math.max(0, Number(input.citation))) : 0;

  const cards: Array<{
    label: string;
    value: string;
    pct: number;
    color: [number, number, number];
  }> = [
    {
      label: "Similarity Index",
      value: similarityAssessed ? `${sim.toFixed(1)}%` : "N/A",
      pct: sim,
      color: sim >= 25 ? [220, 38, 38] : sim >= 12 ? [217, 119, 6] : [16, 185, 129],
    },
    {
      label: "AI Pattern Signal",
      value: aiAssessed ? `${ai.toFixed(1)}%` : "N/A",
      pct: ai,
      color: ai >= 40 ? [217, 119, 6] : [79, 70, 229],
    },
    {
      label: "Grammar Score",
      value: gramAssessed ? `${gram.toFixed(0)}%` : "N/A",
      pct: gram,
      color: gram >= 80 ? [5, 150, 105] : [2, 132, 199],
    },
    {
      label: "Citation Health",
      value: citationAssessed ? `${cit.toFixed(0)}%` : "N/A",
      pct: cit,
      color: citationAssessed ? (cit >= 80 ? [124, 58, 237] : [217, 119, 6]) : MUTED,
    },
  ];

  cards.forEach((c, idx) => {
    const x = M + idx * (cardW + gap);
    const y = ctx.y;
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, y, cardW, cardH, 2, 2, "FD");

    // Top accent bar
    doc.setFillColor(...c.color);
    doc.roundedRect(x, y, cardW, 2, 1, 1, "F");

    doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(...MUTED);
    doc.text(c.label, x + 3, y + 7);

    doc.setFont("helvetica", "bold").setFontSize(13).setTextColor(...NAVY);
    doc.text(c.value, x + 3, y + 14.5);

    // Do not draw a zero-like bar for a metric that was not assessed.
    const metricAssessed =
      (idx === 0 && similarityAssessed) ||
      (idx === 1 && aiAssessed) ||
      (idx === 2 && gramAssessed) ||
      (idx === 3 && citationAssessed);
    if (metricAssessed) {
      const barW = cardW - 6;
      doc.setFillColor(226, 232, 240);
      doc.roundedRect(x + 3, y + 17.5, barW, 2, 0.8, 0.8, "F");
      const fillW = Math.max(0, (barW * c.pct) / 100);
      if (fillW > 0) {
        doc.setFillColor(...c.color);
        doc.roundedRect(x + 3, y + 17.5, fillW, 2, 0.8, 0.8, "F");
      }
    }
  });

  ctx.y += cardH + 7;
}

function drawCompositionDonutChart(ctx: Ctx, input: ReportInput) {
  const { doc } = ctx;
  const rawSlices = (input.results.composition ?? [])
    .map((s) => ({
      category: s.category,
      percent: resolvePercentScore(s.percent),
      words: resolveWordCount(s.words),
    }))
    .filter((s) => s.percent !== null && s.percent > 0);
  const sim =
    input.similarity !== null &&
    input.similarity !== undefined &&
    Number.isFinite(Number(input.similarity))
      ? Math.min(100, Math.max(0, Number(input.similarity)))
      : 0;
  const similarityUnavailable =
    input.similarity === null || input.similarity === undefined || !Number.isFinite(Number(input.similarity));
  if (rawSlices.length === 0 && similarityUnavailable) {
    ensure(ctx, 20);
    sectionTitle(ctx, "Document Composition");
    paragraph(ctx, "Composition data unavailable; no similarity or word-count evidence was available to construct a breakdown.");
    return;
  }
  const slices =
    rawSlices.length > 0
      ? rawSlices
      : [
          { category: "Original Content", percent: Math.max(0, 100 - sim), words: 0 },
          { category: "Matched Similarity", percent: sim, words: 0 },
        ];

  const totalPct = slices.reduce((acc, s) => acc + Math.max(0, Number(s.percent ?? 0)), 0) || 100;

  ensure(ctx, 56);
  const boxY = ctx.y;
  const boxH = 50;
  doc.setFillColor(250, 251, 253);
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.3);
  doc.roundedRect(M, boxY, W - 2 * M, boxH, 2, 2, "FD");

  doc.setFont("helvetica", "bold").setFontSize(8.5).setTextColor(...NAVY);
  doc.text("Document Originality & Composition Breakdown", M + 4, boxY + 6);

  const cx = M + 26;
  const cy = boxY + 29;
  const outerR = 16;
  const innerR = 9.5;

  let currentDeg = -90;
  slices.forEach((s, idx) => {
    const pct = Math.max(0, Number(s.percent ?? 0));
    const sweep = (pct / totalPct) * 360;
    if (sweep > 0.5) {
      const lower = s.category.toLowerCase();
      const color: [number, number, number] = lower.includes("original")
        ? [16, 185, 129]
        : lower.includes("match") || lower.includes("similar")
          ? [220, 38, 38]
          : lower.includes("quot") || lower.includes("cit")
            ? [37, 99, 235]
            : CHART_COLORS[idx % CHART_COLORS.length]!;
      drawPieSlice(doc, cx, cy, outerR, currentDeg, currentDeg + sweep, color);
      currentDeg += sweep;
    }
  });

  // White inner donut hole
  doc.setFillColor(250, 251, 253);
  doc.circle(cx, cy, innerR, "F");

  // Center label
  const originalPct = Math.max(0, 100 - sim);
  doc.setFont("helvetica", "bold").setFontSize(10).setTextColor(...NAVY);
  doc.text(`${originalPct.toFixed(0)}%`, cx, cy + 1, { align: "center" });
  doc.setFont("helvetica", "normal").setFontSize(6).setTextColor(...MUTED);
  doc.text("ORIGINAL", cx, cy + 4.5, { align: "center" });

  // Legend on the right
  let ly = boxY + 15;
  const lx = M + 52;
  slices.slice(0, 5).forEach((s, idx) => {
    const lower = s.category.toLowerCase();
    const color: [number, number, number] = lower.includes("original")
      ? [16, 185, 129]
      : lower.includes("match") || lower.includes("similar")
        ? [220, 38, 38]
        : lower.includes("quot") || lower.includes("cit")
          ? [37, 99, 235]
          : CHART_COLORS[idx % CHART_COLORS.length]!;
    doc.setFillColor(...color);
    doc.roundedRect(lx, ly - 2.7, 3.2, 3.2, 0.6, 0.6, "F");
    doc.setFont("helvetica", "bold").setFontSize(8).setTextColor(...NAVY);
    doc.text(sanitizePdfText(s.category), lx + 5.5, ly);
    doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(...MUTED);
    const metaStr =
      s.words !== null && s.words > 0
        ? `${Number(s.percent ?? 0).toFixed(1)}% (${Number(s.words).toLocaleString()} words)`
        : `${Number(s.percent ?? 0).toFixed(1)}%`;
    doc.text(metaStr, W - M - 5, ly, { align: "right" });
    ly += 7;
  });

  ctx.y = boxY + boxH + 6;
}

function drawSourceBarChart(ctx: Ctx, sourceMap: SourceIndexMap) {
  const matches = sourceMap.matches.slice(0, 6);
  if (matches.length === 0) return;

  const { doc } = ctx;
  const barAreaH = 12 + matches.length * 8.5;
  ensure(ctx, barAreaH + 6);

  const boxY = ctx.y;
  doc.setFillColor(250, 251, 253);
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.3);
  doc.roundedRect(M, boxY, W - 2 * M, barAreaH, 2, 2, "FD");

  doc.setFont("helvetica", "bold").setFontSize(8.5).setTextColor(...NAVY);
  doc.text("Top Matched Sources Distribution (% Overlap)", M + 4, boxY + 6);

  const maxSim = Math.max(
    10,
    ...matches.map((m) => (m.similarity >= 0 ? m.similarity : 0)),
  );
  const labelW = 68;
  const barMaxW = W - 2 * M - labelW - 32;
  let ry = boxY + 13;

  matches.forEach((m) => {
    doc.setFillColor(...m.palette.badgeBg);
    doc.roundedRect(M + 4, ry - 2.8, 4.5, 3.6, 0.7, 0.7, "F");
    doc.setFont("helvetica", "bold").setFontSize(6.5).setTextColor(255, 255, 255);
    doc.text(String(m.index), M + 6.25, ry, { align: "center" });

    doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(...NAVY);
    const shortName =
      m.source.length > 34 ? sanitizePdfText(m.source.slice(0, 34)) + "..." : sanitizePdfText(m.source);
    doc.text(shortName, M + 10.5, ry);

    const barX = M + labelW;
    doc.setFillColor(226, 232, 240);
    doc.roundedRect(barX, ry - 2.8, barMaxW, 3.6, 0.8, 0.8, "F");
    const safeSimilarity = m.similarity >= 0 ? m.similarity : null;
    const w = safeSimilarity === null ? 0 : Math.max(2, (safeSimilarity / maxSim) * barMaxW);
    doc.setFillColor(...m.palette.primary);
    if (w > 0) doc.roundedRect(barX, ry - 2.8, w, 3.6, 0.8, 0.8, "F");

    doc.setFont("helvetica", "bold").setFontSize(7.5).setTextColor(...m.palette.primary);
    doc.text(
      safeSimilarity === null ? "N/A" : `${safeSimilarity.toFixed(1)}%`,
      W - M - 4,
      ry,
      { align: "right" },
    );
    ry += 8.2;
  });

  ctx.y = boxY + barAreaH + 6;
}

function drawSeverityBarChart(ctx: Ctx, input: ReportInput) {
  const issues = input.results.issues ?? [];
  if (issues.length === 0) return;

  const counts = { high: 0, medium: 0, low: 0 };
  for (const i of issues) {
    const s = (i.severity ?? "low").toLowerCase();
    if (s === "high") counts.high += 1;
    else if (s === "medium") counts.medium += 1;
    else counts.low += 1;
  }
  const total = counts.high + counts.medium + counts.low;
  if (total === 0) return;

  const { doc } = ctx;
  ensure(ctx, 26);
  const boxY = ctx.y;
  const boxH = 20;

  doc.setFillColor(250, 251, 253);
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.3);
  doc.roundedRect(M, boxY, W - 2 * M, boxH, 2, 2, "FD");

  doc.setFont("helvetica", "bold").setFontSize(8.5).setTextColor(...NAVY);
  doc.text(`Issue Severity Breakdown (${total} Total Findings)`, M + 4, boxY + 6);

  const barX = M + 4;
  const barW = W - 2 * M - 8;
  const barY = boxY + 9;
  const barH = 4;

  let curX = barX;
  const segments: Array<{ label: string; count: number; color: [number, number, number] }> = [
    { label: "High", count: counts.high, color: [220, 38, 38] },
    { label: "Medium", count: counts.medium, color: [217, 119, 6] },
    { label: "Low", count: counts.low, color: [2, 132, 199] },
  ];

  segments.forEach((seg) => {
    if (seg.count <= 0) return;
    const w = (seg.count / total) * barW;
    doc.setFillColor(...seg.color);
    doc.rect(curX, barY, w, barH, "F");
    curX += w;
  });

  // Legend below bar
  let lx = M + 4;
  const ly = boxY + 17;
  segments.forEach((seg) => {
    doc.setFillColor(...seg.color);
    doc.roundedRect(lx, ly - 2.3, 2.8, 2.8, 0.5, 0.5, "F");
    doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(60, 70, 85);
    const txt = `${seg.label}: ${seg.count}`;
    doc.text(txt, lx + 4.2, ly);
    lx += 10 + doc.getTextWidth(txt) + 8;
  });

  ctx.y = boxY + boxH + 6;
}

function visualDashboardSection(ctx: Ctx, input: ReportInput, sourceMap: SourceIndexMap) {
  sectionTitle(ctx, "Visual Analytics & Integrity Metrics");
  drawScoreCards(ctx, input);
  drawCompositionDonutChart(ctx, input);
  drawSourceBarChart(ctx, sourceMap);
  drawSeverityBarChart(ctx, input);
}

function aiExecutiveSummarySection(ctx: Ctx, input: ReportInput) {
  const aiSummary = input.results.ai_summary;
  if (!aiSummary?.executiveSummary) return;

  sectionTitle(ctx, "Gemini AI Executive Assessment");
  const { doc } = ctx;
  const safeSummary = sanitizePdfText(aiSummary.executiveSummary);
  const lines = doc.splitTextToSize(safeSummary, W - 2 * M - 10) as string[];
  const recs = aiSummary.keyRecommendations ?? [];
  const boxH = lines.length * 4.2 + (recs.length > 0 ? recs.length * 4.5 + 8 : 6) + 6;

  ensure(ctx, boxH + 4);
  const boxY = ctx.y;
  doc.setFillColor(239, 246, 255);
  doc.setDrawColor(147, 197, 253);
  doc.setLineWidth(0.35);
  doc.roundedRect(M, boxY, W - 2 * M, boxH, 2, 2, "FD");

  doc.setFont("helvetica", "bold").setFontSize(8.5).setTextColor(...ACCENT);
  doc.text("AI-Assisted Document Review", M + 5, boxY + 6);

  doc.setFont("helvetica", "normal").setFontSize(8.5).setTextColor(...NAVY);
  lines.forEach((l, i) => {
    doc.text(l, M + 5, boxY + 11.5 + i * 4.2);
  });

  if (recs.length > 0) {
    let ry = boxY + 13 + lines.length * 4.2;
    doc.setFont("helvetica", "bold").setFontSize(8).setTextColor(...NAVY);
    doc.text("Key Recommendations:", M + 5, ry);
    ry += 4.5;
    doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(50, 60, 75);
    recs.forEach((r) => {
      const rLines = doc.splitTextToSize(`* ${sanitizePdfText(r)}`, W - 2 * M - 12) as string[];
      rLines.forEach((rl) => {
        doc.text(rl, M + 6, ry);
        ry += 4;
      });
    });
  }

  ctx.y = boxY + boxH + 6;
}

/* ------------------------------------------------------------------ public */

const KIND_TITLE: Record<ReportKind, string> = {
  similarity: "Document Similarity Report",
  ai: "Experimental Writing-pattern Review",
  grammar: "Grammar & Academic Language Report",
  citation: "Citation Verification Report",
  full: "Document Review Report",
};

export function buildReport(kind: ReportKind, input: ReportInput): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const ctx: Ctx = { doc, y: 0, title: KIND_TITLE[kind], input, page: 1 };
  header(ctx);

  // Initialize source index map and highlight location tracker
  const sourceMap = buildSourceIndexMap(input);
  const locations: HighlightLocation[] = [];

  // Document metadata block
  sectionTitle(ctx, "Submission & Audit Record");
  documentBlock(ctx, input);

  // Visual graphs & integrity charts
  visualDashboardSection(ctx, input, sourceMap);
  aiExecutiveSummarySection(ctx, input);

  // Specialized sections and highlighted issues based on report type
  if (kind === "similarity") {
    similaritySection(ctx, input, sourceMap);
    compositionSection(ctx, input);
    highlightedBody(ctx, input, ["plagiarism"], sourceMap, locations);
    matchedSourcesIndexSection(ctx, input, sourceMap, locations);
    limitationsSection(ctx, input);
    issuesSection(ctx, input, ["plagiarism"]);
  }

  if (kind === "ai") {
    aiSection(ctx, input);
    highlightedBody(ctx, input, ["ai"], sourceMap, locations);
    issuesSection(ctx, input, ["ai"]);
  }

  if (kind === "grammar") {
    grammarSection(ctx, input);
    highlightedBody(ctx, input, ["grammar"], sourceMap, locations);
    issuesSection(ctx, input, ["grammar"]);
  }

  if (kind === "citation") {
    citationSection(ctx, input);
    highlightedBody(ctx, input, ["citation"], sourceMap, locations);
    issuesSection(ctx, input, ["citation"]);
  }

  if (kind === "full") {
    compositionSection(ctx, input);
    similaritySection(ctx, input, sourceMap);
    aiSection(ctx, input);
    grammarSection(ctx, input);
    citationSection(ctx, input);
    highlightedBody(ctx, input, ["plagiarism", "ai", "grammar", "citation"], sourceMap, locations);
    matchedSourcesIndexSection(ctx, input, sourceMap, locations);
    limitationsSection(ctx, input);
    issuesSection(ctx, input);
  }

  // Recommendations table
  sectionTitle(ctx, "Review Notes & Action Items");
  table(
    ctx,
    [
      { header: "Integrity Area", width: 32 },
      { header: "Action Item / Recommendation", width: 90 },
      { header: "Priority", width: 20, align: "right" },
    ],
    recommendations(input),
  );

  // A generated analysis report is not an institutional certification.
  ensure(ctx, 22);
  doc.setFillColor(246, 248, 252);
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.3);
  doc.roundedRect(M, ctx.y, W - 2 * M, 16, 1.5, 1.5, "FD");
  doc
    .setFont("helvetica", "bold")
    .setFontSize(7.5)
    .setTextColor(...NAVY);
  doc.text("REVIEW NOTE", M + 5, ctx.y + 5.5);
  doc
    .setFont("helvetica", "normal")
    .setFontSize(6.8)
    .setTextColor(...MUTED);
  doc.text(
    "Automated findings require human review and do not constitute an institutional decision.",
    M + 5,
    ctx.y + 10,
  );
  ctx.y += 20;

  footer(ctx);
  return doc;
}

export function slugify(value: string) {
  return (
    value
      .toLowerCase()
      .replace(/\.[a-z0-9]+$/, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "document"
  );
}

export function downloadReport(kind: ReportKind, input: ReportInput) {
  const doc = buildReport(kind, input);
  doc.save(`plagishield-${kind}-report-${slugify(input.documentName)}.pdf`);
}

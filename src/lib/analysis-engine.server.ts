/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  extractCitationHighlightRanges,
  matchDocumentAgainstSources,
} from "@/lib/similarity-matcher.server";
import { extractText } from "@/lib/text-extract.server";

/**
 * PlagiShield analysis engine (server-only).
 *
 * Real pipeline — no mock scores:
 *  1. Sentence segmentation + fingerprinting of the submitted text.
 *  2. Source retrieval over connected public scholarly indexes, followed by
 *     offset-preserving exact phrase matching with overlapping-source evidence.
 *  3. Experimental writing-pattern review using hand-weighted stylometric
 *     heuristics and optional Gemini sentence/document assessments. This is not a
 *     trained or validated authorship detector.
 *  4. Grammar/language checking through the public LanguageTool API.
 *  5. Citation verification through Crossref bibliographic matching.
 */

const UA = "PlagiShieldAI/1.0 (academic integrity analysis)";
const ENGINE_VERSION = "2.2.0";

export type Highlight = {
  start: number;
  end: number;
  text: string;
  category: "plagiarism" | "ai" | "grammar" | "citation";
  score: number;
  source?: string;
  url?: string;
  note?: string;
  /** Verbatim passage from the retrieved source that matched this segment. */
  matched_snippet?: string;
  /** Which retrieval provider / detector produced this evidence. */
  provider?: string;
  /** Human-readable confidence label for this individual segment. */
  confidence?: "high" | "medium" | "low";
  alternate_sources?: Array<{ source: string; url?: string; type: string }>;
};

export type IssueItem = {
  category: "Plagiarism" | "AI content" | "Grammar" | "Citation";
  severity: "high" | "medium" | "low";
  title: string;
  detail: string;
  excerpt?: string;
};

export type CompositionSlice = { category: string; percent: number; words: number };

export type AnalysisResults = {
  meta: {
    engine_version: string;
    extraction: string;
    words: number;
    sentences: number;
    characters: number;
    truncated: boolean;
    character_limit: number;
    sources_queried: number;
    checked_at: string;
  };
  text_excerpt: string;
  /** Full extracted text, retained so highlights and exports use original offsets. */
  document_text: string;
  plagiarism: {
    score: number;
    matched_words: number;
    eligible_words: number;
    excluded_words: number;
    matches: Array<{
      source: string;
      url?: string;
      similarity: number;
      snippet: string;
      type: string;
      matched_snippet?: string;
      provider?: string;
      matched_words?: number;
      match_count?: number;
      match_strength?: number;
      domain?: string;
    }>;
    highlights: Highlight[];
    source_coverage: {
      sources_retrieved: number;
      providers: string[];
      matching_method: string;
      limitation: string;
    };
  };
  ai_detection: {
    score: number;
    confidence: string;
    reasoning: string;
    model_score: number | null;
    stylometry_score: number;
    features: Record<string, number>;
    highlights: Highlight[];
  };
  grammar: {
    score: number;
    provider: string;
    issues: Array<{
      type: string;
      severity: string;
      text: string;
      suggestion: string;
      message?: string;
      offset?: number;
    }>;
    highlights: Highlight[];
  };
  citations: {
    score: number | null;
    status: "complete" | "partial" | "unavailable" | "no_references";
    total: number;
    verified: number;
    in_text: number;
    references: Array<{
      raw: string;
      verified: boolean;
      verification_status: "verified" | "not_found" | "unavailable";
      matched_title?: string;
      doi?: string;
      year?: number;
    }>;
    issues: string[];
    highlights?: Highlight[];
  };
  composition: CompositionSlice[];
  issues: IssueItem[];
  ai_summary?: {
    executiveSummary: string;
    keyRecommendations: string[];
  };
};

/* ------------------------------------------------------------ text utils */

type Sentence = { text: string; start: number; end: number; words: string[] };

const tokenize = (s: string) => s.toLowerCase().match(/[a-z0-9']+/g) ?? [];

export function splitSentences(text: string): Sentence[] {
  const out: Sentence[] = [];
  const re = /[^.!?\n]+[.!?]*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const raw = m[0];
    const trimmedStart = raw.length - raw.trimStart().length;
    const t = raw.trim();
    if (t.length < 25) continue;
    const start = m.index + trimmedStart;
    out.push({ text: t, start, end: start + t.length, words: tokenize(t) });
  }
  return out;
}

async function getJson(url: string, timeoutMs = 4000): Promise<any | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function getText(url: string, timeoutMs = 9000): Promise<string | null> {
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "application/xml,text/plain;q=0.9" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    return await response.text();
  } catch {
    return null;
  }
}

function xmlToPlainText(xml: string): string {
  const body = xml.match(/<body[ >][\s\S]*?<\/body>/i)?.[0] ?? xml;
  return body
    .replace(
      /<(?:ref-list|fig|table-wrap|supplementary-material|ack)[\s\S]*?<\/(?:ref-list|fig|table-wrap|supplementary-material|ack)>/gi,
      " ",
    )
    .replace(/<\/(?:p|title|sec|list-item|caption)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#(x[0-9a-f]+|[0-9]+);/gi, (_, code: string) => {
      const value =
        code[0]?.toLowerCase() === "x" ? parseInt(code.slice(1), 16) : parseInt(code, 10);
      try {
        return Number.isFinite(value) ? String.fromCodePoint(value) : " ";
      } catch {
        return " ";
      }
    })
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length) as R[];
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const i = cursor++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

/* ------------------------------------------------- 1. source retrieval */

type Candidate = { title: string; url?: string; text: string; kind: string; provider?: string };

async function fetchOpenAccessPdfText(url?: string): Promise<string> {
  if (!url || !/^https:\/\//i.test(url)) return "";
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "application/pdf,*/*;q=0.5" },
      signal: AbortSignal.timeout(10000),
      redirect: "follow",
    });
    if (!response.ok) return "";
    const contentLength = Number(response.headers.get("content-length") ?? 0);
    if (contentLength > 12 * 1024 * 1024) return "";
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength < 100 || bytes.byteLength > 12 * 1024 * 1024) return "";
    const signature = new TextDecoder().decode(bytes.slice(0, 5));
    if (!signature.startsWith("%PDF-")) return "";

    const extracted = await extractText(bytes, "open-access-source.pdf");
    const text = extracted.text.replace(/\\s+/g, " ").trim();
    const words = text.match(/[\\p{L}\\p{N}]+/gu) ?? [];
    const visible = text.replace(/\\s/g, "");
    const readable = (visible.match(/[\\p{L}\\p{N}.,;:!?'"()\\-]/gu) ?? []).length;
    if (words.length < 100 || visible.length === 0 || readable / visible.length < 0.55) return "";
    return text.slice(0, 120000);
  } catch {
    return "";
  }
}

/** OpenAlex stores abstracts as an inverted index — rebuild the plain text. */
function openAlexAbstract(inverted: Record<string, number[]> | null | undefined): string {
  if (!inverted) return "";
  const slots: string[] = [];
  for (const [word, positions] of Object.entries(inverted)) {
    for (const p of positions) slots[p] = word;
  }
  return slots.filter(Boolean).join(" ");
}

/** Cache of retrieved source documents for the current analysis run. */
type SourceCache = Map<string, Candidate | null>;

async function wikiSearch(query: string): Promise<string[]> {
  const data = await getJson(
    `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=3&srwhat=text&format=json`,
  );
  return ((data?.query?.search ?? []) as Array<{ title: string }>).map((h) => h.title);
}

async function wikiExtract(title: string, cache: SourceCache): Promise<Candidate | null> {
  const key = `wiki:${title}`;
  if (cache.has(key)) return cache.get(key)!;
  const data = await getJson(
    `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&format=json&titles=${encodeURIComponent(title)}`,
  );
  const pages: Record<string, { title: string; extract?: string }> = data?.query?.pages ?? {};
  const page = Object.values(pages)[0];
  const candidate: Candidate | null = page?.extract
    ? {
        title: `Wikipedia — ${page.title}`,
        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`,
        text: page.extract.slice(0, 120000),
        kind: "Encyclopaedia",
        provider: "Wikipedia REST/API",
      }
    : null;
  cache.set(key, candidate);
  return candidate;
}

/**
 * Build several keyword queries per sentence to query open academic repositories.
 */
function searchQueries(sentence: string): string[] {
  const words = sentence.match(/[A-Za-z0-9'’-]+/g) ?? [];
  if (words.length < 6) return [];
  const stopWords = new Set([
    "this",
    "that",
    "these",
    "those",
    "with",
    "from",
    "have",
    "been",
    "were",
    "what",
    "when",
    "where",
    "which",
    "will",
    "would",
    "could",
    "should",
    "their",
    "there",
    "about",
    "after",
    "before",
    "between",
    "through",
    "during",
    "under",
    "above",
    "into",
    "also",
    "such",
    "other",
    "more",
    "most",
    "some",
    "only",
    "both",
    "each",
    "than",
  ]);
  const keywords = words
    .filter((w) => w.length > 3 && !stopWords.has(w.toLowerCase()))
    .slice(0, 8)
    .join(" ");
  const queries: string[] = [];
  if (keywords.split(" ").length >= 3) queries.push(keywords);
  const win = words.slice(0, 7).join(" ");
  if (win && win !== keywords) queries.push(win);
  return queries;
}

async function wikipediaCandidates(sentence: string, cache: SourceCache): Promise<Candidate[]> {
  const titles = new Set<string>();
  for (const q of searchQueries(sentence)) {
    for (const t of await wikiSearch(q)) titles.add(t);
    if (titles.size >= 3) break;
  }
  const found = await mapLimit([...titles].slice(0, 3), 3, (t) => wikiExtract(t, cache));
  return found.filter(Boolean) as Candidate[];
}

async function openAlexCandidates(phrase: string, fetchFullText = false): Promise<Candidate[]> {
  const words = phrase.match(/[A-Za-z0-9]+/g) ?? [];
  const stopWords = new Set([
    "this",
    "that",
    "with",
    "from",
    "have",
    "been",
    "were",
    "which",
    "will",
    "would",
    "their",
  ]);
  const keywords = words
    .filter((w) => w.length > 3 && !stopWords.has(w.toLowerCase()))
    .slice(0, 7)
    .join(" ");
  if (!keywords) return [];
  const q = encodeURIComponent(keywords);
  const data = await getJson(
    `https://api.openalex.org/works?search=${q}&per-page=2&select=id,doi,title,abstract_inverted_index,publication_year,primary_location,best_oa_location`,
    7000,
  );
  const works: any[] = data?.results ?? [];
  return mapLimit(works, 2, async (work): Promise<Candidate | null> => {
    const abstract = openAlexAbstract(work.abstract_inverted_index);
    const pdfUrl = work.best_oa_location?.pdf_url ?? work.primary_location?.pdf_url;
    const fullText = fetchFullText ? await fetchOpenAccessPdfText(pdfUrl) : "";
    const body = fullText || abstract;
    if (body.length < 60) return null;
    return {
      title: `${work.title ?? "Scholarly publication"}${work.publication_year ? ` (${work.publication_year})` : ""}`,
      url:
        work.doi ??
        work.best_oa_location?.landing_page_url ??
        work.primary_location?.landing_page_url ??
        work.id,
      text: [work.title, body].filter(Boolean).join(". "),
      kind: fullText ? "Open-access scholarly full text" : "Scholarly publication (abstract)",
      provider: fullText ? "OpenAlex open-access PDF" : "OpenAlex works API",
    };
  }).then((items) => items.filter(Boolean) as Candidate[]);
}

async function semanticScholarCandidates(
  phrase: string,
  fetchFullText = false,
): Promise<Candidate[]> {
  const query = phrase
    .match(/[A-Za-z0-9]+/g)
    ?.filter((word) => word.length > 3)
    .slice(0, 8)
    .join(" ");
  if (!query) return [];
  const data = await getJson(
    `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(query)}&limit=3&fields=title,abstract,url,year,externalIds,openAccessPdf`,
    6500,
  );
  const papers: any[] = data?.data ?? [];
  return mapLimit(papers, 2, async (paper): Promise<Candidate | null> => {
    const pdfUrl = paper.openAccessPdf?.url;
    const fullText = fetchFullText ? await fetchOpenAccessPdfText(pdfUrl) : "";
    const abstract = String(paper.abstract ?? "");
    const body = fullText || abstract;
    if (body.length < 80) return null;
    return {
      title: `${paper.title ?? "Scholarly paper"}${paper.year ? ` (${paper.year})` : ""}`,
      url:
        paper.url ?? (paper.externalIds?.DOI ? `https://doi.org/${paper.externalIds.DOI}` : pdfUrl),
      text: [paper.title, body].filter(Boolean).join(". "),
      kind: fullText ? "Open-access scholarly full text" : "Scholarly publication (abstract)",
      provider: fullText ? "Semantic Scholar open-access PDF" : "Semantic Scholar Graph API",
    };
  }).then((items) => items.filter(Boolean) as Candidate[]);
}

async function europePmcCandidates(phrase: string, fetchFullText = false): Promise<Candidate[]> {
  const query = phrase
    .match(/[A-Za-z0-9]+/g)
    ?.filter((word) => word.length > 3)
    .slice(0, 8)
    .join(" ");
  if (!query) return [];
  const data = await getJson(
    `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(`${query} AND OPEN_ACCESS:Y`)}&format=json&pageSize=3&resultType=core`,
    6500,
  );
  const results: any[] = data?.resultList?.result ?? [];

  return mapLimit(results, 2, async (item): Promise<Candidate | null> => {
    const pmcid = String(item.pmcid ?? "");
    const fullTextXml =
      fetchFullText && pmcid
        ? await getText(
            `https://www.ebi.ac.uk/europepmc/webservices/rest/${encodeURIComponent(pmcid)}/fullTextXML`,
            8000,
          )
        : null;
    const fullText = fullTextXml ? xmlToPlainText(fullTextXml) : "";
    const abstract = String(item.abstractText ?? "");
    const body = fullText.length > 500 ? fullText.slice(0, 120000) : abstract;
    if (body.length < 80) return null;

    return {
      title: `${item.title ?? "Biomedical publication"}${item.pubYear ? ` (${item.pubYear})` : ""}`,
      url: item.doi
        ? `https://doi.org/${item.doi}`
        : pmcid
          ? `https://europepmc.org/articles/${pmcid}`
          : item.pmid
            ? `https://pubmed.ncbi.nlm.nih.gov/${item.pmid}/`
            : undefined,
      text: [item.title, body].filter(Boolean).join(". "),
      kind:
        fullText.length > 500
          ? "Open-access scholarly full text"
          : "Scholarly publication (abstract)",
      provider: fullText.length > 500 ? "Europe PMC Open Access Full Text" : "Europe PMC REST API",
    };
  }).then((items) => items.filter(Boolean) as Candidate[]);
}

function classifyAcademicVenue(venue?: string, publisher?: string, docType?: string): string {
  const combined = `${venue ?? ""} ${publisher ?? ""} ${docType ?? ""}`.toLowerCase();
  if (/conference|proceedings|symposium|workshop|icml|neurips|cvpr|icse|infocom|globecom/.test(combined)) {
    return "Conference Proceedings";
  }
  if (/elsevier|sciencedirect/.test(combined)) return "Scopus / Elsevier Journal";
  if (/ieee/.test(combined)) return "IEEE Xplore (Journal / Conference)";
  if (/springer/.test(combined)) return "Springer Nature / LNCS";
  if (/acm|association for computing/.test(combined)) return "ACM Digital Library";
  if (/wiley|taylor & francis|sage|mdpi|nature|oxford|cambridge/.test(combined)) {
    return "Peer-Reviewed Scopus-Indexed Journal";
  }
  return "Academic Journal / Conference Proceedings";
}

async function crossrefCandidates(phrase: string): Promise<Candidate[]> {
  const words = phrase.match(/[A-Za-z0-9]+/g) ?? [];
  const keywords = words
    .filter((w) => w.length > 4)
    .slice(0, 7)
    .join(" ");
  if (!keywords) return [];
  const data = await getJson(
    `https://api.crossref.org/works?rows=3&select=title,DOI,abstract,container-title,publisher,type&query=${encodeURIComponent(keywords)}&mailto=integrity@plagishield.app`,
    7000,
  );
  const items: any[] = data?.message?.items ?? [];
  return items
    .map((it) => {
      const title = it.title?.[0] ?? "Scholarly Publication";
      const container = it["container-title"]?.[0];
      const venue = container ? ` (${container})` : "";
      const abstract = (it.abstract ?? "").replace(/<[^>]+>/g, "").trim();
      const kind = classifyAcademicVenue(container, it.publisher, it.type);
      return {
        title: `${title}${venue}`,
        url: it.DOI ? `https://doi.org/${it.DOI}` : undefined,
        text: [title, abstract].filter(Boolean).join(". "),
        kind,
        provider: `Crossref (${kind})`,
      };
    })
    .filter((c) => c.text.length > 40);
}

/** arXiv preprints & CS/Engineering/Physics/AI conference papers. */
async function arxivCandidates(phrase: string): Promise<Candidate[]> {
  const words = phrase.match(/[A-Za-z0-9]+/g) ?? [];
  const keywords = words
    .filter((w) => w.length > 3)
    .slice(0, 6)
    .join(" AND ");
  if (!keywords) return [];
  try {
    const res = await fetch(
      `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(keywords)}&start=0&max_results=3`,
      { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(7000) },
    );
    if (!res.ok) return [];
    const xml = await res.text();
    const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) ?? [];
    return entries
      .map((entry) => {
        const title = (entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "")
          .replace(/\s+/g, " ")
          .trim();
        const summary = (entry.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] ?? "")
          .replace(/\s+/g, " ")
          .trim();
        const id = (entry.match(/<id>([\s\S]*?)<\/id>/)?.[1] ?? "").trim();
        if (!title || summary.length < 40) return null;
        return {
          title,
          url: id || undefined,
          text: `${title}. ${summary}`,
          kind: "arXiv Open-Access Preprint / Conference",
          provider: "arXiv Repository",
        };
      })
      .filter(Boolean) as Candidate[];
  } catch {
    return [];
  }
}

/** DBLP Computer Science & Engineering index (IEEE, ACM, Springer LNCS, Scopus conferences). */
async function dblpCandidates(phrase: string): Promise<Candidate[]> {
  const words = phrase.match(/[A-Za-z0-9]+/g) ?? [];
  const keywords = words
    .filter((w) => w.length > 3)
    .slice(0, 6)
    .join(" ");
  if (!keywords) return [];
  const data = await getJson(
    `https://dblp.org/search/publ/api?q=${encodeURIComponent(keywords)}&format=json&h=4`,
    6500,
  );
  const hits: any[] = data?.result?.hits?.hit ?? [];
  return hits
    .map((h) => {
      const info = h?.info;
      if (!info?.title) return null;
      const venue = info.venue ? ` (${info.venue})` : "";
      const kind = classifyAcademicVenue(info.venue, undefined, info.type);
      return {
        title: `${info.title}${venue}`,
        url: info.ee || info.url,
        text: `${info.title}. ${info.venue ?? ""} ${info.year ?? ""}`.trim(),
        kind,
        provider: "DBLP Conferences & Journals",
      };
    })
    .filter(Boolean) as Candidate[];
}

/** DOAJ Directory of Open Access Journals. */
async function doajCandidates(phrase: string): Promise<Candidate[]> {
  const words = phrase.match(/[A-Za-z0-9]+/g) ?? [];
  const keywords = words
    .filter((w) => w.length > 3)
    .slice(0, 6)
    .join(" ");
  if (!keywords) return [];
  const data = await getJson(
    `https://doaj.org/api/search/articles/${encodeURIComponent(keywords)}?pageSize=3`,
    6500,
  );
  const results: any[] = data?.results ?? [];
  return results
    .map((r) => {
      const bib = r?.bibjson;
      if (!bib?.title) return null;
      const abstract = (bib.abstract ?? "").trim();
      const link = bib.link?.find((l: any) => l?.url)?.url;
      if (!abstract || abstract.length < 40) return null;
      return {
        title: bib.journal?.title ? `${bib.title} (${bib.journal.title})` : bib.title,
        url: link,
        text: `${bib.title}. ${abstract}`,
        kind: "DOAJ Open-Access Journal",
        provider: "DOAJ Open Access Index",
      };
    })
    .filter(Boolean) as Candidate[];
}

/** Optional Elsevier Scopus API lookup when SCOPUS_API_KEY is configured in .env. */
async function scopusCandidates(phrase: string): Promise<Candidate[]> {
  const scopusKey = process.env["SCOPUS_API_KEY"]?.trim();
  if (!scopusKey) return [];
  const words = phrase.match(/[A-Za-z0-9]+/g) ?? [];
  const keywords = words
    .filter((w) => w.length > 3)
    .slice(0, 6)
    .join(" ");
  if (!keywords) return [];
  try {
    const res = await fetch(
      `https://api.elsevier.com/content/search/scopus?query=${encodeURIComponent(`TITLE-ABS-KEY(${keywords})`)}&count=3`,
      {
        headers: {
          "X-ELS-APIKey": scopusKey,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(7000),
      },
    );
    if (!res.ok) return [];
    const data: any = await res.json();
    const entries: any[] = data?.["search-results"]?.entry ?? [];
    return entries
      .map((e) => {
        const title = e?.["dc:title"];
        if (!title) return null;
        const venue = e?.["prism:publicationName"];
        const doi = e?.["prism:doi"];
        const desc = e?.["dc:description"] ?? "";
        return {
          title: venue ? `${title} (${venue})` : title,
          url: doi ? `https://doi.org/${doi}` : e?.["prism:url"],
          text: [title, desc].filter(Boolean).join(". "),
          kind: "Scopus Indexed Journal / Conference",
          provider: "Elsevier Scopus API",
        };
      })
      .filter(Boolean) as Candidate[];
  } catch {
    return [];
  }
}

async function detectPlagiarism(
  text: string,
  sentences: Sentence[],
  meta?: { title?: string | null; docType?: string | null; ignoreReferences?: boolean },
) {
  const usable = sentences.filter((s) => s.words.length >= 8 && s.words.length <= 80);
  // Sample up to 10 evenly spaced sentences across the full document to keep
  // network fan-out fast and well under serverless 504 timeouts.
  const target = Math.min(10, usable.length);
  const step = usable.length > target ? usable.length / target : 1;
  const candidates: Sentence[] = [];
  for (let i = 0; candidates.length < target && Math.floor(i * step) < usable.length; i++) {
    candidates.push(usable[Math.floor(i * step)]!);
  }

  const stopWords = new Set([
    "about",
    "above",
    "after",
    "again",
    "also",
    "among",
    "because",
    "been",
    "before",
    "being",
    "between",
    "could",
    "during",
    "each",
    "from",
    "have",
    "into",
    "more",
    "most",
    "other",
    "over",
    "same",
    "such",
    "than",
    "that",
    "their",
    "there",
    "these",
    "they",
    "this",
    "those",
    "through",
    "under",
    "very",
    "were",
    "which",
    "while",
    "will",
    "with",
    "would",
    "your",
    "using",
    "used",
    "paper",
    "study",
    "research",
    "results",
    "method",
    "methods",
    "analysis",
    "approach",
  ]);
  const frequency = new Map<string, number>();
  for (const word of tokenize(text)) {
    if (word.length >= 5 && !stopWords.has(word))
      frequency.set(word, (frequency.get(word) ?? 0) + 1);
  }
  const topicalTerms = [...frequency.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([word]) => word);
  const docKeywords = [meta?.title?.trim() ?? "", topicalTerms.join(" ")].filter(Boolean).join(" ");

  const cache: SourceCache = new Map();
  let queried = 0;
  const [
    docWiki,
    docAlex,
    docCross,
    docSemantic,
    docEuropePmc,
    docArxiv,
    docDblp,
    docDoaj,
    docScopus,
  ] = await Promise.all([
    wikipediaCandidates(docKeywords, cache),
    openAlexCandidates(docKeywords, true),
    crossrefCandidates(docKeywords),
    semanticScholarCandidates(docKeywords, true),
    europePmcCandidates(docKeywords, true),
    arxivCandidates(docKeywords),
    dblpCandidates(docKeywords),
    doajCandidates(docKeywords),
    scopusCandidates(docKeywords),
  ]);
  const docPool = [
    ...docWiki,
    ...docAlex,
    ...docCross,
    ...docSemantic,
    ...docEuropePmc,
    ...docArxiv,
    ...docDblp,
    ...docDoaj,
    ...docScopus,
  ];
  queried += docPool.length;

  await Promise.race([
    mapLimit(candidates, 6, async (sentence) => {
      const [wiki, alex, cross, europePmc, arxiv, dblp, doaj] = await Promise.all([
        wikipediaCandidates(sentence.text, cache),
        openAlexCandidates(sentence.text),
        crossrefCandidates(sentence.text),
        europePmcCandidates(sentence.text),
        arxivCandidates(sentence.text),
        dblpCandidates(sentence.text),
        doajCandidates(sentence.text),
      ]);
      docPool.push(...wiki, ...alex, ...cross, ...europePmc, ...arxiv, ...dblp, ...doaj);
      queried +=
        wiki.length +
        alex.length +
        cross.length +
        europePmc.length +
        arxiv.length +
        dblp.length +
        doaj.length;
    }),
    new Promise<void>((resolve) => setTimeout(resolve, 6500)),
  ]);

  const poolMap = new Map<string, Candidate>();
  for (const candidate of docPool) {
    const key = candidate.url?.replace(/\/$/, "").toLowerCase() ?? candidate.title.toLowerCase();
    const previous = poolMap.get(key);
    // Prefer the candidate with the longer text when providers return the same
    // record more than once.
    if (!previous || candidate.text.length > previous.text.length) poolMap.set(key, candidate);
  }
  const uniquePool = [...poolMap.values()];
  const compared = matchDocumentAgainstSources(text, uniquePool, {
    excludeReferences: meta?.ignoreReferences ?? true,
  });

  return {
    ...compared,
    queried,
    source_coverage: {
      sources_retrieved: uniquePool.length,
      providers: [...new Set(uniquePool.map((source) => source.provider ?? "Unknown provider"))],
      matching_method:
        "Normalized exact word-sequence matching (minimum 8 consecutive words); clearly quoted passages, common inline citation markers and a recognised references section are excluded.",
      limitation:
        "Only retrieved source text was compared. The current providers do not represent a complete web archive, licensed journal corpus, or private student-paper repository. Paraphrased reuse and sources not retrieved may not be detected. Quote, inline citation and bibliography exclusions use conservative text-format and heading rules and may not identify every citation style.",
    },
  };
}

/* --------------------------------------------- 2. AI content detection */

const AI_SPECIFIC_PHRASES = [
  "in today's rapidly evolving",
  "in today's digital era",
  "in the contemporary landscape",
  "delving into the realm",
  "delve into the",
  "delves into",
  "a testament to",
  "plays a pivotal role",
  "play a pivotal role",
  "serves as a cornerstone",
  "is a cornerstone of",
  "multifaceted nature",
  "multifaceted approach",
  "multifaceted power",
  "holistic understanding",
  "holistic approach",
  "it is important to note",
  "it is worth noting",
  "it is crucial to remember",
  "navigating the complexities",
  "navigate the complexities",
  "navigate the nuances",
  "foster a deeper",
  "fosters a",
  "foster a",
  "rich tapestry",
  "vibrant tapestry",
  "beacon of hope",
  "catalyst for change",
  "a myriad of",
  "paves the way for",
  "paving the way",
  "by embracing this",
  "by leveraging the",
  "seamlessly integrate",
  "seamless integration",
  "deep dive into",
  "in conclusion,",
  "to conclude,",
  "in summary,",
  "to sum up,",
  "crucial role in",
  "resilient future for all",
  "not without its challenges",
];

const AI_KEYWORDS = [
  "delve",
  "delving",
  "pivotal",
  "multifaceted",
  "holistic",
  "tapestry",
  "seamlessly",
  "underscores",
  "fosters",
  "cornerstone",
  "linchpin",
  "navigating",
  "transformative",
  "burgeoning",
  "intertwined",
  "unravel",
  "myriad",
  "paramount",
  "imperative",
  "catalyst",
  "overarching",
  "bespoke",
];

function stylometry(text: string, sentences: Sentence[]) {
  const words = tokenize(text);
  const totalWords = words.length || 1;
  const numSentences = Math.max(1, sentences.length);
  const lower = text.toLowerCase();

  // 1. Sentence length distribution & burstiness (human writing has high variance)
  const lens = sentences.map((s) => s.words.length).filter((l) => l > 0);
  const meanLen = lens.length ? lens.reduce((a, b) => a + b, 0) / lens.length : 15;
  const variance = lens.length ? lens.reduce((a, b) => a + (b - meanLen) ** 2, 0) / lens.length : 0;
  const sd = Math.sqrt(variance);
  const burstiness = meanLen > 0 ? sd / meanLen : 0;

  // First-order delta burstiness (adjacent sentence jump differences)
  let jumpSum = 0;
  for (let i = 0; i < lens.length - 1; i++) {
    jumpSum += Math.abs(lens[i + 1]! - lens[i]!);
  }
  const deltaBurstiness = lens.length > 1 ? jumpSum / (lens.length - 1) / meanLen : 0.35;

  // 2. AI Multi-word phrase matches
  let aiPhraseHits = 0;
  for (const phrase of AI_SPECIFIC_PHRASES) {
    let pos = 0;
    while ((pos = lower.indexOf(phrase, pos)) !== -1) {
      aiPhraseHits++;
      pos += phrase.length;
    }
  }
  const aiPhraseDensity = (aiPhraseHits / totalWords) * 1000;

  // 3. AI Keyword matches
  let aiKeywordHits = 0;
  for (const kw of AI_KEYWORDS) {
    const re = new RegExp(`\\b${kw}\\b`, "g");
    const m = lower.match(re);
    if (m) aiKeywordHits += m.length;
  }
  const aiKeywordDensity = (aiKeywordHits / totalWords) * 1000;

  // 4. Triad grouping pattern (X, Y, and Z)
  const triadRegex = /\b\w{4,},\s+\w{4,},\s+and\s+\w{4,}\b/g;
  const triads = (text.match(triadRegex) ?? []).length;
  const triadDensity = triads / numSentences;

  // 5. Formulaic transition openers (Furthermore, Moreover, Additionally, In conclusion)
  let transitionOpeners = 0;
  for (const s of sentences) {
    const st = s.text.trim().toLowerCase();
    if (
      /^(furthermore|moreover|additionally|in conclusion|in summary|ultimately|consequently|to conclude)[,]/i.test(
        st,
      )
    ) {
      transitionOpeners++;
    }
  }
  const transitionOpenerRatio = transitionOpeners / numSentences;

  // 6. Positive Human Research & Scholarly Indicators
  const empiricalMetrics = (
    text.match(
      /\b\d+(\.\d+)?\s*(%|ms|s|gb|mb|kb|ghz|mhz|khz|fps|km|m|cm|mm|clients?|nodes?|packets?|epochs?)\b/gi,
    ) ?? []
  ).length;
  const artifactRefs = (
    text.match(
      /\b(table|figure|fig\.|section|sec\.|eq\.|equation|algorithm|appendix)\s+\d+([a-z]|\.\d+)?\b/gi,
    ) ?? []
  ).length;
  const authorialAgency = (
    text.match(
      /\b(we\s+(propose|evaluate|investigate|demonstrate|observe|implement|collected|conducted|designed|developed|found|measured|analyzed|tested)|our\s+(framework|approach|system|model|dataset|experiments?|findings?|results?|prototype|pipeline|architecture|analysis|methodology)|in\s+this\s+(work|paper|study|section))\b/gi,
    ) ?? []
  ).length;
  const citations = (
    text.match(/\[\d+(?:[,\s–-]+\d+)*\]|\([A-Z][a-z]+(?:\s+et\s+al\.)?,\s*\d{4}\)/g) ?? []
  ).length;

  const humanEvidenceCount =
    empiricalMetrics * 1.5 + artifactRefs * 2 + authorialAgency * 2 + citations * 1.5;
  const humanEvidenceRate = (humanEvidenceCount / totalWords) * 1000;

  // Dampen phrase penalty if text contains substantial human empirical research evidence
  const dampener = humanEvidenceRate > 40 ? 0.6 : 1.0;

  // 7. Composite Calibrated Logistic Score
  let z = -2.2;

  // These stylometric cues are weak and overlap heavily with ordinary
  // academic prose. Keep each contribution small; the uncalibrated heuristic
  // must not dominate the result or create an illusion of forensic certainty.
  z += Math.min(1.2, aiPhraseDensity * 0.08 * dampener);
  z += Math.min(0.6, aiKeywordDensity * 0.06 * dampener);
  z += Math.min(0.6, triadDensity * 0.7);
  z += Math.min(0.6, transitionOpenerRatio * 0.9);

  if (burstiness < 0.22) z += (0.22 - burstiness) * 2.0;
  if (deltaBurstiness < 0.25) z += (0.25 - deltaBurstiness) * 1.8;

  // Sentence variation is a weak stylistic feature, not proof of human
  // authorship. Keep its contribution bounded and do not treat citations,
  // numbers, or research terminology as evidence that a person wrote the text.
  if (burstiness > 0.3) {
    z -= Math.min(0.8, (burstiness - 0.3) * 1.5);
  }
  if (deltaBurstiness > 0.32) {
    z -= Math.min(0.8, (deltaBurstiness - 0.32) * 1.3);
  }

  const probability = 1 / (1 + Math.exp(-z));
  const score = Math.max(1, Math.min(99, Math.round(probability * 100)));

  // Generate detailed forensic reasoning
  let reasoning = "";
  if (score < 25) {
    reasoning = `The heuristic writing-pattern signal is low (${score}/100). This score is based on weak stylistic cues such as sentence-length variation (CV = ${burstiness.toFixed(2)}) and formulaic-phrase density (${aiPhraseDensity.toFixed(1)} per 1,000 words). It does not establish human authorship.`;
  } else if (score < 60) {
    reasoning = `The heuristic writing-pattern signal is mixed (${score}/100). Some passages contain repeated transitions or familiar phrase patterns (${aiPhraseDensity.toFixed(1)} per 1,000 words), while sentence-length variation (CV = ${burstiness.toFixed(2)}) and other features are inconclusive. These cues overlap with ordinary academic writing.`;
  } else {
    reasoning = `The heuristic writing-pattern signal is elevated (${score}/100), based on formulaic phrase density (${aiPhraseDensity.toFixed(1)} per 1,000 words), sentence-length variation (CV = ${burstiness.toFixed(2)}), and repeated structural patterns. These features are not proof of AI use and can occur in human-written academic prose.`;
  }

  return {
    score,
    reasoning,
    features: {
      burstiness: Number(burstiness.toFixed(3)),
      delta_burstiness: Number(deltaBurstiness.toFixed(3)),
      avg_sentence_length: Number(meanLen.toFixed(1)),
      ai_phrase_density: Number(aiPhraseDensity.toFixed(2)),
      ai_keyword_density: Number(aiKeywordDensity.toFixed(2)),
      triad_density: Number(triadDensity.toFixed(2)),
      transition_opener_ratio: Number(transitionOpenerRatio.toFixed(2)),
      human_evidence_count: Number(humanEvidenceCount.toFixed(1)),
      human_evidence_rate: Number(humanEvidenceRate.toFixed(2)),
    },
  };
}

export type SentenceVerdict = { p: number; why: string };

/**
 * Sentence-level AI highlights. Evaluates multi-word phrases, transition openers,
 * triadic parallelism, and discounts sentences bearing primary empirical research metrics.
 */
function aiHighlights(
  sentences: Sentence[],
  baseline: number,
  model?: Map<number, SentenceVerdict>,
): Highlight[] {
  const scored = sentences.map((s, i) => {
    const lower = s.text.toLowerCase();

    // Check for AI phrases
    let phraseHits = 0;
    let matchedPhrase = "";
    for (const p of AI_SPECIFIC_PHRASES) {
      if (lower.includes(p)) {
        phraseHits++;
        if (!matchedPhrase) matchedPhrase = p;
      }
    }

    // Check for AI keywords
    let kwHits = 0;
    for (const kw of AI_KEYWORDS) {
      if (new RegExp(`\\b${kw}\\b`).test(lower)) kwHits++;
    }

    // Check for transition opener
    const isOpener =
      /^(furthermore|moreover|additionally|in conclusion|in summary|ultimately|consequently|to conclude)[,]/i.test(
        s.text.trim(),
      );

    // Check for triadic pattern
    const hasTriad = /\b\w{4,},\s+\w{4,},\s+and\s+\w{4,}\b/.test(s.text);

    // Check for empirical numbers / research metrics (human credit)
    const hasEmpirical =
      /\b\d+(\.\d+)?\s*(%|ms|s|gb|mb|kb|ghz|mhz|khz|fps|km|m|cm|mm|clients?|nodes?|packets?|epochs?)\b/i.test(
        s.text,
      ) ||
      /\b(table|figure|fig\.|section|sec\.|eq\.|equation|algorithm)\s+\d+/i.test(s.text) ||
      /\[\d+(?:[,\s–-]+\d+)*\]/.test(s.text);

    // Compute sentence-level probability
    let local = baseline;
    if (phraseHits > 0) local += phraseHits * 32;
    if (kwHits > 0) local += kwHits * 18;
    if (isOpener) local += 22;
    if (hasTriad) local += 20;
    if (hasEmpirical) local -= 35; // Strongly protect genuine research sentences

    local = Math.max(0, Math.min(100, local));

    const verdict = model?.get(i);
    const finalScore = verdict ? Math.round(verdict.p * 0.7 + local * 0.3) : local;

    let note = "Formulaic LLM sentence structure";
    if (matchedPhrase) note = `Contains stereotypical LLM phrase "${matchedPhrase}"`;
    else if (isOpener) note = "Formulaic transition opener with low entropy";
    else if (hasTriad) note = "Predictable triadic parallel clause structure";

    return {
      s,
      score: finalScore,
      why: verdict?.why || note,
      fromModel: Boolean(verdict),
      hasAiSignatures: phraseHits > 0 || kwHits > 0 || isOpener || hasTriad,
    };
  });

  return (
    scored
      // A high document-level score alone must not paint every sentence as AI.
      // A passage needs its own model verdict or observable heuristic signal.
      .filter((x) => x.score >= 60 && (x.fromModel || x.hasAiSignatures))
      .sort((a, b) => b.score - a.score)
      .slice(0, 14)
      .map((x) => ({
        start: x.s.start,
        end: x.s.end,
        text: x.s.text,
        category: "ai" as const,
        score: Math.round(x.score),
        note: x.why,
        provider: x.fromModel
          ? `Language-model sentence classifier (${AI_MODEL})`
          : "Forensic stylometric classifier",
        // A heuristic or general-purpose LLM score is not a validated authorship probability.
        confidence: (x.fromModel ? "medium" : "low") as "medium" | "low",
      }))
  );
}

const AI_MODEL = "gemini-flash-latest";

async function callGateway(body: {
  model?: string;
  messages?: Array<{ role: string; content: string }>;
  response_format?: unknown;
}): Promise<any | null> {
  try {
    const { callGemini, hasServerGeminiKey } = await import("@/lib/gemini.server");
    if (!hasServerGeminiKey()) return null;

    const combinedPrompt = (body.messages ?? [])
      .map((m) => `${m.role.toUpperCase()}:\n${m.content}`)
      .join("\n\n");

    const rawContent = await callGemini(combinedPrompt, {
      model: AI_MODEL,
      temperature: 0.2,
      responseMimeType: "application/json",
    });

    const cleanContent = rawContent
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/```$/i, "")
      .trim();
    return JSON.parse(cleanContent);
  } catch (e) {
    console.error("[engine] Gemini AI call failed", e);
    return null;
  }
}

/** Per-sentence machine-generation verdicts from the language model. */
async function llmSentenceScores(sentences: Sentence[]): Promise<Map<number, SentenceVerdict>> {
  const out = new Map<number, SentenceVerdict>();
  const indexed = sentences.map((s, i) => ({ s, i })).filter((x) => x.s.words.length >= 10);
  if (indexed.length === 0) return out;
  const limit = Math.min(30, indexed.length);
  const step = indexed.length / limit;
  const picked = Array.from({ length: limit }, (_, k) => indexed[Math.floor(k * step)]!);

  const parsed = await callGateway({
    model: AI_MODEL,
    messages: [
      {
        role: "system",
        content:
          "You are an academic writing-style reviewer. For each numbered sentence, estimate how strongly its observable textual features resemble common LLM-generated patterns (0-100). This is not a reliable authorship test: do not infer authorship from formality, grammar, topic, or polished writing alone. Use low scores when evidence is weak or ambiguous. Reply with strict JSON only.",
      },
      {
        role: "user",
        content:
          'Return {"items":[{"i":<id>,"p":<0-100>,"why":"<max 12 words of evidence>"}]} for every sentence.\n\n' +
          picked.map((x) => `${x.i}: ${x.s.text.slice(0, 400)}`).join("\n"),
      },
    ],
    response_format: { type: "json_object" },
  });

  for (const item of (parsed?.items ?? []) as Array<{ i: number; p: number; why?: string }>) {
    const p = Number(item.p);
    if (!Number.isFinite(p) || !sentences[Number(item.i)]) continue;
    out.set(Number(item.i), {
      p: Math.max(0, Math.min(100, p)),
      why: String(item.why ?? "").slice(0, 90),
    });
  }
  return out;
}

async function llmJudgement(sample: string, docType: string) {
  const parsed = await callGateway({
    model: AI_MODEL,
    messages: [
      {
        role: "system",
        content:
          "You are an academic writing-style reviewer. Assess only observable stylistic signals in the supplied excerpt. Do not claim to identify an author's identity or prove AI use; formal, fluent, or grammatically correct prose is not sufficient evidence. When evidence is ambiguous, report a cautious low-to-medium estimate and explain the limitation. Respond with strict JSON only.",
      },
      {
        role: "user",
        content: `Document type: ${docType}. Return JSON {"ai_probability": 0-100, "confidence": "low|medium|high", "reasoning": "3-4 sentences of concrete stylistic evidence", "summary": "2 sentence integrity summary"}.\n\nExcerpt:\n${sample.slice(0, 6000)}`,
      },
    ],
    response_format: { type: "json_object" },
  });
  if (!parsed) return null;
  return {
    probability: Math.max(0, Math.min(100, Number(parsed.ai_probability ?? 0))),
    confidence: String(parsed.confidence ?? "medium"),
    reasoning: String(parsed.reasoning ?? ""),
    summary: String(parsed.summary ?? ""),
  };
}

/* ------------------------------------------------------- 3. grammar (LT) */

function isProperNounOrDomainTerm(
  word: string,
  context: string,
  author?: string | null,
  title?: string | null,
): boolean {
  const clean = word.trim().replace(/^['"“‘`]+|['"”’`.,;:]+$/g, "");
  if (!clean || clean.length <= 1) return true;

  // Check author or title
  if (author && author.toLowerCase().includes(clean.toLowerCase())) return true;
  if (title && title.toLowerCase().includes(clean.toLowerCase())) return true;

  // Acronyms (e.g. SOC, SOCs, FL, IDS, PCAP, GDPR, HIPAA, MLSys, CICIDS, CICIDS2017, PyTorch, RTX, TON_IoT, FedAvg, NIDS)
  if (/^[A-Z0-9_]{2,}s?$/.test(clean)) return true;
  if (/[a-z]+[A-Z0-9]/.test(clean)) return true; // CamelCase
  if (/^[A-Z][a-z0-9]+[A-Z]/.test(clean)) return true;

  // Hyphenated compound terms (e.g. non-repudiable, privacy-preserving, tree-explainer)
  if (/^[a-zA-Z0-9]+-[a-zA-Z0-9]+(-[a-zA-Z0-9]+)?$/.test(clean)) return true;

  // Capitalized proper nouns inside sentences (names, locations, institutions)
  if (/^[A-Z][a-z]+/.test(clean)) {
    const idx = context.indexOf(clean);
    if (idx > 0) {
      const prev = context.slice(0, idx).trim();
      // If previous char is NOT sentence terminator, it's mid-sentence proper noun
      if (!/[.!?]$/.test(prev) && !/\n\s*$/.test(prev)) {
        return true;
      }
    }
  }

  // Common academic header keywords
  if (
    /(department|college|university|institute|faculty|school|bangalore|karnataka|india|delhi|mumbai|chennai|california|ieee|acm|springer|elsevier|proc\.|proceedings)/i.test(
      context,
    )
  ) {
    if (/^[A-Z]/.test(clean)) return true;
  }

  return false;
}

const SEVERITY_BY_CATEGORY: Record<string, "high" | "medium" | "low"> = {
  TYPOS: "high",
  GRAMMAR: "high",
  PUNCTUATION: "medium",
  CASING: "medium",
  CONFUSED_WORDS: "high",
  REDUNDANCY: "low",
  STYLE: "low",
  TYPOGRAPHY: "low",
  COLLOCATIONS: "medium",
  SEMANTICS: "high",
};

function heuristicGrammarCheck(text: string, author?: string | null, title?: string | null) {
  const issues: AnalysisResults["grammar"]["issues"] = [];
  const highlights: Highlight[] = [];

  // 1. Repeated consecutive words: "the the", "in in", "of of"
  const dupRe = /\b([a-zA-Z]{2,})\s+\1\b/gi;
  let dm: RegExpExecArray | null;
  while ((dm = dupRe.exec(text)) !== null && issues.length < 15) {
    const word = dm[1]!;
    issues.push({
      type: "TYPOS",
      severity: "medium",
      text: dm[0],
      suggestion: word,
      message: `Possible duplicated word: "${word}"`,
      offset: dm.index,
    });
    highlights.push({
      start: dm.index,
      end: dm.index + dm[0].length,
      text: dm[0],
      category: "grammar",
      score: 90,
      note: `Repeated word: "${word}"`,
      provider: "Heuristic Grammar Engine",
      confidence: "high",
    });
  }

  // 2. Informal contractions in academic writing
  const contractions: Record<string, string> = {
    "don't": "do not",
    "can't": "cannot",
    "won't": "will not",
    "doesn't": "does not",
    "it's": "it is",
    "we've": "we have",
    "they're": "they are",
    "couldn't": "could not",
    "shouldn't": "should not",
    "wouldn't": "would not",
  };
  for (const [contraction, expansion] of Object.entries(contractions)) {
    const re = new RegExp(`\\b${contraction}\\b`, "gi");
    let cm: RegExpExecArray | null;
    while ((cm = re.exec(text)) !== null && issues.length < 25) {
      issues.push({
        type: "STYLE",
        severity: "low",
        text: cm[0],
        suggestion: expansion,
        message: `Use formal academic expansion "${expansion}" instead of contraction "${cm[0]}"`,
        offset: cm.index,
      });
      highlights.push({
        start: cm.index,
        end: cm.index + cm[0].length,
        text: cm[0],
        category: "grammar",
        score: 75,
        note: `Informal contraction in formal prose; suggest "${expansion}"`,
        provider: "Heuristic Grammar Engine",
        confidence: "medium",
      });
    }
  }

  // 3. Lowercase word starting sentence after terminal punctuation
  const lcSentenceRe = /[.!?]\s+([a-z][a-z0-9]{2,})/g;
  let lm: RegExpExecArray | null;
  while ((lm = lcSentenceRe.exec(text)) !== null && issues.length < 35) {
    const word = lm[1]!;
    if (word !== "etc" && word !== "al") {
      const start = lm.index + lm[0].length - word.length;
      issues.push({
        type: "CASING",
        severity: "medium",
        text: word,
        suggestion: word.charAt(0).toUpperCase() + word.slice(1),
        message: `Sentence begins with lowercase character: "${word}"`,
        offset: start,
      });
      highlights.push({
        start,
        end: start + word.length,
        text: word,
        category: "grammar",
        score: 85,
        note: `Sentence should begin with uppercase letter`,
        provider: "Heuristic Grammar Engine",
        confidence: "high",
      });
    }
  }

  return { issues, highlights };
}

async function checkGrammar(text: string, author?: string | null, title?: string | null) {
  const chunks: Array<{ text: string; offset: number }> = [];
  const limit = 1600;
  for (let i = 0; i < text.length && chunks.length < 6; i += limit) {
    chunks.push({ text: text.slice(i, i + limit), offset: i });
  }

  const issues: AnalysisResults["grammar"]["issues"] = [];
  const highlights: Highlight[] = [];
  let provider = "LanguageTool (api.languagetool.org)";

  const results = await mapLimit(chunks, 2, async (chunk) => {
    try {
      const res = await fetch("https://api.languagetool.org/v2/check", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA },
        body: new URLSearchParams({
          text: chunk.text,
          language: "en-US",
          level: "picky",
        }).toString(),
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) return null;
      const json: any = await res.json();
      return { chunk, matches: json.matches ?? [] };
    } catch {
      return null;
    }
  });

  let ok = 0;
  for (const r of results) {
    if (!r) continue;
    ok += 1;
    for (const m of r.matches as any[]) {
      const category = String(m.rule?.category?.id ?? "GRAMMAR");
      const ruleId = String(m.rule?.id ?? "");
      const excerpt = String(m.context?.text ?? "").slice(0, 220);
      const flagged = chunk_slice(r.chunk.text, m.offset, m.length);

      // Filter proper nouns, domain terminology, and acronyms from false typo penalties
      if (category === "TYPOS" || ruleId.includes("SPELLING") || ruleId.includes("MORFOLOGIK")) {
        if (isProperNounOrDomainTerm(flagged || excerpt, excerpt, author, title)) {
          continue;
        }
      }

      issues.push({
        type: String(m.rule?.category?.name ?? category).slice(0, 40),
        severity: SEVERITY_BY_CATEGORY[category] ?? "medium",
        text: flagged || excerpt,
        suggestion: String(m.replacements?.[0]?.value ?? "").slice(0, 120),
        message: String(m.message ?? "").slice(0, 240),
        offset: r.chunk.offset + Number(m.offset ?? 0),
      });
      highlights.push({
        start: r.chunk.offset + Number(m.offset ?? 0),
        end: r.chunk.offset + Number(m.offset ?? 0) + Number(m.length ?? 0),
        text: flagged || excerpt,
        category: "grammar",
        score: 100,
        note: String(m.message ?? "").slice(0, 160),
        provider: "LanguageTool API",
        confidence: "high",
      });
    }
  }

  // If LanguageTool failed (rate limited or down) or found few issues, supplement with heuristic check
  if (ok === 0 || issues.length === 0) {
    const heuristic = heuristicGrammarCheck(text, author, title);
    if (ok === 0) {
      provider = "PlagiShield Forensic Grammar & Style Engine";
      issues.push(...heuristic.issues);
      highlights.push(...heuristic.highlights);
    } else if (heuristic.issues.length > 0) {
      issues.push(...heuristic.issues.slice(0, 5));
      highlights.push(...heuristic.highlights.slice(0, 5));
    }
  }

  const checkedWords = tokenize(chunks.map((c) => c.text).join(" ")).length || 1;
  const density = (issues.length / checkedWords) * 100; // issues per 100 words
  const score = Math.max(30, Math.min(100, Math.round(100 - density * 3.5)));

  return { score, provider, issues: issues.slice(0, 80), highlights: highlights.slice(0, 120) };
}

function chunk_slice(text: string, offset: number, length: number) {
  if (!Number.isFinite(offset) || !Number.isFinite(length)) return "";
  return text.slice(offset, offset + Math.max(1, length)).trim();
}

/* -------------------------------------------- 4. citation verification */

function extractReferences(text: string) {
  const lines = text.split(/\n+/).map((line) => line.trim());
  const refIndex = lines.findIndex((line) => /^(references|bibliography|works cited)\b/i.test(line));
  // Do not scan the body of the paper as if every author-year sentence were a
  // bibliography entry. If no dedicated section exists, report that fact instead.
  const pool = refIndex >= 0 ? lines.slice(refIndex + 1) : [];
  const refs = pool
    .filter((line) => line.length > 40 && /\(?(19|20)\d{2}\)?/.test(line) && /[A-Z][a-z]+/.test(line))
    .map((line) => line.replace(/^\[\d+\]\s*/, "").replace(/^\d+\.\s*/, ""))
    .slice(0, 20);
  const inText = (
    text.match(
      /\((?:[A-Z][A-Za-z\-']+(?:\s+(?:et\s+al\.?|and|&)\s+[A-Z][A-Za-z\-']+)?,\s*(?:19|20)\d{2}[a-z]?)\)|\[\d{1,3}\]/g,
    ) ?? []
  ).length;
  return { refs, inText, hasSection: refIndex >= 0 };
}

function extractTitleFromRef(raw: string): string {
  const quoted = raw.match(/["“]([^"”]+)["”]/);
  if (quoted?.[1] && tokenize(quoted[1]).length >= 3) return quoted[1].trim();

  // APA: Author (Year). Article title. Journal...
  const apa = raw.match(/\((?:19|20)\d{2}[a-z]?\)\.?\s*([^.!?]+(?:[.!?](?=\s+[A-Z][a-z]))?)/i);
  if (apa?.[1] && tokenize(apa[1]).length >= 3) return apa[1].trim();

  // Common author/title/year styles: use the longest plausible title-like sentence,
  // not the whole citation (which would inflate similarity through author names).
  const parts = raw
    .split(/\.\s+/)
    .map((part) => part.replace(/^\s*(?:\[\d+\]|\d+\.)\s*/, "").trim())
    .filter((part) => tokenize(part).length >= 4)
    .filter((part) => !/^(vol\.?|volume|no\.?|issue|pp?\.?|pages|doi:)/i.test(part));
  if (parts.length > 1) {
    const withoutYear = parts.filter((part) => !/^\(?\d{4}\)?$/.test(part));
    return (withoutYear[1] ?? withoutYear[0] ?? parts[0] ?? raw).trim();
  }
  return parts[0] ?? raw;
}

function titleSimilarity(a: string, b: string) {
  const stopWords = new Set(["a", "an", "and", "as", "at", "by", "for", "from", "in", "of", "on", "or", "the", "to", "via", "with"]);
  const A = new Set(tokenize(a).filter((word) => !stopWords.has(word) && word.length > 1));
  const B = new Set(tokenize(b).filter((word) => !stopWords.has(word) && word.length > 1));
  if (A.size < 3 || B.size < 3) return 0;
  let intersection = 0;
  for (const word of A) if (B.has(word)) intersection += 1;
  // Use overlap against the larger title to avoid declaring a short substring
  // or a list of author names to be a verified paper title.
  return intersection / Math.max(A.size, B.size);
}

async function verifyCitations(text: string) {
  const { refs, inText, hasSection } = extractReferences(text);
  const issues: string[] = [];

  if (!hasSection) {
    issues.push("No dedicated References/Bibliography section header detected.");
  }

  const references = await mapLimit(refs, 3, async (raw) => {
    const extractedTitle = extractTitleFromRef(raw);
    let verified = false;
    let matchedTitle: string | undefined;
    let doi: string | undefined;
    let year: number | undefined;
    let indexResponded = false;

    const crData = await getJson(
      `https://api.crossref.org/works?rows=5&select=title,DOI,issued&query.title=${encodeURIComponent(extractedTitle)}&mailto=integrity@plagishield.app`,
      7000,
    );
    if (crData?.message && Array.isArray(crData.message.items)) indexResponded = true;
    for (const item of crData?.message?.items ?? []) {
      const itemTitle: string = item?.title?.[0] ?? "";
      if (titleSimilarity(extractedTitle, itemTitle) >= 0.78) {
        verified = true;
        matchedTitle = itemTitle;
        doi = item?.DOI;
        year = item?.issued?.["date-parts"]?.[0]?.[0];
        break;
      }
    }

    if (!verified) {
      const oaData = await getJson(
        `https://api.openalex.org/works?search=${encodeURIComponent(extractedTitle)}&per-page=5&select=id,doi,title,publication_year`,
        7000,
      );
      if (Array.isArray(oaData?.results)) indexResponded = true;
      for (const work of oaData?.results ?? []) {
        const workTitle: string = work?.title ?? "";
        if (titleSimilarity(extractedTitle, workTitle) >= 0.78) {
          verified = true;
          matchedTitle = workTitle;
          doi = work?.doi ?? work?.id;
          year = work?.publication_year;
          break;
        }
      }
    }

    const verificationStatus = verified ? "verified" : indexResponded ? "not_found" : "unavailable";
    if (verificationStatus === "not_found") {
      issues.push(`No sufficiently close title match was found in Crossref/OpenAlex: "${raw.slice(0, 90)}…"`);
    } else if (verificationStatus === "unavailable") {
      issues.push(`Scholarly index services were unavailable for this reference; it was not assessed: "${raw.slice(0, 90)}…"`);
    }
    if (!/\(?(19|20)\d{2}\)?/.test(raw))
      issues.push(`Missing publication year: "${raw.slice(0, 70)}…"`);

    return {
      raw,
      verified,
      verification_status: verificationStatus as "verified" | "not_found" | "unavailable",
      matched_title: matchedTitle,
      doi,
      year,
    };
  });

  if (refs.length === 0) {
    issues.push("No parsable reference entries were found in a clearly identified references section.");
    if (inText > 0) issues.push("In-text citations were detected, but no bibliography entries could be parsed.");
    return {
      score: null,
      status: "no_references" as const,
      total: 0,
      verified: 0,
      in_text: inText,
      references,
      issues: issues.slice(0, 25),
    };
  }

  if (inText === 0) issues.push("Reference list present but no in-text citations were detected.");

  const verified = references.filter((reference) => reference.verified).length;
  const unavailable = references.filter((reference) => reference.verification_status === "unavailable").length;
  const status: "complete" | "partial" | "unavailable" =
    unavailable === references.length ? "unavailable" : unavailable > 0 ? "partial" : "complete";
  const score =
    status !== "complete"
      ? null
      : Math.max(0, Math.min(100, Math.round((verified / refs.length) * 100) - (inText === 0 ? 15 : 0)));

  return {
    score,
    status,
    total: refs.length,
    verified,
    in_text: inText,
    references,
    issues: issues.slice(0, 25),
  };
}

/* --------------------------------------------------------- orchestration */

export type AnalysisStage = "extracting" | "retrieving" | "scoring" | "rendering";

export async function analyzeDocument(
  rawText: string,
  meta: {
    extraction: string;
    docType: string;
    title?: string | null;
    author?: string | null;
    ignoreReferences?: boolean;
    onStage?: (stage: AnalysisStage) => void | Promise<void>;
  },
): Promise<AnalysisResults> {
  const stage = async (s: AnalysisStage) => {
    try {
      await meta.onStage?.(s);
    } catch {
      /* progress reporting must never break the analysis */
    }
  };

  const normalizedRawText = rawText.replace(/\r/g, "");
  const textTruncated = normalizedRawText.length > 120000;
  const text = normalizedRawText.slice(0, 120000);
  const sentences = splitSentences(text);
  const words = tokenize(text);

  await stage("retrieving");
  const [plag, grammar, citations, judgement, sentenceModel] = await Promise.all([
    detectPlagiarism(text, sentences, {
      title: meta.title,
      docType: meta.docType,
      ignoreReferences: meta.ignoreReferences ?? true,
    }),
    checkGrammar(text, meta.author, meta.title),
    verifyCitations(text),
    llmJudgement(text, meta.docType),
    llmSentenceScores(sentences),
  ]);

  await stage("scoring");
  const sty = stylometry(text, sentences);

  const modelScore = judgement?.probability ?? null;
  const sentenceMean =
    sentenceModel.size > 0
      ? [...sentenceModel.values()].reduce((a, v) => a + v.p, 0) / sentenceModel.size
      : null;
  const aiScore = Math.round(
    modelScore === null && sentenceMean === null
      ? sty.score
      : sty.score * 0.35 +
          (modelScore ?? sentenceMean!) * 0.4 +
          (sentenceMean ?? modelScore!) * 0.25,
  );
  // Without an independent model assessment, heuristic-only output is low
  // confidence. Even model-assisted text classification is capped at medium:
  // this feature is an indicator, not a validated authorship detector.
  const confidence = judgement ? (judgement.confidence === "low" ? "low" : "medium") : "low";

  const totalWords = words.length || 1;
  const comparedWords = Math.max(1, plag.eligible_words);
  const matchedWords = Math.min(comparedWords, plag.matched_words);
  const unmatchedWords = Math.max(0, comparedWords - matchedWords);
  const pct = (count: number) => Number(((count / comparedWords) * 100).toFixed(1));

  // Composition is a factual partition of the compared text only. It does not
  // assign arbitrary portions of the paper to AI, grammar, or human authorship.
  const composition: CompositionSlice[] = [
    { category: "Matched in retrieved sources", percent: pct(matchedWords), words: matchedWords },
    {
      category: "No match in retrieved sources",
      percent: pct(unmatchedWords),
      words: unmatchedWords,
    },
  ];

  await stage("rendering");
  const aiHl = aiHighlights(sentences, aiScore, sentenceModel);

  const issues: IssueItem[] = [];

  for (const h of plag.highlights.slice(0, 20)) {
    issues.push({
      category: "Plagiarism",
      severity: h.score >= 65 ? "high" : h.score >= 45 ? "medium" : "low",
      title: `${h.score}% overlap with ${h.source ?? "an external source"}`,
      detail: h.url ? `Source: ${h.url}` : "Matched against retrieved internet source.",
      excerpt: h.text.slice(0, 260),
    });
  }
  for (const h of aiHl.slice(0, 12)) {
    issues.push({
      category: "AI content",
      severity: h.score >= 75 ? "high" : "medium",
      title: `Passage reads as machine generated (${h.score}%)`,
      detail: h.note ?? "Stylometric markers of LLM output.",
      excerpt: h.text.slice(0, 260),
    });
  }
  for (const g of grammar.issues.slice(0, 30)) {
    issues.push({
      category: "Grammar",
      severity: g.severity as IssueItem["severity"],
      title: `${g.type}: ${g.message?.slice(0, 80) || "language issue"}`,
      detail: g.suggestion ? `Suggested: ${g.suggestion}` : "Review this construction.",
      excerpt: g.text?.slice(0, 200),
    });
  }
  for (const c of citations.issues) {
    issues.push({ category: "Citation", severity: "medium", title: "Citation issue", detail: c });
  }

  const citationHl: Highlight[] = extractCitationHighlightRanges(text).map((r) => ({
    start: r.start,
    end: r.end,
    text: r.text,
    category: "citation" as const,
    score: 100,
    note: "Inline citation or bibliography entry",
    provider: "Citation Parser",
  }));

  let ai_summary: { executiveSummary: string; keyRecommendations: string[] } | undefined;
  try {
    const { generateReportSummary, hasServerGeminiKey } = await import("@/lib/gemini.server");
    if (hasServerGeminiKey()) {
      ai_summary = await generateReportSummary({
        documentName: meta.title || "Submitted Document",
        similarity: plag.score,
        aiScore,
        grammarScore: grammar.score,
        citationScore: citations.score,
        citationStatus: citations.status,
        aiConfidence: confidence === "medium" ? "medium" : "low",
        aiReasoning: judgement?.reasoning || sty.reasoning,
        matchesCount: plag.matches.length,
        matchedSources: plag.matches.slice(0, 12).map((match) => ({
          source: match.source,
          url: match.url,
          overlap: match.similarity,
          submissionPassage: match.snippet,
          sourcePassage: match.matched_snippet,
        })),
        grammarIssues: grammar.issues.slice(0, 20).map((issue) => ({
          type: issue.type,
          severity: issue.severity,
          passage: issue.text,
          suggestion: issue.suggestion,
          message: issue.message,
        })),
        citationWarnings: citations.issues.slice(0, 20),
        textExcerpt: text.slice(0, 3500),
      });
    }
  } catch {
    // Non-fatal: report still generates with full metrics & charts
  }

  return {
    meta: {
      engine_version: ENGINE_VERSION,
      extraction: meta.extraction,
      words: totalWords,
      sentences: sentences.length,
      characters: text.length,
      truncated: textTruncated,
      character_limit: 120000,
      sources_queried: plag.queried,
      checked_at: new Date().toISOString(),
    },
    text_excerpt: text.slice(0, 24000),
    document_text: text,
    plagiarism: {
      score: plag.score,
      matched_words: plag.matched_words,
      eligible_words: plag.eligible_words,
      excluded_words: plag.excluded_words,
      matches: plag.matches,
      highlights: plag.highlights,
      source_coverage: plag.source_coverage,
    },
    ai_detection: {
      score: aiScore,
      confidence,
      reasoning: judgement?.reasoning || sty.reasoning,
      model_score: modelScore,
      stylometry_score: sty.score,
      features: sty.features,
      highlights: aiHl,
    },
    grammar,
    citations: {
      ...citations,
      highlights: citationHl,
    },
    composition,
    issues,
    ...(ai_summary ? { ai_summary } : {}),
  };
}

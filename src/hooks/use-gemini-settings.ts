export type GeminiModelOption = "gemini-flash-latest";

export interface GeminiSettings {
  enabled: boolean;
  model: GeminiModelOption;
  autoReportSummary: boolean;
  autoImprovementSuggestions: boolean;
  autoReferenceCheck: boolean;
}

const DEFAULT_SETTINGS: GeminiSettings = {
  enabled: true,
  model: "gemini-flash-latest",
  autoReportSummary: true,
  autoImprovementSuggestions: true,
  autoReferenceCheck: true,
};

export function useGeminiSettings() {
  return {
    settings: DEFAULT_SETTINGS,
    geminiRequestOpts: {
      model: DEFAULT_SETTINGS.model,
    },
  };
}

import { useCallback, useEffect, useState } from "react";

export type GeminiModelOption =
  | "gemini-flash-latest"
  | "gemini-2.5-flash"
  | "gemini-2.5-pro"
  | "gemini-2.0-flash";

export interface GeminiSettings {
  enabled: boolean;
  apiKey: string;
  model: GeminiModelOption;
  autoReportSummary: boolean;
  autoImprovementSuggestions: boolean;
  autoReferenceCheck: boolean;
}

const STORAGE_KEY = "plagishield_gemini_settings";

const DEFAULT_SETTINGS: GeminiSettings = {
  enabled: true,
  apiKey: "",
  model: "gemini-flash-latest",
  autoReportSummary: true,
  autoImprovementSuggestions: true,
  autoReferenceCheck: true,
};

function loadSettings(): GeminiSettings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<GeminiSettings>) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function useGeminiSettings() {
  const [settings, setSettings] = useState<GeminiSettings>(DEFAULT_SETTINGS);

  useEffect(() => {
    setSettings(loadSettings());
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        setSettings(loadSettings());
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const updateSettings = useCallback((patch: Partial<GeminiSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, []);

  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }, []);

  return {
    settings,
    updateSettings,
    resetSettings,
    geminiRequestOpts: {
      apiKey: settings.apiKey.trim() || undefined,
      model: settings.model || "gemini-flash-latest",
    },
  };
}

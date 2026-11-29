import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuth } from "@/hooks/use-auth";
import { getGeminiConfigurationFn } from "@/lib/gemini.functions";

export type GeminiModelOption = "gemini-flash-latest";

export interface GeminiSettings {
  enabled: boolean;
  model: GeminiModelOption;
  autoReportSummary: boolean;
  autoImprovementSuggestions: boolean;
  autoReferenceCheck: boolean;
}

const DEFAULT_SETTINGS: GeminiSettings = {
  enabled: false,
  model: "gemini-flash-latest",
  autoReportSummary: false,
  autoImprovementSuggestions: false,
  autoReferenceCheck: false,
};

/**
 * Gemini availability is read from the authenticated server, not guessed from
 * a client-side default. The API key itself never leaves the server.
 */
export function useGeminiSettings() {
  const { user, loading: authLoading } = useAuth();
  const getConfiguration = useServerFn(getGeminiConfigurationFn);
  const status = useQuery({
    queryKey: ["gemini-configuration", user?.id],
    enabled: Boolean(user?.id) && !authLoading,
    queryFn: () => getConfiguration({ data: undefined }),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  return {
    settings: {
      ...DEFAULT_SETTINGS,
      enabled: status.data?.configured === true,
      model: (status.data?.model as GeminiModelOption | undefined) ?? DEFAULT_SETTINGS.model,
    },
    geminiRequestOpts: {
      model: (status.data?.model as GeminiModelOption | undefined) ?? DEFAULT_SETTINGS.model,
    },
    isLoading: authLoading || status.isLoading,
    error: status.error,
  };
}

import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";

import { secureUserCache } from "@/lib/cache/secure-cache";

/**
 * Browser-side queue compatibility shim.
 * Long-running analysis is owned exclusively by the scheduled worker.
 */
export function useAnalysisQueue(options: { autoStart?: boolean } = {}) {
  void options;
  const { user } = useAuth();
  const qc = useQueryClient();

  const refresh = useCallback(async () => {
    if (user?.id) {
      await secureUserCache.invalidateByTag("documents", { userId: user.id });
      await secureUserCache.invalidateByTag("analyses", { userId: user.id });
      await secureUserCache.invalidateByTag("workspace", { userId: user.id });
    }
    qc.invalidateQueries({ queryKey: ["documents"] });
    qc.invalidateQueries({ queryKey: ["analyses-latest"] });
    qc.invalidateQueries({ queryKey: ["workspace-data"] });
  }, [qc, user?.id]);

  const drain = useCallback(async () => {
    await refresh();
  }, [refresh]);

  return { drain, refresh };
}

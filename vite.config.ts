/* eslint-disable @typescript-eslint/no-explicit-any */
// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - tanstackStart, viteReact, tailwindcss, tsConfigPaths, nitro (build-only using cloudflare as a default target),
//     componentTagger (dev-only), VITE_* env injection, @ path alias, React/TanStack dedupe,
//     error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import type { Plugin } from "vite";

function vite7RolldownCompat(): Plugin {
  return {
    name: "vite7-rolldown-compat",
    enforce: "post",
    config(config: any) {
      if (config.environments) {
        for (const [name, env] of Object.entries(config.environments) as any[]) {
          if (
            env?.build?.rolldownOptions &&
            (!env.build?.rollupOptions || !env.build?.rollupOptions?.input)
          ) {
            env.build.rollupOptions = { ...env.build.rollupOptions, ...env.build.rolldownOptions };
          }
        }
      }
    },
    configEnvironment(name: string, envConfig: any) {
      if (
        envConfig?.build?.rolldownOptions &&
        (!envConfig.build?.rollupOptions || !envConfig.build?.rollupOptions?.input)
      ) {
        envConfig.build.rollupOptions = {
          ...envConfig.build.rollupOptions,
          ...envConfig.build.rolldownOptions,
        };
      }
      if (name === "client") {
        envConfig.build = envConfig.build ?? {};
        envConfig.build.chunkSizeWarningLimit = 1000;
        envConfig.build.rollupOptions = envConfig.build.rollupOptions ?? {};
        const existingOutput = envConfig.build.rollupOptions.output ?? {};
        envConfig.build.rollupOptions.output = {
          ...existingOutput,
          manualChunks(id: string) {
            if (!id.includes("node_modules")) return undefined;
            if (id.includes("/react-dom/") || id.includes("\\react-dom\\") || id.includes("/react/") || id.includes("\\react\\")) {
              return "vendor-react";
            }
            if (id.includes("@tanstack")) return "vendor-tanstack";
            if (id.includes("lucide-react")) return "vendor-icons";
            if (id.includes("recharts") || id.includes("d3-")) return "vendor-charts";
            if (id.includes("jspdf") || id.includes("html2canvas") || id.includes("canvg")) {
              return "vendor-pdf";
            }
            if (id.includes("@supabase")) return "vendor-supabase";
            if (id.includes("@radix-ui")) return "vendor-radix";
            return undefined;
          },
        };
      }
    },
    transform(code, id) {
      if (
        id.includes("@tanstack") &&
        id.includes("history") &&
        id.includes("index.js") &&
        !code.includes("createServerHistory")
      ) {
        return {
          code:
            code +
            "\nexport function createServerHistory(initialPath = '/') { return createMemoryHistory({ initialEntries: [initialPath] }); }\n",
          map: null,
        };
      }
    },
  };
}

export default defineConfig({
  plugins: [vite7RolldownCompat()],
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
    serverFns: {
      disableCsrfMiddlewareWarning: true,
    },
  },
});

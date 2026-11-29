import { createStart, createMiddleware, createCsrfMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { APP_ORIGIN } from "./lib/app-url";

import { renderErrorPage } from "./lib/error-page";
import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";

const csrfMiddleware = createCsrfMiddleware({ filter: (ctx) => ctx.handlerType === "serverFn" });

const CANONICAL_HOST = new URL(APP_ORIGIN).host;

// All production and preview Vercel hostnames converge on the public application URL.
// Keep local development hosts untouched so `npm run dev` remains usable.
const canonicalHostMiddleware = createMiddleware().server(async ({ next }) => {
  const request = getRequest();
  const requestUrl = new URL(request.url);
  const hostname = requestUrl.hostname.toLowerCase();
  const isLocalHost =
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname.endsWith(".localhost");

  const isVercelPreview = process.env.VERCEL_ENV === "preview";

  if (hostname === CANONICAL_HOST || isLocalHost || isVercelPreview) return next();

  requestUrl.protocol = "https:";
  requestUrl.host = CANONICAL_HOST;
  return new Response(null, {
    status: 308,
    headers: { Location: requestUrl.toString(), "Cache-Control": "no-store" },
  });
});

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};

const securityHeadersMiddleware = createMiddleware().server(async ({ next }) => {
  const result = await next();
  if (!(result instanceof Response)) return result;
  const headers = new Headers(result.headers);
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(key)) headers.set(key, value);
  }
  return new Response(result.body, { status: result.status, statusText: result.statusText, headers });
});

const errorMiddleware = createMiddleware().server(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) throw error;
    console.error(error);
    return new Response(renderErrorPage(), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8", ...SECURITY_HEADERS },
    });
  }
});

export const startInstance = createStart(() => ({
  functionMiddleware: [attachSupabaseAuth],
  requestMiddleware: [canonicalHostMiddleware, csrfMiddleware, securityHeadersMiddleware, errorMiddleware],
}));

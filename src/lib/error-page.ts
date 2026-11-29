export function renderErrorPage(opts?: {
  status?: number;
  title?: string;
  message?: string;
}): string {
  const status = opts?.status ?? 500;
  const title =
    opts?.title ??
    (status === 404 ? "Page not found" : status === 403 ? "Access denied" : "Something went wrong");
  const message =
    opts?.message ??
    (status === 404
      ? "The page or asset you requested could not be found. It may have been moved or updated."
      : "We encountered an unexpected server issue. Please refresh the page or return to your workspace.");

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${status} — ${title} | PlagiShield AI</title>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="canonical" href="https://plagishieldai.vercel.app/" />
    <style>
      body { font: 15px/1.6 system-ui, -apple-system, sans-serif; background: #0b132b; color: #f8fafc; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 1.5rem; }
      .card { max-width: 30rem; width: 100%; text-align: center; padding: 2.25rem; background: #111c3a; border: 1px solid #1e293b; border-radius: 0.75rem; box-shadow: 0 20px 50px rgba(0,0,0,0.35); }
      .badge { display: inline-block; padding: 0.25rem 0.75rem; border-radius: 999px; background: rgba(37,99,235,0.18); color: #60a5fa; font-weight: 700; font-size: 0.8rem; margin-bottom: 1rem; }
      h1 { font-size: 1.5rem; margin: 0 0 0.6rem; color: #fff; }
      p { color: #94a3b8; margin: 0 0 1.75rem; font-size: 0.92rem; }
      .actions { display: flex; gap: 0.65rem; justify-content: center; flex-wrap: wrap; }
      a, button { padding: 0.55rem 1.15rem; border-radius: 0.45rem; font: inherit; font-size: 0.875rem; font-weight: 500; cursor: pointer; text-decoration: none; border: 1px solid transparent; transition: opacity 0.15s; }
      a:hover, button:hover { opacity: 0.9; }
      .primary { background: #2563eb; color: #fff; }
      .secondary { background: transparent; color: #e2e8f0; border-color: #334155; }
    </style>
  </head>
  <body>
    <div class="card">
      <div class="badge">PlagiShield AI · Error ${status}</div>
      <h1>${title}</h1>
      <p>${message}</p>
      <div class="actions">
        <button class="primary" onclick="location.reload()">Try again</button>
        <a class="secondary" href="/dashboard">Dashboard</a>
        <a class="secondary" href="/">Go home</a>
      </div>
    </div>
  </body>
</html>`;
}

# Background document analysis worker

PlagiShield stores uploaded documents as durable pending rows in
`public.analyses`. Browser requests enqueue analyses and return immediately.
Supabase immediately dispatches the secured worker when a job is queued and
after a running job finishes. A scheduled worker also checks the queue every
minute as a recovery fallback, so processing continues after the user closes
the tab, signs out, or navigates away.

## Temporary pause

Analysis is currently paused by `ANALYSIS_QUEUE_ENABLED` in
`src/lib/analysis-queue.ts`. While it is `false`, the worker does not claim
pending jobs, uploads do not add analysis jobs, and re-analysis is disabled.
Existing pending jobs are preserved; setting the flag to `true` and deploying
will allow the worker to process them again. A job already being processed
when the pause is deployed may finish.

## Behaviour

- Upload and re-analysis requests enqueue jobs and return immediately.
- Only one analysis runs at a time. New jobs wait while one is processing, then
  the next queued job is dispatched as soon as the active job finishes.
- Only the secured server-side worker runs the long analysis pipeline; browser
  requests do not wait for analysis to finish.
- Database triggers dispatch queued work using `pg_net`; Supabase Cron invokes
  the same endpoint every minute using `pg_cron` as a fallback.
- Worker heartbeats prevent active jobs being mistaken for abandoned jobs.
  Interrupted jobs are re-queued up to three times.
- Gemini calls have a 45-second timeout; optional AI assessments fall back to
  the deterministic analysis when unavailable.
- Files with too little readable text now report that OCR is required rather
  than receiving fabricated visual-analysis claims.

## One-time production setup

1. Pull the updated `main` branch and apply the queue schema migration to the
   hosted Supabase project first:

   ```cmd
   npx supabase db push --remote --dry-run
   npx supabase db push --remote
   npx supabase migration list --remote
   ```

2. Deploy the updated `main` branch to the Vercel production project. The
   database columns must exist before the new application code is activated.
3. Generate a random secret of at least 32 characters:

   ```cmd
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

4. Add it as the server-only Vercel production environment variable
   `ANALYSIS_WORKER_SECRET` (never prefix it with `VITE_`), then redeploy.
5. Apply the immediate-dispatch migration, then in Supabase Dashboard → SQL Editor, open
   `supabase/worker/setup-analysis-worker-cron.sql`. Create the two Vault
   secrets shown in its comments. The URL must be
   `https://plagishieldai.vercel.app/api/cron/analysis-worker`; the secret
   must exactly match the Vercel variable.
6. Run the rest of that SQL file once.
7. Confirm `plagishield-analysis-worker` appears in Dashboard → Integrations →
   Cron, and inspect run history if a document remains queued.

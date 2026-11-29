# Document analysis execution

Uploads are stored first, then the authenticated server function starts the
analysis pipeline and waits for it to finish. Re-analysis uses the same direct
request path. No queued jobs, database dispatch trigger, or scheduled worker is
used.

The analysis record moves through `processing` to `completed` or `failed`, with
progress updates persisted while the request runs. The request must complete
within the configured server-function duration (currently 60 seconds on
Vercel).

Previously pending analyses are preserved and can be started manually with
**Run Analysis**; they are not processed automatically.

The migration `20261129203000_disable_background_analysis.sql` removes the
legacy database dispatch trigger, unschedules the recurring worker job, and
changes old queued document statuses back to `uploaded`.

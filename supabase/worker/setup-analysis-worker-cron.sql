-- Run once in Supabase SQL Editor after adding ANALYSIS_WORKER_SECRET
-- (32+ random characters) to the Vercel production environment and redeploying.
--
-- Create these Vault secrets, replacing the placeholder with the exact secret
-- configured in Vercel. Never commit the actual secret.
-- select vault.create_secret(
--   'https://plagishieldai.vercel.app/api/cron/analysis-worker',
--   'plagishield_analysis_worker_url'
-- );
-- select vault.create_secret(
--   'REPLACE_WITH_THE_SAME_ANALYSIS_WORKER_SECRET',
--   'plagishield_analysis_worker_secret'
-- );

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

DO $$
DECLARE
  old_job_id BIGINT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'plagishield_analysis_worker_url')
     OR NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'plagishield_analysis_worker_secret') THEN
    RAISE EXCEPTION 'Create both required PlagiShield analysis worker Vault secrets before scheduling.';
  END IF;

  FOR old_job_id IN
    SELECT jobid FROM cron.job WHERE jobname = 'plagishield-analysis-worker'
  LOOP
    PERFORM cron.unschedule(old_job_id);
  END LOOP;

  PERFORM cron.schedule(
    'plagishield-analysis-worker',
    '* * * * *',
    $job$
      SELECT net.http_post(
        url := (
          SELECT decrypted_secret FROM vault.decrypted_secrets
          WHERE name = 'plagishield_analysis_worker_url' LIMIT 1
        ),
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || (
            SELECT decrypted_secret FROM vault.decrypted_secrets
            WHERE name = 'plagishield_analysis_worker_secret' LIMIT 1
          )
        ),
        body := '{}'::jsonb,
        timeout_milliseconds := 240000
      );
    $job$
  );
END;
$$;

DROP TRIGGER IF EXISTS analyses_dispatch_worker_for_queue ON public.analyses;
DROP FUNCTION IF EXISTS public.dispatch_analysis_worker_for_queue();

UPDATE public.documents
SET status = 'uploaded', updated_at = now()
WHERE status = 'queued';

DO $$
DECLARE
  worker_job_id BIGINT;
BEGIN
  IF to_regclass('cron.job') IS NOT NULL THEN
    FOR worker_job_id IN
      EXECUTE 'SELECT jobid FROM cron.job WHERE jobname = $1'
      USING 'plagishield-analysis-worker'
    LOOP
      PERFORM cron.unschedule(worker_job_id);
    END LOOP;
  END IF;
END;
$$;

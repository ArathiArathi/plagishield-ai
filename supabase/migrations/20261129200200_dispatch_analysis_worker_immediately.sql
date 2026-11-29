CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

CREATE OR REPLACE FUNCTION public.dispatch_analysis_worker_for_queue()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  worker_url text;
  worker_secret text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' THEN
      RETURN NEW;
    END IF;
  ELSIF NOT (
    (NEW.status = 'pending' AND OLD.status IS DISTINCT FROM 'pending')
    OR (OLD.status = 'processing' AND NEW.status IN ('completed', 'failed'))
  ) THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.analyses WHERE status = 'pending') THEN
    RETURN NEW;
  END IF;

  SELECT decrypted_secret INTO worker_url
  FROM vault.decrypted_secrets
  WHERE name = 'plagishield_analysis_worker_url'
  LIMIT 1;

  SELECT decrypted_secret INTO worker_secret
  FROM vault.decrypted_secrets
  WHERE name = 'plagishield_analysis_worker_secret'
  LIMIT 1;

  IF worker_url IS NULL OR worker_secret IS NULL THEN
    RAISE WARNING 'Analysis worker Vault secrets are missing; scheduled worker will process the queue.';
    RETURN NEW;
  END IF;

  PERFORM net.http_post(
    url := worker_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || worker_secret
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 240000
  );

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.dispatch_analysis_worker_for_queue() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS analyses_dispatch_worker_for_queue ON public.analyses;
CREATE TRIGGER analyses_dispatch_worker_for_queue
  AFTER INSERT OR UPDATE OF status ON public.analyses
  FOR EACH ROW
  EXECUTE FUNCTION public.dispatch_analysis_worker_for_queue();

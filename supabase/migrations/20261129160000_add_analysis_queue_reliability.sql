-- Durable analysis queue metadata.
ALTER TABLE public.analyses
  ADD COLUMN IF NOT EXISTS attempt_count SMALLINT NOT NULL DEFAULT 0;

ALTER TABLE public.analyses
  ADD COLUMN IF NOT EXISTS ignore_references BOOLEAN NOT NULL DEFAULT TRUE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'analyses_attempt_count_nonnegative'
      AND conrelid = 'public.analyses'::regclass
  ) THEN
    ALTER TABLE public.analyses
      ADD CONSTRAINT analyses_attempt_count_nonnegative CHECK (attempt_count >= 0);
  END IF;
END;
$$;

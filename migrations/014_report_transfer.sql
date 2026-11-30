BEGIN;

ALTER TABLE public.saved_report ADD COLUMN IF NOT EXISTS transfer_at date;

COMMIT;

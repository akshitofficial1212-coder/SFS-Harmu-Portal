-- =====================================================================
-- STERILE & IDEMPOTENT SUPABASE MIGRATION SCRIPT
-- St. Francis de Sales Harmu — Cultural Fest 2026
-- Safe to execute multiple times without syntax, constraint, or policy errors.
-- =====================================================================

BEGIN;

-- 1. Ensure all database columns exist on public.registrations
ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS upload_request_id UUID,
  ADD COLUMN IF NOT EXISTS storage_bucket TEXT,
  ADD COLUMN IF NOT EXISTS staging_object_key TEXT,
  ADD COLUMN IF NOT EXISTS storage_object_key TEXT,
  ADD COLUMN IF NOT EXISTS storage_state TEXT,
  ADD COLUMN IF NOT EXISTS upload_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS image_content_type TEXT,
  ADD COLUMN IF NOT EXISTS image_size_bytes BIGINT,
  ADD COLUMN IF NOT EXISTS storage_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_storage_error TEXT,
  ADD COLUMN IF NOT EXISTS image_hash TEXT,
  ADD COLUMN IF NOT EXISTS image_phash TEXT;

-- 2. Normalize storage_state for existing rows
UPDATE public.registrations
SET storage_state = CASE
  WHEN COALESCE(file_path, '') <> '' THEN 'ready'
  ELSE 'missing'
END
WHERE storage_state IS NULL;

ALTER TABLE public.registrations
  ALTER COLUMN storage_state SET DEFAULT 'ready',
  ALTER COLUMN storage_state SET NOT NULL;

-- 3. Re-apply state and status check constraints
ALTER TABLE public.registrations
  DROP CONSTRAINT IF EXISTS registrations_storage_state_check;

ALTER TABLE public.registrations
  ADD CONSTRAINT registrations_storage_state_check
  CHECK (storage_state IN (
    'awaiting_upload',
    'staged',
    'promotion_pending',
    'ready',
    'delete_pending',
    'cleanup_pending',
    'failed',
    'legacy_unverified',
    'missing'
  ));

ALTER TABLE public.registrations
  DROP CONSTRAINT IF EXISTS registrations_status_check;

ALTER TABLE public.registrations
  ADD CONSTRAINT registrations_status_check
  CHECK (status IN (
    'storage_pending',
    'submitted',
    'under_review',
    'approved',
    'rejected',
    'upload_failed',
    'expired'
  ));

-- 4. Create unique and lookup indexes
CREATE UNIQUE INDEX IF NOT EXISTS uq_reg_upload_request_id
  ON public.registrations (upload_request_id)
  WHERE upload_request_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_reg_storage_recovery
  ON public.registrations (storage_state, upload_expires_at);

CREATE UNIQUE INDEX IF NOT EXISTS uq_reg_storage_object_key
  ON public.registrations (storage_bucket, storage_object_key)
  WHERE storage_bucket IS NOT NULL AND storage_object_key IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_active_student_per_event
  ON public.registrations (event_id, admission_norm)
  WHERE status IN ('storage_pending', 'submitted', 'under_review', 'approved');

CREATE UNIQUE INDEX IF NOT EXISTS uq_active_registration_image_hash
  ON public.registrations (image_hash)
  WHERE image_hash IS NOT NULL
    AND status IN ('storage_pending', 'submitted', 'under_review', 'approved');

-- 5. Enable Row-Level Security (RLS) & Grant backend service_role permissions
ALTER TABLE public.registrations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.registrations FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.registrations TO service_role;

DO $$
DECLARE
  seq_name TEXT;
BEGIN
  seq_name := pg_get_serial_sequence('public.registrations', 'id');
  IF seq_name IS NOT NULL THEN
    EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO service_role', seq_name);
  END IF;
END
$$;

-- 6. Configure private 'student-id-cards' storage bucket
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'student-id-cards',
  'student-id-cards',
  FALSE,
  10485760, -- 10 MB Limit
  ARRAY['image/jpeg', 'image/png', 'image/webp']::TEXT[]
)
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name,
    public = FALSE,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 7. Drop existing policy if present before recreating (Prevents ERROR 42710)
DROP POLICY IF EXISTS "Allow service_role full access to student-id-cards" ON storage.objects;

CREATE POLICY "Allow service_role full access to student-id-cards"
ON storage.objects
FOR ALL
USING (bucket_id = 'student-id-cards')
WITH CHECK (bucket_id = 'student-id-cards');

COMMIT;

-- 8. Refresh PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';

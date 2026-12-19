-- ============================================================
-- 071 — Clinic booking module
--
-- Adds everything a dental / medical clinic needs to take bookings
-- over WhatsApp and run its day from the dashboard:
--
--   clinic_settings        one row per account: profile, hours, rules
--   clinic_services        what can be booked (duration, price, colour)
--   clinic_practitioners   dentists / hygienists who take appointments
--   clinic_appointments    the bookings themselves
--   clinic_blocked_times   holidays, leave, closed afternoons
--   clinic_reports         files shared with a patient (x-rays, Rx…)
--   clinic_bot_sessions    where each patient is in the WhatsApp menu
--
-- Double-booking is prevented by the database, not just the app: an
-- exclusion constraint refuses two live appointments for the same
-- practitioner whose time ranges overlap. Two patients tapping the
-- same slot at the same moment get one booking and one clean error.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ------------------------------------------------------------
-- Settings
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clinic_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  clinic_name TEXT NOT NULL DEFAULT 'Our Clinic',
  phone TEXT,
  whatsapp_number TEXT,
  address TEXT,
  maps_url TEXT,
  website_url TEXT,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  currency TEXT NOT NULL DEFAULT 'USD',
  -- { "0": {"closed": true}, "1": {"open":"09:00","close":"18:00","break_start":"13:00","break_end":"14:00"}, ... }
  -- Keys are JS weekdays: 0 = Sunday … 6 = Saturday.
  opening_hours JSONB NOT NULL DEFAULT '{
    "0": {"closed": true},
    "1": {"open": "09:00", "close": "18:00", "break_start": "13:00", "break_end": "14:00"},
    "2": {"open": "09:00", "close": "18:00", "break_start": "13:00", "break_end": "14:00"},
    "3": {"open": "09:00", "close": "18:00", "break_start": "13:00", "break_end": "14:00"},
    "4": {"open": "09:00", "close": "18:00", "break_start": "13:00", "break_end": "14:00"},
    "5": {"open": "09:00", "close": "18:00", "break_start": "13:00", "break_end": "14:00"},
    "6": {"open": "09:00", "close": "14:00"}
  }'::jsonb,
  slot_interval_minutes INT NOT NULL DEFAULT 30
    CHECK (slot_interval_minutes BETWEEN 5 AND 240),
  min_notice_minutes INT NOT NULL DEFAULT 120
    CHECK (min_notice_minutes BETWEEN 0 AND 43200),
  booking_horizon_days INT NOT NULL DEFAULT 14
    CHECK (booking_horizon_days BETWEEN 1 AND 120),
  auto_confirm BOOLEAN NOT NULL DEFAULT TRUE,
  bot_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  bot_keywords TEXT[] NOT NULL DEFAULT ARRAY['hi','hello','hey','hii','menu','start','book','appointment','namaste','hola'],
  welcome_message TEXT NOT NULL DEFAULT 'Welcome to {clinic}! 🦷 How can we help you today?',
  emergency_message TEXT NOT NULL DEFAULT 'If you have severe pain, swelling or bleeding, please call us right away. A team member has been alerted and will reply here shortly.',
  reminders_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  reminder_hours_before INT NOT NULL DEFAULT 24
    CHECK (reminder_hours_before BETWEEN 1 AND 168),
  -- Optional approved Meta template for reminders outside the 24h
  -- customer-service window. Body params: {{1}} name, {{2}} service,
  -- {{3}} date & time, {{4}} clinic name.
  reminder_template_name TEXT,
  reminder_template_language TEXT NOT NULL DEFAULT 'en_US',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ------------------------------------------------------------
-- Services
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clinic_services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  description TEXT,
  duration_minutes INT NOT NULL DEFAULT 30 CHECK (duration_minutes BETWEEN 5 AND 480),
  price NUMERIC(10,2),
  color TEXT NOT NULL DEFAULT '#8b5cf6',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_clinic_services_account ON clinic_services(account_id, sort_order);

-- ------------------------------------------------------------
-- Practitioners
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clinic_practitioners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  title TEXT,
  color TEXT NOT NULL DEFAULT '#0ea5e9',
  -- JS weekdays this practitioner works. Empty = every clinic day.
  working_days INT[] NOT NULL DEFAULT '{}',
  -- Services they perform. Empty = all services.
  service_ids UUID[] NOT NULL DEFAULT '{}',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_clinic_practitioners_account ON clinic_practitioners(account_id, sort_order);

-- ------------------------------------------------------------
-- Appointments
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clinic_appointments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  service_id UUID REFERENCES clinic_services(id) ON DELETE SET NULL,
  practitioner_id UUID NOT NULL REFERENCES clinic_practitioners(id) ON DELETE RESTRICT,
  patient_name TEXT NOT NULL,
  patient_phone TEXT,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'confirmed'
    CHECK (status IN ('pending','confirmed','checked_in','completed','cancelled','no_show')),
  source TEXT NOT NULL DEFAULT 'dashboard'
    CHECK (source IN ('whatsapp','dashboard','walk_in','phone')),
  notes TEXT,
  cancel_reason TEXT,
  reminder_sent_at TIMESTAMPTZ,
  reschedule_count INT NOT NULL DEFAULT 0,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT clinic_appointments_time_order CHECK (ends_at > starts_at)
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'clinic_appointments_no_overlap'
  ) THEN
    ALTER TABLE clinic_appointments
      ADD CONSTRAINT clinic_appointments_no_overlap
      EXCLUDE USING gist (
        practitioner_id WITH =,
        tstzrange(starts_at, ends_at, '[)') WITH &&
      ) WHERE (status IN ('pending','confirmed','checked_in'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_clinic_appts_account_start ON clinic_appointments(account_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_clinic_appts_contact ON clinic_appointments(contact_id, starts_at DESC);
CREATE INDEX IF NOT EXISTS idx_clinic_appts_reminders
  ON clinic_appointments(starts_at)
  WHERE reminder_sent_at IS NULL AND status IN ('pending','confirmed');

-- ------------------------------------------------------------
-- Blocked times (holidays, leave). practitioner_id NULL = whole clinic.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clinic_blocked_times (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  practitioner_id UUID REFERENCES clinic_practitioners(id) ON DELETE CASCADE,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT clinic_blocked_times_order CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS idx_clinic_blocked_account ON clinic_blocked_times(account_id, starts_at);

-- ------------------------------------------------------------
-- Patient reports (files live in the private `clinic-reports` bucket;
-- only the service role reads/writes them, through API routes).
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clinic_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  appointment_id UUID REFERENCES clinic_appointments(id) ON DELETE SET NULL,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 72),
  storage_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL DEFAULT 0,
  last_sent_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_clinic_reports_contact ON clinic_reports(contact_id, created_at DESC);

-- ------------------------------------------------------------
-- Bot sessions — server-only state machine rows.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clinic_bot_sessions (
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  state TEXT NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  invalid_count INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, contact_id)
);

-- ------------------------------------------------------------
-- Same-account integrity: an appointment's practitioner / service /
-- contact must belong to the appointment's account. RLS alone can't
-- express this for FK targets, so a trigger guards it.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.clinic_appointment_same_account()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM clinic_practitioners WHERE id = NEW.practitioner_id AND account_id = NEW.account_id) THEN
    RAISE EXCEPTION 'practitioner does not belong to this account' USING ERRCODE = '23514';
  END IF;
  IF NEW.service_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM clinic_services WHERE id = NEW.service_id AND account_id = NEW.account_id) THEN
    RAISE EXCEPTION 'service does not belong to this account' USING ERRCODE = '23514';
  END IF;
  IF NEW.contact_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM contacts WHERE id = NEW.contact_id AND account_id = NEW.account_id) THEN
    RAISE EXCEPTION 'contact does not belong to this account' USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS clinic_appointment_same_account ON clinic_appointments;
CREATE TRIGGER clinic_appointment_same_account
  BEFORE INSERT OR UPDATE ON clinic_appointments
  FOR EACH ROW EXECUTE FUNCTION public.clinic_appointment_same_account();

CREATE OR REPLACE FUNCTION public.clinic_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS clinic_settings_touch ON clinic_settings;
CREATE TRIGGER clinic_settings_touch BEFORE UPDATE ON clinic_settings
  FOR EACH ROW EXECUTE FUNCTION public.clinic_touch_updated_at();
DROP TRIGGER IF EXISTS clinic_services_touch ON clinic_services;
CREATE TRIGGER clinic_services_touch BEFORE UPDATE ON clinic_services
  FOR EACH ROW EXECUTE FUNCTION public.clinic_touch_updated_at();
DROP TRIGGER IF EXISTS clinic_practitioners_touch ON clinic_practitioners;
CREATE TRIGGER clinic_practitioners_touch BEFORE UPDATE ON clinic_practitioners
  FOR EACH ROW EXECUTE FUNCTION public.clinic_touch_updated_at();

-- ------------------------------------------------------------
-- RLS
--   viewer+  read everything clinical
--   agent+   manage appointments (front desk work)
--   admin+   manage settings, services, practitioners, blocked times
--   reports / bot sessions: read for members, writes server-only
-- ------------------------------------------------------------
ALTER TABLE clinic_settings       ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_services       ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_practitioners  ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_appointments   ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_blocked_times  ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_reports        ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_bot_sessions   ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['clinic_settings','clinic_services','clinic_practitioners','clinic_blocked_times'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS "%1$s_select" ON %1$I', t);
    EXECUTE format('CREATE POLICY "%1$s_select" ON %1$I FOR SELECT TO authenticated USING (is_account_member(account_id, ''viewer''))', t);
    EXECUTE format('DROP POLICY IF EXISTS "%1$s_insert" ON %1$I', t);
    EXECUTE format('CREATE POLICY "%1$s_insert" ON %1$I FOR INSERT TO authenticated WITH CHECK (is_account_member(account_id, ''admin''))', t);
    EXECUTE format('DROP POLICY IF EXISTS "%1$s_update" ON %1$I', t);
    EXECUTE format('CREATE POLICY "%1$s_update" ON %1$I FOR UPDATE TO authenticated USING (is_account_member(account_id, ''admin'')) WITH CHECK (is_account_member(account_id, ''admin''))', t);
    EXECUTE format('DROP POLICY IF EXISTS "%1$s_delete" ON %1$I', t);
    EXECUTE format('CREATE POLICY "%1$s_delete" ON %1$I FOR DELETE TO authenticated USING (is_account_member(account_id, ''admin''))', t);
  END LOOP;
END $$;

DROP POLICY IF EXISTS "clinic_appointments_select" ON clinic_appointments;
CREATE POLICY "clinic_appointments_select" ON clinic_appointments FOR SELECT TO authenticated
  USING (is_account_member(account_id, 'viewer'));
DROP POLICY IF EXISTS "clinic_appointments_insert" ON clinic_appointments;
CREATE POLICY "clinic_appointments_insert" ON clinic_appointments FOR INSERT TO authenticated
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS "clinic_appointments_update" ON clinic_appointments;
CREATE POLICY "clinic_appointments_update" ON clinic_appointments FOR UPDATE TO authenticated
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS "clinic_appointments_delete" ON clinic_appointments;
CREATE POLICY "clinic_appointments_delete" ON clinic_appointments FOR DELETE TO authenticated
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS "clinic_reports_select" ON clinic_reports;
CREATE POLICY "clinic_reports_select" ON clinic_reports FOR SELECT TO authenticated
  USING (is_account_member(account_id, 'viewer'));
DROP POLICY IF EXISTS "clinic_reports_delete" ON clinic_reports;
CREATE POLICY "clinic_reports_delete" ON clinic_reports FOR DELETE TO authenticated
  USING (is_account_member(account_id, 'agent'));

-- Bot sessions: no policies for authenticated → server (service role) only.
REVOKE ALL ON TABLE clinic_bot_sessions FROM anon, authenticated;
REVOKE ALL ON TABLE clinic_settings, clinic_services, clinic_practitioners,
  clinic_appointments, clinic_blocked_times, clinic_reports FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE clinic_settings, clinic_services,
  clinic_practitioners, clinic_appointments, clinic_blocked_times TO authenticated;
GRANT SELECT, DELETE ON TABLE clinic_reports TO authenticated;
GRANT ALL ON TABLE clinic_settings, clinic_services, clinic_practitioners,
  clinic_appointments, clinic_blocked_times, clinic_reports, clinic_bot_sessions TO service_role;

-- ------------------------------------------------------------
-- Storage bucket for reports (private).
-- ------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('clinic-reports', 'clinic-reports', FALSE, 20971520)
ON CONFLICT (id) DO UPDATE SET public = FALSE;

-- ------------------------------------------------------------
-- Realtime: the calendar updates live when the bot books a slot.
-- ------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND tablename = 'clinic_appointments'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE clinic_appointments;
  END IF;
END $$;

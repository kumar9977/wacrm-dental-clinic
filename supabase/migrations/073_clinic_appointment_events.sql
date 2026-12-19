-- ============================================================
-- 073 — Clinic appointment events (automation outbox)
--
-- Appointments change from three places: the WhatsApp bot (server),
-- the dashboard calendar (browser, via RLS) and the reminder cron.
-- Rather than remembering to fire automations at every call site, a
-- trigger on clinic_appointments writes one row here per meaningful
-- change. The server drains the table (right after the bot or the
-- dashboard writes, and from the clinic cron as a fallback) and fires
-- the matching `appointment_*` automation trigger for each row.
--
-- Event types:
--   booked       a live appointment was created
--   confirmed    pending → confirmed
--   rescheduled  a live appointment's start time moved
--   cancelled    status → cancelled
--   completed    status → completed
--   no_show      status → no_show
--
-- Rows hang off the appointment (ON DELETE CASCADE), so they go away
-- with it and with the account. They are server-only: RLS is on and
-- there are no policies, so only the service role can read or claim
-- them.
-- ============================================================

CREATE TABLE IF NOT EXISTS clinic_appointment_events (
  id BIGSERIAL PRIMARY KEY,
  appointment_id UUID NOT NULL REFERENCES clinic_appointments(id) ON DELETE CASCADE,
  -- Copied from the appointment for the drain query; not a separate
  -- foreign key because the appointment already ties the row to the
  -- account.
  account_id UUID NOT NULL,
  contact_id UUID,
  event_type TEXT NOT NULL
    CHECK (event_type IN ('booked', 'confirmed', 'rescheduled', 'cancelled', 'completed', 'no_show')),
  -- Start time before a reschedule, for {{vars.previous_date}} etc.
  previous_starts_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  outcome TEXT
);

CREATE INDEX IF NOT EXISTS clinic_appointment_events_pending_idx
  ON clinic_appointment_events (account_id, id)
  WHERE processed_at IS NULL;

ALTER TABLE clinic_appointment_events ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.clinic_appointment_event()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event TEXT;
  v_prev TIMESTAMPTZ;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status IN ('pending', 'confirmed', 'checked_in') THEN
      v_event := 'booked';
    END IF;
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    v_event := CASE
      WHEN NEW.status = 'cancelled' THEN 'cancelled'
      WHEN NEW.status = 'completed' THEN 'completed'
      WHEN NEW.status = 'no_show' THEN 'no_show'
      WHEN NEW.status = 'confirmed' AND OLD.status = 'pending' THEN 'confirmed'
      ELSE NULL
    END;
  ELSIF NEW.starts_at IS DISTINCT FROM OLD.starts_at
        AND NEW.status IN ('pending', 'confirmed', 'checked_in') THEN
    v_event := 'rescheduled';
    v_prev := OLD.starts_at;
  END IF;

  IF v_event IS NOT NULL THEN
    INSERT INTO clinic_appointment_events
      (appointment_id, account_id, contact_id, event_type, previous_starts_at)
    VALUES
      (NEW.id, NEW.account_id, NEW.contact_id, v_event, v_prev);
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.clinic_appointment_event() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS clinic_appointment_event_trg ON clinic_appointments;
CREATE TRIGGER clinic_appointment_event_trg
  AFTER INSERT OR UPDATE OF status, starts_at ON clinic_appointments
  FOR EACH ROW
  EXECUTE FUNCTION public.clinic_appointment_event();

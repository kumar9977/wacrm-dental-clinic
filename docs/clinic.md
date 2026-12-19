# Clinic booking (dental clinics)

A WhatsApp booking assistant plus a front-desk dashboard. Patients tap a button
on the clinic's website, WhatsApp opens with "hi" already typed, and the bot
replies with a menu. It can book, reschedule and cancel visits, and send
reports, without a receptionist.

![Today overview](images/clinic/today.png)

## What patients get on WhatsApp

They send "hi" (or hello, menu, book, namaste…; you can edit the list) and get
a menu:

| Section          | Option             | What it does |
| ---------------- | ------------------ | ------------ |
| Appointments     | Book appointment   | Service → dentist (or "first available") → day → free time → confirm. Asks for their name the first time. |
|                  | My appointments    | Lists upcoming visits; each can be rescheduled or cancelled. |
| Patient services | My reports         | Sends X-rays, prescriptions or treatment plans the clinic uploaded, as files. |
| Clinic           | Hours & location   | Opening times, address, map link, phone. |
|                  | Services & prices  | Treatment list with duration and price. |
| Help             | Dental emergency   | Sends your emergency message and flags the chat for staff. |
|                  | Talk to the team   | Hands the chat to a person in the inbox. |

Patients can also type an option's number. "menu" goes back, "stop" ends the
chat, "agent" asks for a person. A booking left idle for 30 minutes expires.
Free times come from opening hours, lunch breaks, each dentist's working days,
time off and existing bookings. The database refuses double bookings, so if two
people pick the same time, the second sees fresh times.

Messages with no text (photos, voice notes) are left for staff. When the bot
does not handle a message, the existing Flows, automations and AI replies work
as before.

## Dashboard (sidebar → Clinic)

- **Today**: greeting, KPIs (today, next 7 days and expected revenue, share
  booked on WhatsApp, no-show rate), today's schedule with check-in, complete
  and no-show buttons, the WhatsApp booking link, dentist workload, a 30-day
  bookings chart and treatment mix.
- **Appointments**: day, week and list views, a filter per dentist, live
  updates. Click an empty slot to book; click a booking to confirm, check in,
  complete, mark no-show, cancel (optionally telling the patient), edit, send a
  reminder or open the chat.
- **Patients**: everyone who has booked, with visits, no-shows, next and last
  visit, and a "due for recall" filter (no visit in 6 months). A patient's panel
  shows their history and reports: upload a PDF or image (≤ 20 MB), send it on
  WhatsApp, or delete it.
- **Clinic setup**: profile, hours and booking rules, services and prices (with
  one-click typical dental services), dentists, holidays and leave, bot texts
  (with a live phone preview), and the website button builder.

| | |
| --- | --- |
| ![Appointments, week view](images/clinic/calendar-week.png) | ![New appointment](images/clinic/new-appointment.png) |
| ![Patient history and reports](images/clinic/patient-panel.png) | ![Bot settings with live preview](images/clinic/setup-bot.png) |
| ![Website button builder](images/clinic/setup-website.png) | ![Services and prices](images/clinic/setup-services.png) |

## Setting it up

1. **Apply the migrations** `071_clinic_booking.sql` and
   `072_redeem_invitation_clinic_guard.sql` (`supabase db push`, or run them in
   the SQL editor in order).
2. **Connect WhatsApp** as usual (Settings → WhatsApp). The bot answers through
   the same webhook.
3. **Clinic setup**: fill in the profile (the WhatsApp number is used for the
   link), hours, services and dentists.
4. **Website**: Clinic setup → Website button. Copy the snippet into the site
   before `</body>`:

   ```html
   <script src="https://YOUR-CRM-DOMAIN/booking-widget.js"
     data-phone="919845012345" data-text="hi" async></script>
   ```

   Optional attributes: `data-label`, `data-color`, `data-position`
   (`right`/`left`), `data-greeting`. Any element with `data-wa-book` also opens
   the chat. Without the script, a plain link works anywhere:
   `https://wa.me/919845012345?text=hi`.

## Reminders

Reminders go out a set number of hours before each visit (default 24). Call
the clinic endpoint every 1–5 minutes, with the same secret as the automations
cron (it also fires any appointment automations still queued, see below):

```bash
curl -H "x-cron-secret: $AUTOMATION_CRON_SECRET" https://YOUR-CRM-DOMAIN/api/clinic/cron
```

WhatsApp only allows free-form messages within 24 hours of the patient's last
message. Inside that window the reminder has buttons ("I'll be there",
"Reschedule", "Cancel"). Outside it, the reminder needs an approved template:
put its name and language in Clinic setup → Hours & booking rules. The template
gets four body parameters:

| Param   | Value |
| ------- | ----- |
| `{{1}}` | patient's first name |
| `{{2}}` | service |
| `{{3}}` | date and time, e.g. "Mon, 21 Dec, 10:30 AM" |
| `{{4}}` | clinic name |

Example body: *Hi {{1}}, a reminder of your {{2}} on {{3}} at {{4}}. Reply to
this message to confirm or change it.*

Booking confirmations and changes from the dashboard are sent in the same way;
when the patient is outside the 24-hour window the dashboard tells you it could
not send.

## Automations for appointments

Automations → New → Trigger type has a **Dental clinic** group:

| Trigger | Fires when |
| --- | --- |
| Appointment Booked | a live appointment is created (bot or dashboard) |
| Appointment Confirmed | a pending appointment is confirmed |
| Appointment Rescheduled | an upcoming appointment moves to a new time |
| Appointment Cancelled | the patient or the clinic cancels |
| Visit Completed | the appointment is marked completed |
| Patient No-show | the appointment is marked no-show |

Messages can use the booking details: `{{vars.first_name}}`,
`{{vars.patient_name}}`, `{{vars.service}}`, `{{vars.dentist}}`,
`{{vars.date}}`, `{{vars.time}}`, `{{vars.datetime}}`,
`{{vars.previous_datetime}}` (reschedules), `{{vars.clinic}}`,
`{{vars.clinic_phone}}`, `{{vars.address}}`, `{{vars.maps_url}}`,
`{{vars.website}}`, `{{vars.status}}`, `{{vars.cancel_reason}}`. The builder
lists them under the trigger; tap one to copy it.

The Automations page offers four dental starters: a review request two hours
after a visit (paste your Google review link first), aftercare instructions,
a missed-appointment follow-up, and tagging every patient who books.

How it works: a database trigger (migration 073) writes each appointment change
to `clinic_appointment_events`, so changes made anywhere are caught. The server
fires the matching automations straight after the bot or the dashboard saves,
and the clinic cron picks up anything left over. Each event fires once. Events
older than six hours are dropped rather than sent late, and walk-ins without a
WhatsApp contact are skipped.

The 24-hour WhatsApp rule applies here too: a free-form message step only
reaches a patient who messaged in the last 24 hours. For later follow-ups, use
a Send Template step with an approved template.

## Contacts and the main dashboard

Every contact (Contacts → open a contact, and the inbox sidebar) shows a clinic
card with the next appointment, visits, no-shows, last visit and a **Book**
button. The main dashboard shows **Today at the clinic**: completed, still to
come, awaiting confirmation, WhatsApp bookings this week, and the next four
patients. Both only appear once Clinic setup has been saved.

## Access

- Viewers can see everything.
- Agents can create and change appointments and upload or send reports.
- Admins and owners can change clinic settings, services, dentists and time off.
- Reports are stored in a private storage bucket and are only reachable through
  short-lived signed links.

## Code map

| Path | Purpose |
| ---- | ------- |
| `src/lib/clinic/bot.ts` | Conversation state machine (pure, unit tested) |
| `src/lib/clinic/dispatch.ts` | Connects the bot to the database and WhatsApp senders |
| `src/lib/clinic/slots.ts` | Free-slot calculation |
| `src/lib/clinic/notify.ts` | Confirmation, change and reminder messages |
| `src/app/api/clinic/*` | Cron, notify, and report upload/send routes |
| `src/app/(dashboard)/clinic/*` | Dashboard pages |
| `public/booking-widget.js` | Website button |

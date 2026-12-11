# Contact submissions

The Farm OS inbox at `/contact-submissions` is read-only and visible only to active users with Admin as their primary or secondary role. Other internal roles cannot read submissions through the database or the page. No existing operational records are changed.

## Public form contract

Use the public Supabase client to insert `{ inquiry_type, fields }` into `supervisor_submissions`. `inquiry_type` is `farmer`, `industry`, or `researcher`; `fields` is a nonempty object containing string values, limited to 16 KiB in its database JSON representation. Do not send `id` or `created_at`. Do not chain `.select()` after the insert: anonymous visitors have no read access. Display success only when the insert succeeds.

The database enforces a shared limit of 10 accepted submissions per minute and 100 per hour, including direct API and bulk inserts. Concurrent requests cannot bypass the counters. Rejected transactions do not consume quota. A rejected request returns HTTP 429 / code `PT429`; the form should retain its entries and ask the visitor to try again later. These are shared inbox limits, not per-visitor limits. A sustained attack can temporarily exhaust the quota; CAPTCHA at the form's server endpoint would be an additional measure if needed. No client IP or additional personal data is stored for throttling.

## Release and verification

1. Run the application, database, and browser tests on the exact PR commit.
2. Apply `20261211174742_guard_contact_submissions.sql` in one database transaction before deploying the page or public form. The table and its protection are deliberately in the same migration.
3. Verify the table's RLS, column grants, trigger, and private counter permissions. Test anonymous insertion, denied anonymous reading, active Admin reading, non-admin/inactive Admin denial, malformed data, throttling, and rollover in a disposable database.
4. Deploy the reviewed application commit and verify health, anonymous redirect, and the admin inbox. Verify the paired public form separately before announcing that visitor submissions are live.

The migration introduces only new objects. An application rollback may leave them in place safely; do not drop the table as a rollback because it may contain genuine inquiries.

# Farm OS recovery

## Detection
Filter Vercel runtime logs by application_error for uncaught server errors and backend_request for failed requests or responses taking at least 1,500 ms to return headers. Group by route or resource. These timings include network time. Check Supabase Query Performance for the same period before attributing latency to SQL. Handled errors and browser exceptions may require separate investigation.

## Application
Record the live commit and deployment. Check that the prior deployment supports the current database. In Vercel select the last healthy production deployment and use Instant Rollback. Run SMOKE_BASE_URL=https://www.jivawater.org npm run release:smoke and check authenticated My Work, Pilots and a test submission. Promote the corrected build only after repeating checks on preview. Rolling back the application leaves database writes in place.

## Data
Pause writes and outbound workflows. Record the last good timestamp in UTC and preserve current data for reconciliation. Check Supabase database backups and point-in-time availability. Restore to an isolated project first. Keep outbound jobs disabled. Check migrations, policies, counts, sample records, auth and separately backed-up Storage objects. A database backup contains file metadata only. Reconcile newer writes and obtain incident owner approval before production cutover. Recheck uploads, downloads and role access before resuming writes and jobs.

For a local logical restore, use pg_dump -Fc and pg_restore --exit-on-error with local administrative ownership in an empty database. Use an archive list excluding pg_cron and cron entries when restoring outside the configured scheduler database. Verify scheduled jobs separately before reactivation.

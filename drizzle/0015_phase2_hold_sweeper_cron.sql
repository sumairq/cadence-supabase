-- Cadence Phase 2 — schedule the expired-hold sweeper.
--
-- Kept as its own migration so that a cron problem (extension unavailable on a
-- given plan, scheduler disabled) fails in isolation rather than taking the
-- schema migration down with it.
--
-- pg_cron rather than a Vercel cron route, deliberately. A route would have to
-- authenticate as something, and the only credential with the necessary reach
-- is the service-role key — which Phase 2 confines to the webhook handler.
-- pg_cron runs inside Postgres as the job's owner, so the sweeper needs no key
-- at all, and release_expired_holds() can stay executable by no API role.
--
-- Every minute: the hold window is 15 minutes, so worst-case a released slot
-- reappears in the directory ~60s late. book_slot() also reclaims a lapsed
-- hold inline for the slot being booked, so an interactive booker never waits
-- for this job.
CREATE EXTENSION IF NOT EXISTS "pg_cron";
--> statement-breakpoint

-- cron.schedule upserts on job name, so re-running this migration re-points the
-- existing job rather than accumulating duplicates.
SELECT cron.schedule(
  'cadence-release-expired-holds',
  '* * * * *',
  $job$SELECT public.release_expired_holds()$job$
);

-- ============================================================
-- The AI model's health can be written to the run log by the app's own server function (audit item 8.5, second layer)
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 047.
--
-- What this does. The run log (public.job_runs, migration 029) records each run of a scheduled job and said who started it: the
-- scheduler ("cron") or an admin ("manual"). The AI helper's server function (gemini-proxy) now also writes a line when Google says the
-- AI model it asks for is gone, and one when the model answers again, so the Insights page can show a red line instead of the owner
-- hearing about it from a person. Those lines are started by the app itself, so "app" is added to the allowed values. Nothing else
-- changes: the same table, the same closed access (only the server's own key writes; only an admin reads, through
-- public.admin_last_job_runs('ai-model')).
--
-- UNDO: alter table public.job_runs drop constraint job_runs_triggered_by_check,
--         add constraint job_runs_triggered_by_check check (triggered_by in ('cron', 'manual'));   -- after deleting any 'app' rows
-- ============================================================

alter table public.job_runs drop constraint if exists job_runs_triggered_by_check;
alter table public.job_runs add constraint job_runs_triggered_by_check check (triggered_by in ('cron', 'manual', 'app'));

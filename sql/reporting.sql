-- Read-only access for Grafana (grafana.callistoinnovations.com).
-- Run once in the Supabase SQL editor after the bot has started at least once (it creates the tables).
-- Safe to re-run: views are replaced, and the role is only created if it is missing.
--
-- Grafana connects as grafana_el and can read only the views below. The `reporting` schema is not in Supabase's
-- exposed API schemas, and the views run as their owner, so the RLS on the bot's tables stays shut for everyone else.

create schema if not exists reporting;

-- Raw history.
create or replace view reporting.events as
select id, "occurredAt" as occurred_at, kind, "actorId" as actor_id, "subjectId" as subject_id, amount, "refId" as ref_id, meta
from public.el_events;

-- One row per reviewed log, with how long it waited.
create or replace view reporting.log_reviews as
select
  id,
  "occurredAt" as reviewed_at,
  (meta ->> 'submittedAt')::timestamptz as submitted_at,
  extract(epoch from ("occurredAt" - (meta ->> 'submittedAt')::timestamptz)) as review_seconds,
  kind = 'log_approved' as approved,
  meta ->> 'logType' as log_type,
  "actorId" as reviewer_id,
  "subjectId" as submitter_id,
  amount,
  "refId" as log_id
from public.el_events
where kind in ('log_approved', 'log_denied');

-- Tokens in and out of circulation. Positive = issued, negative = spent or removed.
create or replace view reporting.token_flow as
select
  "occurredAt" as occurred_at,
  kind,
  coalesce(meta ->> 'source', meta ->> 'item', meta ->> 'logType', kind) as source,
  "subjectId" as user_id,
  case when kind = 'tokens_spent' then -amount else amount end as delta
from public.el_events
where kind in ('log_approved', 'tokens_awarded', 'medal_awarded', 'tokens_adjusted', 'tokens_spent')
  and amount is not null;

create or replace view reporting.job_runs as
select id, job, "startedAt" as started_at, "finishedAt" as finished_at, ok, error from public.job_runs;

create or replace view reporting.health_checks as
select name, ok, detail, "checkedAt" as checked_at from public.health_checks;

-- Logs waiting for review. Rows disappear once reviewed, so this is the live queue.
create or replace view reporting.pending_logs as
select 'token' as log_type, "keyId" as log_id, "userId" as user_id, duty, amount, "createdAt" as submitted_at
from public.token_logs
union all
select 'build' as log_type, "keyId" as log_id, "userId" as user_id, null as duty, amount, "createdAt" as submitted_at
from public.build_logs;

-- Exam sittings, without the questions, answers or DM details. updated_at is when an awaiting_review attempt entered the
-- review queue (nothing else touches it until staff decide). New columns go at the end: create or replace can't reorder.
create or replace view reporting.exam_attempts as
select id, "userId" as user_id, "examId" as exam_id, status, score, promoted,
  "createdAt" as started_at, "completedAt" as completed_at, "updatedAt" as updated_at
from public.exam_attempts;

-- Every medal held, including ones awarded before el_events existed.
create or replace view reporting.medals as
select uuid as id, "userId" as user_id, medal, type, "createdAt" as awarded_at
from public.medals;

-- Current token balances.
create or replace view reporting.balances as
select "userId" as user_id, tokens, totaltokens as total_tokens
from public.users;

-- Casino running totals, converted from credits to tokens (5 credits = 1 token, as the bot shows them).
create or replace view reporting.casino_accounts as
select
  "userId" as user_id,
  credit / 5 as credit_tokens,
  "totalStaked" / 5 as staked_tokens,
  "totalWon" / 5 as won_tokens,
  "totalLost" / 5 as lost_tokens,
  balance / 5 as balance_tokens
from public.casino_accounts;

create or replace view reporting.casino_pot as
select "croupierId" as croupier_id, "communityPot" / 5 as pot_tokens
from public.casino_croupiers;

-- Members the bot knows about. first_seen is when their users row was created (first log, verify or award).
create or replace view reporting.members as
select "userId" as user_id, "robloxId" is not null as verified, totaljobs as total_jobs, tokens, "createdAt" as first_seen
from public.users;

-- Current suspensions. Rows are deleted when the daily job lifts them.
create or replace view reporting.suspensions as
select "userId" as user_id, duration as days, previousrank as previous_rank, "createdAt" as suspended_at,
  "createdAt" + make_interval(days => duration) as ends_at
from public.suspensions;

-- Active temporary roles (bought in the shop or granted by an admin).
create or replace view reporting.temp_roles as
select "userId" as user_id, role as role_id, duration as days, "createdAt" as granted_at,
  "createdAt" + make_interval(days => duration) as expires_at
from public.temp_roles;

-- Job counters behind the automatic medals.
create or replace view reporting.job_counters as
select "userId" as user_id, "RIS" as ris, "BT" as bt, coalesce("RMP", 0) as rmp, coalesce("RS", 0) as rs, coalesce("ME", 0) as me
from public.job_trackers;

create or replace view reporting.managerial as
select "userId" as user_id, "count" from public.managerial_counts;

-- Spreadsheet carry-over, without names or Roblox IDs.
create or replace view reporting.legacy_tokens as
select amount, "claimedBy" is not null as claimed, "claimedAt" as claimed_at
from public.legacy_tokens;

create or replace view reporting.trainees as
select "userId" as user_id, "createdAt" as since from public.trainee_tickers;

-- Roblox accounts holding main-group Staff as of the last Staff tracker run. Count only.
create or replace view reporting.staff_tracked as
select "createdAt" as added_at from public.el_staff;

create or replace view reporting.verify_drives as
select id, "startedBy" as started_by, status, deadline, "createdAt" as created_at, "updatedAt" as updated_at
from public.verify_drives;

-- One row per finished slash command.
create or replace view reporting.commands as
select "occurredAt" as occurred_at, "actorId" as user_id,
  concat_ws(' ', '/' || (meta ->> 'command'), meta ->> 'group', meta ->> 'subcommand') as command,
  meta ->> 'command' as base_command,
  meta ->> 'outcome' as outcome,
  (meta ->> 'ms')::int as ms
from public.el_events
where kind = 'command_used';

-- One row per settled casino round, in tokens (5 credits = 1 token). net is the player's result: positive = player won.
create or replace view reporting.casino_rounds as
select "occurredAt" as occurred_at, "subjectId" as user_id, meta ->> 'game' as game,
  (meta ->> 'bet')::float8 / 5 as bet_tokens,
  (meta ->> 'returned')::float8 / 5 as returned_tokens,
  ((meta ->> 'returned')::float8 - (meta ->> 'bet')::float8) / 5 as net_tokens,
  coalesce(meta ->> 'result', meta ->> 'symbol', meta ->> 'colour') as detail
from public.el_events
where kind = 'casino_round';

-- Main-group Staff tracker (src/lib/mainStaff.ts): one row per member seen gaining (promote) or losing (demote) Staff.
-- The main group sets Staff itself; the bot only reads it. Rows from before 2026-11-24, when the bot still changed
-- ranks, can also be track, untrack or failed, with other sources.
-- roblox_id is the member's Roblox account, user_id their linked Discord account (null if not linked). department and
-- department_rank are the data/mainstaff.json department they came from, if any; for demote, department is the one
-- they were last seen in (no rank). main_rank is before the change (3 on tracker promotions).
-- Dropped first because the columns changed when the sync moved from E&L-only to every department. Nothing depends on
-- these views, and the grants at the bottom cover the new ones.
drop view if exists reporting.main_staff_changes;
create view reporting.main_staff_changes as
select "occurredAt" as occurred_at, meta ->> 'action' as action, meta ->> 'source' as source,
  "refId" as roblox_id, "subjectId" as user_id,
  meta ->> 'department' as department, (meta ->> 'departmentRank')::int as department_rank,
  (meta ->> 'mainRank')::int as main_rank,
  meta ->> 'attempted' as attempted, meta ->> 'error' as error,
  coalesce((meta ->> 'dryRun')::boolean, false) as dry_run
from public.el_events
where kind = 'main_staff_synced';

-- Everyone holding main-group Staff as of the last tracker run, with their linked Discord account.
-- For the Main Org dashboard; reporting.staff_tracked above stays count-only for the E&L org.
-- department is the data/mainstaff.json department whose Staff range they were last seen in (null if none).
create or replace view reporting.main_staff_tracked as
select s."robloxId" as roblox_id, u."userId" as user_id, s."createdAt" as added_at, s.department
from public.el_staff s
left join lateral (select "userId" from public.users where "robloxId" = s."robloxId" limit 1) u on true;

-- One row per Staff tracker run (daily, or `bun run staff:check`). tracked/untracked/failed are only set on old sync runs.
-- mode is 'observe' on tracker runs (null on old sync runs), where checked is how many hold Staff. baseline marks the
-- first tracker run, which matched el_staff to the group without recording per-member events.
drop view if exists reporting.main_staff_scans;
create view reporting.main_staff_scans as
select "occurredAt" as occurred_at,
  (meta ->> 'checked')::int as checked,
  (meta ->> 'promote')::int as promoted,
  (meta ->> 'demote')::int as demoted,
  (meta ->> 'track')::int as tracked,
  (meta ->> 'untrack')::int as untracked,
  (meta ->> 'failed')::int as failed,
  coalesce((meta ->> 'dryRun')::boolean, false) as dry_run,
  meta ->> 'mode' as mode,
  coalesce((meta ->> 'baseline')::boolean, false) as baseline
from public.el_events
where kind = 'main_staff_scan';

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'grafana_el') then
    -- Replace the password before running, and put the same one in callisto-observability/.env.
    create role grafana_el login password 'CHANGE_ME';
  end if;
end $$;

grant usage on schema reporting to grafana_el;
grant select on all tables in schema reporting to grafana_el;
alter default privileges in schema reporting grant select on tables to grafana_el;
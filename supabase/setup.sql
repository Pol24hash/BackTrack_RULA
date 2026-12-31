-- ============================================================================
-- BackTrack: Supabase setup
-- Paste this whole file into  Supabase > SQL Editor > New query  and press Run.
-- It is safe to run again: it only adds what is missing and refreshes the rules.
-- ============================================================================

-- ---------- 1. Tables ----------------------------------------------------------

-- One row per account. The login itself (password) lives in Supabase's own auth.users;
-- people log in to the PWA as  username@backtrack.local  (the PWA adds the ending for them).
create table if not exists public.profiles (
  id                   uuid primary key references auth.users (id) on delete cascade,
  hub_user_id          integer,                                   -- the account's number on the Hub computer
  username             text not null,
  full_name            text not null default '',
  email                text,                                      -- the person's real email, only for the admin's records
  role                 text not null check (role in ('admin', 'user', 'pt')),
  active               boolean not null default true,
  must_change_password boolean not null default true,             -- the PWA asks for a new password while this is true
  consented_at         timestamptz,                               -- when the person agreed to being monitored (null = not yet)
  created_at           timestamptz not null default now()
);
create unique index if not exists profiles_username_key on public.profiles (lower(username));

-- The 17 stations ("Station B4") and who sits at each.
create table if not exists public.seats (
  id        integer primary key,
  code      text not null,
  cam       integer,                                              -- camera channel on the Hub
  available boolean not null default true,
  user_id   uuid references public.profiles (id) on delete set null
);
create index if not exists seats_user_idx on public.seats (user_id);

-- Monitoring times. day = a date; day empty = repeats every week on that weekday (0 = Monday).
create table if not exists public.schedules (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  day         date,
  weekday     smallint not null check (weekday between 0 and 6),
  start_time  time not null,
  end_time    time not null,
  break_start time,                                               -- monitoring pauses from break_start to break_end
  break_end   time,
  check (end_time > start_time)
);
create index if not exists schedules_user_idx on public.schedules (user_id, day);

-- Every stretch of one posture. The RULA score is averaged over the stretch.
create table if not exists public.posture_log (
  id        bigint generated always as identity primary key,
  hub_key   text not null unique,                                 -- names the row on the Hub, so a re-upload never doubles it
  user_id   uuid not null references public.profiles (id) on delete cascade,
  seat_id   integer,
  posture   text not null check (posture in ('upright', 'leanback', 'slouching', 'leaning_sideways')),
  started   timestamptz not null,
  ended     timestamptz not null,
  day       date not null,                                        -- the day it began, in the Hub's time zone
  rula_avg  numeric(3, 1),
  rula_max  smallint,
  samples   integer not null default 0
);
create index if not exists posture_log_user_day_idx on public.posture_log (user_id, day);

-- Total time per posture per person per day (what the day, week and month charts read).
create table if not exists public.daily_posture (
  user_id uuid not null references public.profiles (id) on delete cascade,
  day     date not null,
  posture text not null check (posture in ('upright', 'leanback', 'slouching', 'leaning_sideways')),
  seconds integer not null default 0,
  minutes numeric(8, 1) generated always as (round(seconds / 60.0, 1)) stored,
  primary key (user_id, day, posture)
);

-- One line per person per day: totals and the RULA average.
create table if not exists public.daily_summary (
  user_id          uuid not null references public.profiles (id) on delete cascade,
  day              date not null,
  observed_seconds integer not null default 0,
  upright_seconds  integer not null default 0,
  rula_avg         numeric(3, 1),
  rula_max         smallint,
  changes          integer not null default 0,
  snapshots        integer not null default 0,
  primary key (user_id, day)
);

-- Pictures of bad posture: the picture is in Storage (bucket "snapshots"), the keypoints are kept here as numbers too.
-- keypoints = {"size": [width, height], "points": [[x, y] or null, ... 13 points], "rula": 5}
create table if not exists public.snapshots (
  id         uuid primary key default gen_random_uuid(),
  hub_key    text not null unique,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  taken_at   timestamptz not null,
  day        date not null,
  posture    text not null,
  rula       smallint,
  path       text not null,                                       -- <user id>/<day>/<time>-<n>.jpg inside the bucket
  keypoints  jsonb,
  created_at timestamptz not null default now()
);
create index if not exists snapshots_user_time_idx on public.snapshots (user_id, taken_at desc);

-- ---------- 2. Week and month totals (for the comparisons) ---------------------
create or replace view public.weekly_summary with (security_invoker = true) as
  select user_id,
         date_trunc('week', day)::date                                 as week,
         sum(observed_seconds)                                         as observed_seconds,
         sum(upright_seconds)                                          as upright_seconds,
         round(100.0 * sum(upright_seconds) / nullif(sum(observed_seconds), 0), 1) as upright_pct,
         round(avg(rula_avg), 1)                                       as rula_avg,
         sum(snapshots)                                                as snapshots
  from public.daily_summary group by user_id, date_trunc('week', day);

create or replace view public.monthly_summary with (security_invoker = true) as
  select user_id,
         date_trunc('month', day)::date                                as month,
         sum(observed_seconds)                                         as observed_seconds,
         sum(upright_seconds)                                          as upright_seconds,
         round(100.0 * sum(upright_seconds) / nullif(sum(observed_seconds), 0), 1) as upright_pct,
         round(avg(rula_avg), 1)                                       as rula_avg,
         sum(snapshots)                                                as snapshots
  from public.daily_summary group by user_id, date_trunc('month', day);

-- ---------- 3. Who may see what -------------------------------------------------
-- The Hub writes with the secret key, which skips these rules.
-- The PWA uses a logged-in person's key: it can only READ, and only its own rows (admins read everyone's).

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin' and active);
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

alter table public.profiles       enable row level security;
alter table public.seats          enable row level security;
alter table public.schedules      enable row level security;
alter table public.posture_log    enable row level security;
alter table public.daily_posture  enable row level security;
alter table public.daily_summary  enable row level security;
alter table public.snapshots      enable row level security;

drop policy if exists "read own profile"  on public.profiles;
drop policy if exists "read own seat"     on public.seats;
drop policy if exists "read own schedule" on public.schedules;
drop policy if exists "read own log"      on public.posture_log;
drop policy if exists "read own days"     on public.daily_posture;
drop policy if exists "read own summary"  on public.daily_summary;
drop policy if exists "read own snapshots" on public.snapshots;

create policy "read own profile"   on public.profiles      for select to authenticated using (id = auth.uid()      or public.is_admin());
create policy "read own seat"      on public.seats         for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy "read own schedule"  on public.schedules     for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy "read own log"       on public.posture_log   for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy "read own days"      on public.daily_posture for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy "read own summary"   on public.daily_summary for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy "read own snapshots" on public.snapshots     for select to authenticated using (user_id = auth.uid() or public.is_admin());

-- No insert / update / delete policies exist, and the permissions are taken away as well.
revoke all on all tables in schema public from anon, authenticated;
grant select on public.profiles, public.seats, public.schedules, public.posture_log, public.daily_posture,
                public.daily_summary, public.snapshots, public.weekly_summary, public.monthly_summary to authenticated;

-- The only two things a person may change themselves, through these two functions:
create or replace function public.mark_password_changed() returns void
language sql security definer set search_path = public as $$
  update public.profiles set must_change_password = false where id = auth.uid();
$$;
create or replace function public.record_consent() returns void
language sql security definer set search_path = public as $$
  update public.profiles set consented_at = coalesce(consented_at, now()) where id = auth.uid();
$$;
revoke all on function public.mark_password_changed() from public, anon;
revoke all on function public.record_consent()        from public, anon;
grant execute on function public.mark_password_changed() to authenticated;
grant execute on function public.record_consent()        to authenticated;

-- ---------- 4. Picture storage (private) ---------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('snapshots', 'snapshots', false, 2097152, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 2097152, allowed_mime_types = array['image/jpeg'];

drop policy if exists "read own snapshot files" on storage.objects;
create policy "read own snapshot files" on storage.objects for select to authenticated
  using (bucket_id = 'snapshots' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));
-- Only the Hub uploads and deletes pictures (it deletes the ones older than SNAPSHOT_KEEP_DAYS every day).

-- Done. Next: Project Settings > API Keys, copy the Project URL and the Secret key into the Hub's .env file.

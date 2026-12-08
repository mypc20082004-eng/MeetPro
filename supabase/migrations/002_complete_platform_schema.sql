-- MeetPro Production PostgreSQL Migration 002
-- Adds complete collaboration, recording storage, polls, breakout rooms, whiteboard, and notifications tables.
-- Safe to run incrementally after 001_initial_schema.sql.

-- 1. Extend profiles with personal_meeting_code
alter table public.profiles
  add column if not exists personal_meeting_code text unique;

-- 2. Extend meetings with granular participant permissions
alter table public.meetings
  add column if not exists allow_participant_video boolean not null default true,
  add column if not exists allow_participant_whiteboard boolean not null default true;

-- Refresh meetings_safe view to include new permission flags while still omitting passcode_hash
create or replace view public.meetings_safe as
select
  id, meeting_code, title, host_id, host_name, has_passcode,
  waiting_room_enabled, is_locked, scale_mode, audio_first_mode,
  allow_participant_unmute, allow_participant_video,
  allow_participant_screen_share, allow_participant_chat,
  allow_participant_whiteboard,
  status, scheduled_at, duration_minutes, timezone, recurrence,
  started_at, ended_at, peak_participants, created_at
from public.meetings;

-- 3. BREAKOUT ROOMS
create table if not exists public.breakout_rooms (
  id uuid primary key default uuid_generate_v4(),
  meeting_id uuid references public.meetings(id) on delete cascade,
  meeting_code text not null,
  name text not null,
  is_open boolean not null default false,
  ends_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_breakout_rooms_meeting_code on public.breakout_rooms (meeting_code);

-- 4. BREAKOUT ROOM PARTICIPANTS
create table if not exists public.breakout_room_participants (
  id uuid primary key default uuid_generate_v4(),
  breakout_room_id uuid not null references public.breakout_rooms(id) on delete cascade,
  meeting_code text not null,
  user_id uuid references public.profiles(id) on delete cascade,
  assigned_at timestamptz not null default now(),
  unique (breakout_room_id, user_id)
);

create index if not exists idx_breakout_participants_room on public.breakout_room_participants (breakout_room_id);
create index if not exists idx_breakout_participants_user on public.breakout_room_participants (user_id);

-- 5. WHITEBOARD SESSIONS
create table if not exists public.whiteboard_sessions (
  id uuid primary key default uuid_generate_v4(),
  meeting_id uuid references public.meetings(id) on delete cascade,
  meeting_code text unique not null,
  elements jsonb not null default '[]'::jsonb,
  saved_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists idx_whiteboard_meeting_code on public.whiteboard_sessions (meeting_code);

-- 6. POLLS
create table if not exists public.polls (
  id uuid primary key default uuid_generate_v4(),
  meeting_id uuid references public.meetings(id) on delete cascade,
  meeting_code text not null,
  question text not null,
  options jsonb not null default '[]'::jsonb,
  is_closed boolean not null default false,
  created_by_id uuid references public.profiles(id) on delete set null,
  created_by text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_polls_meeting_code on public.polls (meeting_code, created_at desc);

-- 7. POLL VOTES
create table if not exists public.poll_votes (
  id uuid primary key default uuid_generate_v4(),
  poll_id uuid not null references public.polls(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  option_id text not null,
  created_at timestamptz not null default now(),
  unique (poll_id, user_id)
);

create index if not exists idx_poll_votes_poll_id on public.poll_votes (poll_id);

-- 8. NOTIFICATIONS
create table if not exists public.notifications (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  type text not null default 'info' check (type in ('invitation', 'meeting', 'recording', 'security', 'info')),
  title text not null,
  body text,
  meeting_code text,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_user_created on public.notifications (user_id, created_at desc);
create index if not exists idx_notifications_unread on public.notifications (user_id, is_read) where is_read = false;

-- Enable Row Level Security
alter table public.breakout_rooms enable row level security;
alter table public.breakout_room_participants enable row level security;
alter table public.whiteboard_sessions enable row level security;
alter table public.polls enable row level security;
alter table public.poll_votes enable row level security;
alter table public.notifications enable row level security;

-- RLS POLICIES

-- Breakout rooms: visible to host and meeting participants; host manages
create policy "Breakout rooms visible to participants and host"
  on public.breakout_rooms for select to authenticated
  using (
    exists (
      select 1 from public.meetings m
      where m.meeting_code = breakout_rooms.meeting_code and m.host_id = auth.uid()
    )
    or exists (
      select 1 from public.meeting_participants mp
      where mp.meeting_code = breakout_rooms.meeting_code and mp.user_id = auth.uid()
    )
  );

create policy "Hosts manage breakout rooms"
  on public.breakout_rooms for all to authenticated
  using (
    exists (
      select 1 from public.meetings m
      where m.meeting_code = breakout_rooms.meeting_code and m.host_id = auth.uid()
    )
  );

-- Breakout participants: visible to self or host
create policy "Breakout assignments visible to user or host"
  on public.breakout_room_participants for select to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.meetings m
      where m.meeting_code = breakout_room_participants.meeting_code and m.host_id = auth.uid()
    )
  );

-- Whiteboard sessions: readable & writable by room participants/host
create policy "Whiteboard sessions readable by room members"
  on public.whiteboard_sessions for select to authenticated
  using (
    exists (
      select 1 from public.meetings m
      where m.meeting_code = whiteboard_sessions.meeting_code and m.host_id = auth.uid()
    )
    or exists (
      select 1 from public.meeting_participants mp
      where mp.meeting_code = whiteboard_sessions.meeting_code and mp.user_id = auth.uid()
    )
  );

create policy "Whiteboard sessions managed by room members"
  on public.whiteboard_sessions for all to authenticated
  using (
    exists (
      select 1 from public.meetings m
      where m.meeting_code = whiteboard_sessions.meeting_code and m.host_id = auth.uid()
    )
    or exists (
      select 1 from public.meeting_participants mp
      where mp.meeting_code = whiteboard_sessions.meeting_code and mp.user_id = auth.uid()
    )
  );

-- Polls: visible to room participants/host; host creates/updates
create policy "Polls visible to room participants"
  on public.polls for select to authenticated
  using (
    exists (
      select 1 from public.meetings m
      where m.meeting_code = polls.meeting_code and m.host_id = auth.uid()
    )
    or exists (
      select 1 from public.meeting_participants mp
      where mp.meeting_code = polls.meeting_code and mp.user_id = auth.uid()
    )
  );

create policy "Hosts create and manage polls"
  on public.polls for all to authenticated
  using (
    exists (
      select 1 from public.meetings m
      where m.meeting_code = polls.meeting_code and m.host_id = auth.uid()
    )
  );

-- Poll votes: users insert/view own vote, host views aggregate
create policy "Users view own votes or host views poll votes"
  on public.poll_votes for select to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.polls p
      join public.meetings m on m.meeting_code = p.meeting_code
      where p.id = poll_votes.poll_id and m.host_id = auth.uid()
    )
  );

create policy "Users insert own poll vote"
  on public.poll_votes for insert to authenticated
  with check (user_id = auth.uid());

-- Notifications: strict user-private access
create policy "Users read own notifications"
  on public.notifications for select to authenticated
  using (user_id = auth.uid());

create policy "Users update own notifications"
  on public.notifications for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- Realtime publications for polls & notifications
alter publication supabase_realtime add table public.polls;
alter publication supabase_realtime add table public.notifications;

-- Storage buckets (recordings & meeting attachments) - private by default
insert into storage.buckets (id, name, public)
values ('meeting-recordings', 'meeting-recordings', false)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('meeting-files', 'meeting-files', false)
on conflict (id) do nothing;

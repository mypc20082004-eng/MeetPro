-- MeetPro Production PostgreSQL Migration 001
-- Run in Supabase SQL Editor or via `supabase db push`

create extension if not exists "uuid-ossp";

-- 1. PROFILES
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text unique not null,
  full_name text not null,
  avatar_url text,
  job_title text default 'Team Member',
  role text not null default 'member' check (role in ('admin', 'member')),
  email_verified boolean not null default false,
  is_suspended boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_email on public.profiles (email);
create index if not exists idx_profiles_role on public.profiles (role);

-- 2. MEETINGS
create table if not exists public.meetings (
  id uuid primary key default uuid_generate_v4(),
  meeting_code text unique not null,
  title text not null,
  host_id uuid references public.profiles(id) on delete set null,
  host_name text not null,
  passcode_hash text,
  has_passcode boolean not null default false,
  waiting_room_enabled boolean not null default true,
  is_locked boolean not null default false,
  scale_mode text not null default 'standard' check (scale_mode in ('standard', 'large')),
  audio_first_mode boolean not null default false,
  allow_participant_unmute boolean not null default true,
  allow_participant_screen_share boolean not null default true,
  allow_participant_chat boolean not null default true,
  status text not null default 'scheduled' check (status in ('scheduled', 'live', 'ended')),
  scheduled_at timestamptz,
  duration_minutes integer not null default 45,
  timezone text default 'UTC',
  recurrence text default 'none' check (recurrence in ('none', 'daily', 'weekly')),
  started_at timestamptz,
  ended_at timestamptz,
  peak_participants integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_meetings_code on public.meetings (meeting_code);
create index if not exists idx_meetings_host_id on public.meetings (host_id);
create index if not exists idx_meetings_status_scheduled on public.meetings (status, scheduled_at desc);

-- 3. MEETING PARTICIPANTS
create table if not exists public.meeting_participants (
  id uuid primary key default uuid_generate_v4(),
  meeting_id uuid not null references public.meetings(id) on delete cascade,
  meeting_code text not null,
  user_id uuid references public.profiles(id) on delete set null,
  display_name text not null,
  role text not null default 'participant' check (role in ('host', 'cohost', 'speaker', 'audience', 'participant')),
  joined_at timestamptz not null default now(),
  left_at timestamptz
);

create index if not exists idx_participants_meeting_id on public.meeting_participants (meeting_id);
create index if not exists idx_participants_meeting_code on public.meeting_participants (meeting_code);
create index if not exists idx_participants_user_id on public.meeting_participants (user_id);

-- 4. MEETING MESSAGES
create table if not exists public.meeting_messages (
  id uuid primary key default uuid_generate_v4(),
  meeting_id uuid references public.meetings(id) on delete cascade,
  meeting_code text not null,
  sender_id uuid references public.profiles(id) on delete set null,
  sender_name text not null,
  sender_avatar text,
  recipient_id text not null default 'everyone',
  recipient_name text not null default 'Everyone',
  content text not null,
  attachment_name text,
  attachment_url text,
  attachment_size bigint,
  created_at timestamptz not null default now()
);

create index if not exists idx_messages_meeting_code_created on public.meeting_messages (meeting_code, created_at asc);
create index if not exists idx_messages_sender_id on public.meeting_messages (sender_id);

-- 5. MEETING INVITATIONS
create table if not exists public.meeting_invitations (
  id uuid primary key default uuid_generate_v4(),
  meeting_id uuid not null references public.meetings(id) on delete cascade,
  meeting_code text not null,
  meeting_title text not null,
  invited_email text not null,
  invited_by uuid references public.profiles(id) on delete set null,
  invited_by_name text not null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  unique (meeting_id, invited_email)
);

create index if not exists idx_invitations_email on public.meeting_invitations (invited_email);
create index if not exists idx_invitations_meeting_code on public.meeting_invitations (meeting_code);

-- 6. MEETING RECORDINGS
create table if not exists public.meeting_recordings (
  id uuid primary key default uuid_generate_v4(),
  meeting_id uuid references public.meetings(id) on delete set null,
  meeting_code text not null,
  meeting_title text not null,
  recorded_by_id uuid references public.profiles(id) on delete set null,
  recorded_by text not null,
  duration_seconds integer not null default 0,
  size_bytes bigint not null default 0,
  format text not null default 'video/webm',
  storage_url text,
  created_at timestamptz not null default now()
);

create index if not exists idx_recordings_meeting_code on public.meeting_recordings (meeting_code);
create index if not exists idx_recordings_created on public.meeting_recordings (created_at desc);

-- 7. MEETING SUMMARIES
create table if not exists public.meeting_summaries (
  id uuid primary key default uuid_generate_v4(),
  meeting_id uuid references public.meetings(id) on delete cascade,
  meeting_code text not null,
  meeting_title text not null,
  overview text not null,
  key_decisions jsonb not null default '[]'::jsonb,
  action_items jsonb not null default '[]'::jsonb,
  generated_by text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_summaries_meeting_code on public.meeting_summaries (meeting_code);

-- Enable Row Level Security across all tables
alter table public.profiles enable row level security;
alter table public.meetings enable row level security;
alter table public.meeting_participants enable row level security;
alter table public.meeting_messages enable row level security;
alter table public.meeting_invitations enable row level security;
alter table public.meeting_recordings enable row level security;
alter table public.meeting_summaries enable row level security;

-- Helper view omitting passcode_hash for safe client querying
create or replace view public.meetings_safe as
select
  id, meeting_code, title, host_id, host_name, has_passcode,
  waiting_room_enabled, is_locked, scale_mode, audio_first_mode,
  allow_participant_unmute, allow_participant_screen_share, allow_participant_chat,
  status, scheduled_at, duration_minutes, timezone, recurrence,
  started_at, ended_at, peak_participants, created_at
from public.meetings;

-- RLS POLICIES

-- Profiles: authenticated users can read profiles; only self (or admin) can update own profile
create policy "Profiles readable by authenticated users"
  on public.profiles for select to authenticated
  using (true);

create policy "Users insert own profile"
  on public.profiles for insert to authenticated
  with check (auth.uid() = id);

create policy "Users update own profile"
  on public.profiles for update to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- Meetings: host, invited users, or participants can read; only authenticated host can create/update/delete
create policy "Meetings readable by host, invitee, or participant"
  on public.meetings for select to authenticated
  using (
    auth.uid() = host_id
    or exists (
      select 1 from public.meeting_participants mp
      where mp.meeting_id = meetings.id and mp.user_id = auth.uid()
    )
    or exists (
      select 1 from public.meeting_invitations mi
      join public.profiles p on p.id = auth.uid()
      where mi.meeting_id = meetings.id and lower(mi.invited_email) = lower(p.email)
    )
  );

create policy "Authenticated users create own meetings"
  on public.meetings for insert to authenticated
  with check (auth.uid() = host_id);

create policy "Hosts update own meetings"
  on public.meetings for update to authenticated
  using (auth.uid() = host_id);

create policy "Hosts delete own meetings"
  on public.meetings for delete to authenticated
  using (auth.uid() = host_id);

-- Meeting Participants: readable by meeting members or host
create policy "Participants visible to room members and host"
  on public.meeting_participants for select to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.meetings m
      where m.id = meeting_participants.meeting_id and m.host_id = auth.uid()
    )
  );

create policy "Users insert own participation"
  on public.meeting_participants for insert to authenticated
  with check (user_id = auth.uid());

-- Meeting Messages: readable by sender, direct recipient, or room participants; no direct reading of someone else's DMs
create policy "Messages visible to room participants and DM recipients"
  on public.meeting_messages for select to authenticated
  using (
    sender_id = auth.uid()
    or recipient_id = auth.uid()::text
    or (
      recipient_id = 'everyone'
      and exists (
        select 1 from public.meeting_participants mp
        where mp.meeting_code = meeting_messages.meeting_code and mp.user_id = auth.uid()
      )
    )
  );

create policy "Participants insert own messages"
  on public.meeting_messages for insert to authenticated
  with check (sender_id = auth.uid());

-- Meeting Invitations: visible to host who sent or invitee matching profile email
create policy "Invitations visible to inviter or invitee"
  on public.meeting_invitations for select to authenticated
  using (
    invited_by = auth.uid()
    or exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and lower(p.email) = lower(meeting_invitations.invited_email)
    )
  );

create policy "Hosts create invitations"
  on public.meeting_invitations for insert to authenticated
  with check (invited_by = auth.uid());

create policy "Invitees update invitation status"
  on public.meeting_invitations for update to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and lower(p.email) = lower(meeting_invitations.invited_email)
    )
  );

-- Meeting Recordings & Summaries: visible to host or participants
create policy "Recordings visible to host or participants"
  on public.meeting_recordings for select to authenticated
  using (
    recorded_by_id = auth.uid()
    or exists (
      select 1 from public.meetings m
      where m.meeting_code = meeting_recordings.meeting_code and m.host_id = auth.uid()
    )
    or exists (
      select 1 from public.meeting_participants mp
      where mp.meeting_code = meeting_recordings.meeting_code and mp.user_id = auth.uid()
    )
  );

create policy "Summaries visible to host or participants"
  on public.meeting_summaries for select to authenticated
  using (
    exists (
      select 1 from public.meetings m
      where m.meeting_code = meeting_summaries.meeting_code and m.host_id = auth.uid()
    )
    or exists (
      select 1 from public.meeting_participants mp
      where mp.meeting_code = meeting_summaries.meeting_code and mp.user_id = auth.uid()
    )
  );

-- Enable Supabase Realtime publications for messages & participants
alter publication supabase_realtime add table public.meeting_messages;
alter publication supabase_realtime add table public.meeting_participants;

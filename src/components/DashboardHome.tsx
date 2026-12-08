import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  CalendarPlus,
  Check,
  Clock,
  Copy,
  Download,
  Hash,
  Info,
  Loader2,
  Lock,
  Mail,
  MonitorUp,
  PlusSquare,
  Video,
} from 'lucide-react';
import type {
  MeetingInvitation,
  MeetingRecord,
  SystemConfigStatus,
  UserProfile,
  WorkspaceTab,
} from '../types';

interface DashboardHomeProps {
  user: UserProfile;
  meetings: MeetingRecord[];
  invitations: MeetingInvitation[];
  loadingMeetings: boolean;
  configStatus: SystemConfigStatus | null;
  onOpenCreateMeeting: (withScreenShare?: boolean) => void;
  onStartPersonalMeeting: () => Promise<void>;
  onJoinMeeting: (code: string, passcode?: string) => Promise<void>;
  onRespondInvitation: (invitation: MeetingInvitation, status: 'accepted' | 'declined') => Promise<void>;
  onNavigateTab: (tab: WorkspaceTab) => void;
  onNotify: (title: string, description?: string, variant?: 'success' | 'error' | 'info') => void;
}

function formatMeetingCodeInput(raw: string): string {
  const urlMatch = raw.match(/[?&]join=([a-zA-Z0-9-]+)/);
  const extracted = urlMatch ? urlMatch[1] : raw;
  const digits = extracted.replace(/[^a-zA-Z0-9]/g, '').slice(0, 9);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
  return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
}

export function DashboardHome({
  user,
  meetings,
  invitations,
  loadingMeetings,
  configStatus,
  onOpenCreateMeeting,
  onStartPersonalMeeting,
  onJoinMeeting,
  onRespondInvitation,
  onNavigateTab,
  onNotify,
}: DashboardHomeProps) {
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joinPasscode, setJoinPasscode] = useState('');
  const [joining, setJoining] = useState(false);
  const [startingPmi, setStartingPmi] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const upcomingMeetings = meetings.filter((m) => m.status !== 'ended').slice(0, 6);
  const recentMeetings = meetings.filter((m) => m.status === 'ended').slice(0, 4);
  const pendingInvites = invitations.filter((inv) => inv.status === 'pending');

  const copyInvite = (meeting: MeetingRecord) => {
    const inviteText = `Join MeetPro Meeting: ${meeting.title}\nMeeting ID: ${meeting.meetingCode}${
      meeting.passcodePlainForHost ? `\nPasscode: ${meeting.passcodePlainForHost}` : ''
    }\nLink: ${window.location.origin}/?join=${meeting.meetingCode}`;
    void navigator.clipboard.writeText(inviteText);
    setCopiedCode(meeting.meetingCode);
    onNotify('Invitation copied', `Meeting ID ${meeting.meetingCode} copied to clipboard.`, 'success');
    setTimeout(() => setCopiedCode(null), 1800);
  };

  const downloadIcs = (meeting: MeetingRecord) => {
    const start = new Date(meeting.scheduledAt);
    const end = new Date(start.getTime() + meeting.durationMinutes * 60 * 1000);
    const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//MeetPro//Video Conferencing//EN',
      'BEGIN:VEVENT',
      `UID:${meeting.id}@meetpro`,
      `DTSTAMP:${fmt(new Date())}`,
      `DTSTART:${fmt(start)}`,
      `DTEND:${fmt(end)}`,
      `SUMMARY:${meeting.title}`,
      `DESCRIPTION:Meeting ID: ${meeting.meetingCode}`,
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const blob = new Blob([ics], { type: 'text/calendar' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `meetpro-${meeting.meetingCode}.ics`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Calendar invite downloaded', `${meeting.title} (.ics)`, 'info');
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setJoinError(null);
    const trimmed = joinCode.trim();
    if (trimmed.length < 5) {
      setJoinError('Enter a valid 9-digit meeting ID (e.g. 842-910-431).');
      return;
    }
    setJoining(true);
    try {
      await onJoinMeeting(trimmed, joinPasscode.trim() || undefined);
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : 'Unable to find meeting.');
    } finally {
      setJoining(false);
    }
  };

  const now = new Date();
  const dateLabel = now.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  return (
    <div className="p-6 lg:p-10 max-w-6xl mx-auto space-y-8">
      {/* Greeting Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
            {dateLabel}
          </p>
          <h1 className="text-2xl lg:text-3xl font-display font-bold tracking-tight text-slate-900 dark:text-white [text-wrap:balance]">
            Welcome back, {user.fullName}
          </h1>
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2 font-mono tabular-nums">
          <span>{upcomingMeetings.length} upcoming</span>
          <span aria-hidden="true">·</span>
          <span>{meetings.filter((m) => m.status === 'live').length} live now</span>
        </div>
      </div>

      {/* Main Two-Column Grid */}
      <div className="grid lg:grid-cols-12 gap-8 items-start">
        {/* Left: Quick Actions + Animated Join Panel */}
        <div className="lg:col-span-5 space-y-6">
          <div className="grid grid-cols-2 gap-4">
            <motion.button
              type="button"
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.98 }}
              transition={{ duration: 0.14 }}
              onClick={() => onOpenCreateMeeting(false)}
              className="group p-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-left transition-colors shadow-xs"
            >
              <span className="w-10 h-10 rounded-lg bg-white/15 flex items-center justify-center mb-4">
                <Video className="w-5 h-5" />
              </span>
              <p className="text-sm font-semibold">New Meeting</p>
              <p className="text-xs text-blue-100 mt-0.5">Start an instant HD call</p>
            </motion.button>

            <motion.button
              type="button"
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.98 }}
              transition={{ duration: 0.14 }}
              onClick={() => {
                setJoinOpen((v) => !v);
                setJoinError(null);
              }}
              className={`group p-5 rounded-xl bg-white dark:bg-slate-900 border text-left transition-colors ${
                joinOpen
                  ? 'border-blue-600 ring-2 ring-blue-500/20'
                  : 'border-slate-200 dark:border-slate-800 hover:border-blue-500 dark:hover:border-blue-500'
              }`}
            >
              <span className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 flex items-center justify-center mb-4">
                <PlusSquare className="w-5 h-5" />
              </span>
              <p className="text-sm font-semibold text-slate-900 dark:text-white">Join</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Via ID and passcode</p>
            </motion.button>

            <motion.button
              type="button"
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.98 }}
              transition={{ duration: 0.14 }}
              onClick={() => onNavigateTab('schedule')}
              className="group p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-500 dark:hover:border-blue-500 text-left transition-colors"
            >
              <span className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 flex items-center justify-center mb-4">
                <CalendarPlus className="w-5 h-5" />
              </span>
              <p className="text-sm font-semibold text-slate-900 dark:text-white">Schedule</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Plan &amp; send invites</p>
            </motion.button>

            <motion.button
              type="button"
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.98 }}
              transition={{ duration: 0.14 }}
              onClick={() => onOpenCreateMeeting(true)}
              className="group p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-500 dark:hover:border-blue-500 text-left transition-colors"
            >
              <span className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 flex items-center justify-center mb-4">
                <MonitorUp className="w-5 h-5" />
              </span>
              <p className="text-sm font-semibold text-slate-900 dark:text-white">Share Screen</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Present immediately</p>
            </motion.button>
          </div>

          <AnimatePresence initial={false}>
            {joinOpen && (
              <motion.form
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                onSubmit={handleJoinSubmit}
                className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3"
              >
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Join a Meeting
                </h2>
                {joinError && (
                  <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 p-2.5 rounded-lg">
                    {joinError}
                  </p>
                )}
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                    Meeting ID
                  </label>
                  <input
                    type="text"
                    required
                    value={joinCode}
                    onChange={(e) => setJoinCode(formatMeetingCodeInput(e.target.value))}
                    placeholder="842-910-431"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                    Passcode (if required)
                  </label>
                  <input
                    type="password"
                    value={joinPasscode}
                    onChange={(e) => setJoinPasscode(e.target.value)}
                    placeholder="Optional meeting passcode"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setJoinOpen(false)}
                    className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={joining}
                    className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-lg active:scale-[0.98]"
                  >
                    {joining ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Checking...</span>
                      </>
                    ) : (
                      <>
                        <span>Join Room</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </>
                    )}
                  </button>
                </div>
              </motion.form>
            )}
          </AnimatePresence>

          {/* Personal Meeting ID (PMI) Card */}
          {user.personalMeetingCode && (
            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="w-8 h-8 rounded-lg bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                    <Hash className="w-4 h-4" />
                  </span>
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">
                      Personal Meeting ID
                    </p>
                    <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {user.personalMeetingCode}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const code = user.personalMeetingCode!;
                      const text = `Join ${user.fullName}'s Personal Meeting Room\nID: ${code}\nLink: ${window.location.origin}/?join=${code}`;
                      void navigator.clipboard.writeText(text);
                      setCopiedCode(code);
                      onNotify('Personal link copied', `PMI ${code} copied to clipboard.`, 'success');
                      setTimeout(() => setCopiedCode(null), 1800);
                    }}
                    title="Copy personal room invite"
                    className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    {copiedCode === user.personalMeetingCode ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={startingPmi}
                    onClick={async () => {
                      setStartingPmi(true);
                      try {
                        await onStartPersonalMeeting();
                      } finally {
                        setStartingPmi(false);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap active:scale-[0.98]"
                  >
                    {startingPmi ? 'Starting...' : 'Start Room'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {configStatus && (!configStatus.supabaseConfigured || !configStatus.livekitConfigured) && (
            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <Info className="w-4 h-4 text-blue-600 shrink-0" />
                <span>Server Integration Status</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                WebRTC video, screen sharing, polls, live captions, whiteboard, chat, and local
                recordings are active.
                {!configStatus.livekitConfigured &&
                  ' Add LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET for LiveKit SFU scaling.'}
                {!configStatus.supabaseConfigured &&
                  ' Add SUPABASE_URL, SUPABASE_SECRET_KEY, VITE_SUPABASE_URL, and VITE_SUPABASE_PUBLISHABLE_KEY for Supabase Postgres & Google OAuth.'}
              </p>
            </div>
          )}
        </div>

        {/* Right: Invitations + Upcoming & Live Meetings */}
        <div className="lg:col-span-7 space-y-6">
          {pendingInvites.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-900/60 rounded-xl overflow-hidden">
              <div className="px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
                <Mail className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Pending Meeting Invitations ({pendingInvites.length})
                </h2>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {pendingInvites.map((inv) => (
                  <div
                    key={inv.id}
                    className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {inv.meetingTitle}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                        Invited by {inv.invitedByName} · ID {inv.meetingCode}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void onRespondInvitation(inv, 'declined')}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        Decline
                      </button>
                      <button
                        type="button"
                        onClick={() => void onRespondInvitation(inv, 'accepted')}
                        className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                      >
                        Accept &amp; Join
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Upcoming &amp; Live Meetings
              </h2>
              <button
                type="button"
                onClick={() => onNavigateTab('schedule')}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                Schedule new
              </button>
            </div>

            {loadingMeetings ? (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {[0, 1, 2].map((idx) => (
                  <div key={idx} className="px-6 py-4 flex items-center justify-between gap-4">
                    <div className="space-y-2 flex-1">
                      <div className="h-4 w-48 rounded bg-slate-200 dark:bg-slate-800 animate-skeleton" />
                      <div className="h-3 w-64 rounded bg-slate-100 dark:bg-slate-800/70 animate-skeleton" />
                    </div>
                    <div className="h-8 w-20 rounded-lg bg-slate-200 dark:bg-slate-800 animate-skeleton" />
                  </div>
                ))}
              </div>
            ) : upcomingMeetings.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  No upcoming meetings scheduled
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Start an instant room or schedule a future meeting with an invite link.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigateTab('schedule')}
                  className="px-4 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg active:scale-[0.98]"
                >
                  Schedule Meeting
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {upcomingMeetings.map((meeting) => {
                  const start = new Date(meeting.scheduledAt);
                  const timeStr = start.toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                  const dateStr = start.toLocaleDateString([], {
                    month: 'short',
                    day: 'numeric',
                  });

                  return (
                    <div
                      key={meeting.id}
                      className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {meeting.title}
                          </h3>
                          {meeting.hasPasscode && (
                            <Lock
                              className="w-3.5 h-3.5 text-slate-400 shrink-0"
                              aria-label="Passcode protected"
                            />
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-mono tabular-nums">
                            {dateStr} · {timeStr}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{meeting.durationMinutes}m</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">ID {meeting.meetingCode}</span>
                          {meeting.scaleMode === 'large' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-blue-600 dark:text-blue-400 font-medium">
                                Large Stage
                              </span>
                            </>
                          )}
                          {meeting.status === 'live' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                                Live Now
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => copyInvite(meeting)}
                          title="Copy meeting invite"
                          className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        >
                          {copiedCode === meeting.meetingCode ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadIcs(meeting)}
                          title="Download .ics calendar invite"
                          className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void onJoinMeeting(meeting.meetingCode, meeting.passcodePlainForHost)
                          }
                          className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap active:scale-[0.98] transition-all"
                        >
                          {meeting.hostId === user.id ? 'Start' : 'Join'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {recentMeetings.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-slate-400" />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Recent Meetings
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('history')}
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  View all history
                </button>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {recentMeetings.map((m) => (
                  <div
                    key={m.id}
                    className="px-6 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {m.title}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        ID {m.meetingCode} · {new Date(m.endedAt || m.scheduledAt).toLocaleDateString()} ·{' '}
                        {m.peakParticipants} peak
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigateTab('history')}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                    >
                      Summary
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

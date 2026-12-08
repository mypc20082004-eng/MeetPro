import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Calendar,
  Check,
  Copy,
  Download,
  Loader2,
  Lock,
  Mail,
  Plus,
  Trash2,
  Video,
} from 'lucide-react';
import { api } from '../lib/api';
import type { MeetingRecord, MeetingScaleMode, UserProfile } from '../types';

interface ScheduleViewProps {
  user: UserProfile;
  meetings: MeetingRecord[];
  onMeetingsChanged: () => void;
  onStartMeeting: (code: string, passcode?: string) => Promise<void>;
  onNotify: (title: string, description?: string, variant?: 'success' | 'error' | 'info') => void;
}

export function ScheduleView({
  user,
  meetings,
  onMeetingsChanged,
  onStartMeeting,
  onNotify,
}: ScheduleViewProps) {
  const defaultLocalIso = new Date(Date.now() + 30 * 60 * 1000).toISOString().slice(0, 16);
  const [title, setTitle] = useState('');
  const [scheduledAt, setScheduledAt] = useState(defaultLocalIso);
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [timezone, setTimezone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  const [recurrence, setRecurrence] = useState<'none' | 'daily' | 'weekly'>('none');
  const [scaleMode, setScaleMode] = useState<MeetingScaleMode>('standard');
  const [inviteEmailsRaw, setInviteEmailsRaw] = useState('');
  const [usePasscode, setUsePasscode] = useState(true);
  const [passcode, setPasscode] = useState(() => String(Math.floor(100000 + Math.random() * 900000)));
  const [waitingRoomEnabled, setWaitingRoomEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const upcoming = meetings.filter((m) => m.status !== 'ended');

  const handleSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (usePasscode && passcode.trim().length < 4) {
      setError('Meeting passcode must be at least 4 characters.');
      return;
    }
    setSaving(true);
    try {
      const topic = title.trim() || `${user.fullName}'s Scheduled Meeting`;
      const res = await api.createMeeting({
        title: topic,
        scheduledAt: new Date(scheduledAt).toISOString(),
        durationMinutes,
        timezone,
        recurrence,
        scaleMode,
        audioFirstMode: scaleMode === 'large',
        passcode: usePasscode ? passcode.trim() : undefined,
        waitingRoomEnabled,
        status: 'scheduled',
      });

      const emails = inviteEmailsRaw
        .split(/[,;\n\s]+/)
        .map((s) => s.trim())
        .filter((s) => s.includes('@'));

      if (emails.length > 0) {
        await api.sendInvitations(res.meeting.meetingCode, emails);
      }

      setTitle('');
      setInviteEmailsRaw('');
      setPasscode(String(Math.floor(100000 + Math.random() * 900000)));
      onMeetingsChanged();
      onNotify(
        'Meeting scheduled',
        emails.length > 0
          ? `ID ${res.meeting.meetingCode} created with ${emails.length} invitation(s).`
          : `ID ${res.meeting.meetingCode} is ready to share.`,
        'success'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to schedule meeting');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (code: string, meetingTitle: string) => {
    try {
      await api.deleteMeeting(code);
      onMeetingsChanged();
      onNotify('Meeting removed', meetingTitle, 'info');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete meeting');
    }
  };

  const copyInvitation = (m: MeetingRecord) => {
    const text = `${user.fullName} is inviting you to a scheduled MeetPro meeting.\n\nTopic: ${m.title}\nTime: ${new Date(
      m.scheduledAt
    ).toLocaleString()} (${m.timezone})\nMeeting ID: ${m.meetingCode}${
      m.passcodePlainForHost ? `\nPasscode: ${m.passcodePlainForHost}` : ''
    }\nJoin URL: ${window.location.origin}/?join=${m.meetingCode}`;
    void navigator.clipboard.writeText(text);
    setCopiedId(m.id);
    onNotify('Invitation copied', `Meeting ID ${m.meetingCode}`, 'success');
    setTimeout(() => setCopiedId(null), 1800);
  };

  const downloadIcs = (m: MeetingRecord) => {
    const start = new Date(m.scheduledAt);
    const end = new Date(start.getTime() + m.durationMinutes * 60 * 1000);
    const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//MeetPro//Calendar//EN',
      'BEGIN:VEVENT',
      `UID:${m.id}@meetpro`,
      `DTSTAMP:${fmt(new Date())}`,
      `DTSTART:${fmt(start)}`,
      `DTEND:${fmt(end)}`,
      `SUMMARY:${m.title}`,
      `DESCRIPTION:Meeting ID: ${m.meetingCode}`,
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const blob = new Blob([ics], { type: 'text/calendar' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `meetpro-${m.meetingCode}.ics`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Calendar invite downloaded', `${m.title}.ics`, 'info');
  };

  return (
    <div className="p-6 lg:p-10 max-w-6xl mx-auto grid lg:grid-cols-12 gap-8 items-start">
      {/* Schedule Form */}
      <form
        onSubmit={handleSchedule}
        className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
      >
        <div className="flex items-center gap-2.5 pb-3 border-b border-slate-200 dark:border-slate-800">
          <Calendar className="w-4 h-4 text-blue-600" />
          <h2 className="text-base font-display font-bold text-slate-900 dark:text-white">
            Schedule a Meeting
          </h2>
        </div>

        {error && (
          <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 p-2.5 rounded-lg">
            {error}
          </p>
        )}

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
            Topic
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Weekly Engineering Standup"
            className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Date &amp; Time
            </label>
            <input
              type="datetime-local"
              required
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Duration
            </label>
            <select
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value={15}>15 minutes</option>
              <option value={30}>30 minutes</option>
              <option value={45}>45 minutes</option>
              <option value={60}>60 minutes</option>
              <option value={90}>90 minutes</option>
              <option value={120}>2 hours</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Timezone
            </label>
            <input
              type="text"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Recurrence
            </label>
            <select
              value={recurrence}
              onChange={(e) => setRecurrence(e.target.value as 'none' | 'daily' | 'weekly')}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="none">Does not repeat</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
            Capacity &amp; Stage Mode
          </label>
          <select
            value={scaleMode}
            onChange={(e) => setScaleMode(e.target.value as MeetingScaleMode)}
            className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="standard">Standard Interactive Meeting (Up to 25 active cameras)</option>
            <option value="large">Large Stage Webinar (1,000+ audio-first &amp; stage roles)</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
            Invite Teammates (comma-separated emails)
          </label>
          <div className="relative">
            <Mail className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={inviteEmailsRaw}
              onChange={(e) => setInviteEmailsRaw(e.target.value)}
              placeholder="alex@company.com, sam@gmail.com"
              className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <label className="flex items-center justify-between cursor-pointer">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Require Meeting Passcode
            </span>
            <input
              type="checkbox"
              checked={usePasscode}
              onChange={(e) => setUsePasscode(e.target.checked)}
              className="w-4 h-4 accent-blue-600"
            />
          </label>

          {usePasscode && (
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Passcode"
                className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              />
              <button
                type="button"
                onClick={() => setPasscode(String(Math.floor(100000 + Math.random() * 900000)))}
                className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Regenerate
              </button>
            </div>
          )}

          <label className="flex items-center justify-between cursor-pointer">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Enable Waiting Room
            </span>
            <input
              type="checkbox"
              checked={waitingRoomEnabled}
              onChange={(e) => setWaitingRoomEnabled(e.target.checked)}
              className="w-4 h-4 accent-blue-600"
            />
          </label>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold transition-all active:scale-[0.99]"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
          <span>{saving ? 'Scheduling...' : 'Save Scheduled Meeting'}</span>
        </button>
      </form>

      {/* Scheduled List */}
      <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Scheduled Meetings ({upcoming.length})
          </h2>
        </div>

        {upcoming.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No scheduled meetings yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Use the form on the left to schedule a meeting and send invitations.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            <AnimatePresence initial={false}>
              {upcoming.map((m) => (
                <motion.div
                  key={m.id}
                  layout
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.16 }}
                  className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {m.title}
                      </h3>
                      {m.hasPasscode && <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono tabular-nums">
                        {new Date(m.scheduledAt).toLocaleString([], {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{m.durationMinutes} min</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">ID: {m.meetingCode}</span>
                      {m.scaleMode === 'large' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-blue-600 dark:text-blue-400 font-medium">
                            Large Stage
                          </span>
                        </>
                      )}
                      {m.passcodePlainForHost && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            Passcode: {m.passcodePlainForHost}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => copyInvitation(m)}
                      title="Copy invitation"
                      className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      {copiedId === m.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadIcs(m)}
                      title="Download .ics"
                      className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    {(m.hostId === user.id || user.role === 'admin') && (
                      <button
                        type="button"
                        onClick={() => void handleDelete(m.meetingCode, m.title)}
                        title="Delete meeting"
                        className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void onStartMeeting(m.meetingCode, m.passcodePlainForHost)}
                      className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap active:scale-[0.98]"
                    >
                      <Video className="w-3.5 h-3.5" />
                      <span>Start</span>
                    </button>
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}
      </div>
    </div>
  );
}

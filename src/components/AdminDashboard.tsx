import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Download,
  Power,
  RefreshCw,
  Shield,
  UserCheck,
} from 'lucide-react';
import { api, type AdminUsageStats } from '../lib/api';
import type {
  MeetingRecord,
  MeetingScaleMode,
  RecordingRecord,
  UserProfile,
  UserRole,
} from '../types';

interface AdminDashboardProps {
  onNotify: (title: string, description?: string, variant?: 'success' | 'error' | 'info') => void;
}

export function AdminDashboard({ onNotify }: AdminDashboardProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [meetings, setMeetings] = useState<MeetingRecord[]>([]);
  const [recordings, setRecordings] = useState<RecordingRecord[]>([]);
  const [stats, setStats] = useState<AdminUsageStats | null>(null);
  const [activeRooms, setActiveRooms] = useState<
    Array<{
      code: string;
      participantCount: number;
      waitingCount: number;
      isRecording: boolean;
      scaleMode: MeetingScaleMode;
    }>
  >([]);
  const [config, setConfig] = useState<{
    supabaseConfigured: boolean;
    livekitConfigured: boolean;
    livekitEgressConfigured?: boolean;
    geminiConfigured: boolean;
  }>({
    supabaseConfigured: false,
    livekitConfigured: false,
    livekitEgressConfigured: false,
    geminiConfigured: false,
  });

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getAdminOverview();
      setUsers(data.users);
      setMeetings(data.meetings);
      setRecordings(data.recordings);
      setStats(data.stats);
      setActiveRooms(data.activeRooms);
      setConfig(data.config);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin overview');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const handleRoleChange = async (userId: string, role: UserRole) => {
    try {
      const res = await api.updateUserRole(userId, role);
      setUsers((prev) => prev.map((u) => (u.id === userId ? res.user : u)));
      onNotify('Role updated', `${res.user.fullName} is now ${role}.`, 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update role');
    }
  };

  const handleToggleSuspend = async (u: UserProfile) => {
    try {
      const next = !u.isSuspended;
      const res = await api.suspendUser(u.id, next);
      setUsers((prev) => prev.map((item) => (item.id === u.id ? res.user : item)));
      onNotify(
        next ? 'User suspended' : 'User reactivated',
        `${u.fullName} (${u.email})`,
        'info'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user status');
    }
  };

  const handleForceEnd = async (code: string) => {
    try {
      await api.adminEndMeeting(code);
      onNotify('Meeting ended', `Room ${code} was closed for all participants.`, 'info');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to end meeting');
    }
  };

  const handleDownloadCsv = async () => {
    try {
      await api.downloadAdminReportCsv();
      onNotify('Report exported', 'CSV downloaded successfully.', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export CSV report');
    }
  };

  return (
    <div className="p-6 lg:p-10 max-w-6xl mx-auto space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-display font-bold text-slate-900 dark:text-white">
            Enterprise Admin Console
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Monitor live rooms, usage metrics, user moderation, and export reports.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleDownloadCsv()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-xs font-semibold text-white active:scale-[0.98] transition-all"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV Report</span>
          </button>
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-[0.98] transition-all"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Key Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Workspace Users', val: users.length },
          { label: 'Active Live Rooms', val: activeRooms.length },
          { label: 'Total Meetings', val: meetings.length },
          { label: 'Peak Attendance', val: stats?.peakAttendance ?? 0 },
          { label: 'Avg Participants / Call', val: stats?.avgParticipants ?? 0 },
          { label: 'Scheduled Minutes', val: stats?.totalScheduledMinutes ?? 0 },
          { label: 'Saved Recordings', val: recordings.length },
          { label: 'Chat Messages', val: stats?.totalMessages ?? 0 },
        ].map((metric) => (
          <div
            key={metric.label}
            className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
          >
            <p className="text-xs text-slate-500 dark:text-slate-400">{metric.label}</p>
            {loading ? (
              <div className="h-7 w-16 mt-2 rounded bg-slate-200 dark:bg-slate-800 animate-skeleton" />
            ) : (
              <p className="text-2xl font-display font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
                {metric.val}
              </p>
            )}
          </div>
        ))}
      </div>

      {/* Server Configuration Readiness */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-blue-600" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Production Server Configuration Checklist
          </h2>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                Supabase Auth &amp; Postgres
              </span>
              <span
                className={`inline-flex items-center gap-1 text-xs font-medium ${
                  config.supabaseConfigured
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {config.supabaseConfigured ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" /> Connected
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5" /> Local Mode
                  </>
                )}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Apply <code className="font-mono">001_initial_schema.sql</code> and{' '}
              <code className="font-mono">002_complete_platform_schema.sql</code> for all 13 tables
              and storage buckets.
            </p>
          </div>

          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                LiveKit WebRTC SFU
              </span>
              <span
                className={`inline-flex items-center gap-1 text-xs font-medium ${
                  config.livekitConfigured
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {config.livekitConfigured ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" /> Connected
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5" /> WebRTC Mesh
                  </>
                )}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Set <code className="font-mono">LIVEKIT_URL</code>,{' '}
              <code className="font-mono">LIVEKIT_API_KEY</code>, and{' '}
              <code className="font-mono">LIVEKIT_API_SECRET</code> for simulcast SFU routing and
              1,000+ stage concurrency.
            </p>
          </div>

          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                LiveKit Cloud Egress
              </span>
              <span
                className={`inline-flex items-center gap-1 text-xs font-medium ${
                  config.livekitEgressConfigured
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {config.livekitEgressConfigured ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" /> Connected
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5" /> Browser Rec
                  </>
                )}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Optional <code className="font-mono">LIVEKIT_EGRESS_S3_*</code> credentials enable
              server-side MP4 RoomComposite Egress.
            </p>
          </div>

          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                Gemini AI Summaries
              </span>
              <span
                className={`inline-flex items-center gap-1 text-xs font-medium ${
                  config.geminiConfigured
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {config.geminiConfigured ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" /> Connected
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5" /> Key Missing
                  </>
                )}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Uses server-side <code className="font-mono">GEMINI_API_KEY</code> to generate
              structured decisions and action items from session transcripts.
            </p>
          </div>
        </div>
      </div>

      {/* Active Rooms Monitor */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Live Rooms Monitor
          </h2>
        </div>

        {activeRooms.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No rooms are currently active.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {activeRooms.map((room) => (
              <div
                key={room.code}
                className="px-6 py-4 flex items-center justify-between gap-4"
              >
                <div className="space-y-0.5">
                  <p className="text-sm font-mono font-semibold text-slate-900 dark:text-white">
                    Room {room.code}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    {room.participantCount} participants · {room.waitingCount} waiting ·{' '}
                    {room.scaleMode} mode
                    {room.isRecording ? ' · Recording active' : ''}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void handleForceEnd(room.code)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold active:scale-[0.98]"
                >
                  <Power className="w-3.5 h-3.5" />
                  <span>Force End</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* User Directory & Moderation */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            User Directory &amp; Moderation ({users.length})
          </h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-5">User</th>
                <th className="py-3 px-4">Email</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-5 text-right">Moderation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {users.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                  <td className="py-3 px-5">
                    <div className="flex items-center gap-2.5">
                      <img
                        src={u.avatarUrl}
                        alt={u.fullName}
                        referrerPolicy="no-referrer"
                        className="w-7 h-7 rounded-full object-cover"
                      />
                      <span className="font-medium text-slate-900 dark:text-white">
                        {u.fullName}
                      </span>
                    </div>
                  </td>
                  <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-300">
                    {u.email}
                  </td>
                  <td className="py-3 px-4 text-xs">
                    {u.isSuspended ? (
                      <span className="text-red-600 dark:text-red-400 font-semibold">Suspended</span>
                    ) : (
                      <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                        Active
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-4">
                    <select
                      value={u.role}
                      onChange={(e) => void handleRoleChange(u.id, e.target.value as UserRole)}
                      className="px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                    >
                      <option value="member">Member</option>
                      <option value="admin">Admin</option>
                    </select>
                  </td>
                  <td className="py-3 px-5 text-right">
                    <button
                      type="button"
                      onClick={() => void handleToggleSuspend(u)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                        u.isSuspended
                          ? 'border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                          : 'border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40'
                      }`}
                    >
                      {u.isSuspended ? (
                        <>
                          <UserCheck className="w-3.5 h-3.5" /> Reactivate
                        </>
                      ) : (
                        <>
                          <Ban className="w-3.5 h-3.5" /> Suspend
                        </>
                      )}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

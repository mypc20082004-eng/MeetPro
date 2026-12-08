import type {
  AppNotification,
  MeetingFileAttachment,
  MeetingInvitation,
  MeetingRecord,
  MeetingScaleMode,
  MeetingSummaryRecord,
  RecordingRecord,
  SystemConfigStatus,
  UserProfile,
  UserRole,
  WhiteboardElement,
} from '../types';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

let inMemoryAuthToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };

  if (inMemoryAuthToken) {
    headers.Authorization = `Bearer ${inMemoryAuthToken}`;
  }

  let res: Response;
  try {
    res = await fetch(url, {
      ...options,
      headers,
    });
  } catch (err) {
    throw new ApiError(
      err instanceof Error && err.message
        ? `Network error contacting server (${err.message}).`
        : 'Network error contacting server.',
      0,
      'network_error'
    );
  }

  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
  };
  if (!res.ok) {
    throw new ApiError(
      data.error || `Request failed (${res.status})`,
      res.status,
      data.code
    );
  }
  return data as T;
}

export interface AdminUsageStats {
  totalMeetings: number;
  liveMeetings: number;
  scheduledMeetings: number;
  endedMeetings: number;
  totalScheduledMinutes: number;
  peakAttendance: number;
  avgParticipants: number;
  totalMessages: number;
  totalRecordings: number;
  totalInvitations: number;
}

export const api = {
  getConfigStatus: () => request<SystemConfigStatus>('/api/config/status'),

  signup: (body: { email: string; password: string; fullName: string; jobTitle?: string }) =>
    request<{ user: UserProfile; token: string }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  login: (body: { email: string; password: string }) =>
    request<{ user: UserProfile; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  exchangeSupabaseToken: (accessToken: string) =>
    request<{ user: UserProfile; token: string }>('/api/auth/supabase-exchange', {
      method: 'POST',
      body: JSON.stringify({ accessToken }),
    }),

  forgotPassword: (email: string) =>
    request<{ ok: boolean; resetToken?: string }>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  resetPassword: (token: string, newPassword: string) =>
    request<{ ok: boolean }>('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token, newPassword }),
    }),

  verifyEmail: () =>
    request<{ user: UserProfile }>('/api/auth/verify-email', {
      method: 'POST',
    }),

  getMe: () => request<{ user: UserProfile }>('/api/auth/me'),

  updateProfile: (body: { fullName?: string; avatarUrl?: string; jobTitle?: string }) =>
    request<{ user: UserProfile }>('/api/auth/profile', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  listMeetings: () => request<{ meetings: MeetingRecord[] }>('/api/meetings'),

  createMeeting: (body: {
    title: string;
    passcode?: string;
    waitingRoomEnabled?: boolean;
    scaleMode?: MeetingScaleMode;
    audioFirstMode?: boolean;
    allowParticipantVideo?: boolean;
    allowParticipantWhiteboard?: boolean;
    scheduledAt?: string;
    durationMinutes?: number;
    timezone?: string;
    recurrence?: 'none' | 'daily' | 'weekly';
    status?: 'scheduled' | 'live';
  }) =>
    request<{ meeting: MeetingRecord }>('/api/meetings', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  startPersonalMeeting: () =>
    request<{ meeting: MeetingRecord }>('/api/meetings/personal', {
      method: 'POST',
    }),

  getMeeting: (code: string) =>
    request<{ meeting: MeetingRecord }>(`/api/meetings/${encodeURIComponent(code)}`),

  verifyMeeting: (code: string, passcode?: string) =>
    request<{ verified: boolean; meeting: MeetingRecord }>(
      `/api/meetings/${encodeURIComponent(code)}/verify`,
      {
        method: 'POST',
        body: JSON.stringify({ passcode }),
      }
    ),

  updateMeeting: (code: string, body: Partial<MeetingRecord>) =>
    request<{ meeting: MeetingRecord }>(`/api/meetings/${encodeURIComponent(code)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  deleteMeeting: (code: string) =>
    request<{ ok: boolean }>(`/api/meetings/${encodeURIComponent(code)}`, {
      method: 'DELETE',
    }),

  sendInvitations: (code: string, emails: string[]) =>
    request<{ invitations: MeetingInvitation[] }>(
      `/api/meetings/${encodeURIComponent(code)}/invitations`,
      {
        method: 'POST',
        body: JSON.stringify({ emails }),
      }
    ),

  listMeetingInvitations: (code: string) =>
    request<{ invitations: MeetingInvitation[] }>(
      `/api/meetings/${encodeURIComponent(code)}/invitations`
    ),

  listMyInvitations: () => request<{ invitations: MeetingInvitation[] }>('/api/invitations'),

  respondToInvitation: (id: string, status: 'accepted' | 'declined') =>
    request<{ invitation: MeetingInvitation }>(`/api/invitations/${encodeURIComponent(id)}/respond`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    }),

  uploadMeetingFile: (
    code: string,
    body: { name: string; mimeType: string; base64Data: string }
  ) =>
    request<{ attachment: MeetingFileAttachment }>(
      `/api/meetings/${encodeURIComponent(code)}/files`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),

  downloadMeetingFile: async (downloadUrl: string, fileName: string): Promise<void> => {
    const headers: Record<string, string> = {};
    if (inMemoryAuthToken) {
      headers.Authorization = `Bearer ${inMemoryAuthToken}`;
    }
    const res = await fetch(downloadUrl, { headers });
    if (!res.ok) throw new Error('Unable to download file.');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  },

  listNotifications: () => request<{ notifications: AppNotification[] }>('/api/notifications'),

  markNotificationRead: (id: string) =>
    request<{ notification: AppNotification | null }>(
      `/api/notifications/${encodeURIComponent(id)}/read`,
      { method: 'POST' }
    ),

  markAllNotificationsRead: () =>
    request<{ ok: boolean }>('/api/notifications/read-all', { method: 'POST' }),

  getWhiteboard: (code: string) =>
    request<{ elements: WhiteboardElement[] }>(
      `/api/meetings/${encodeURIComponent(code)}/whiteboard`
    ),

  saveWhiteboard: (code: string, elements: WhiteboardElement[]) =>
    request<{ elements: WhiteboardElement[] }>(
      `/api/meetings/${encodeURIComponent(code)}/whiteboard`,
      {
        method: 'PUT',
        body: JSON.stringify({ elements }),
      }
    ),

  listRecordings: () => request<{ recordings: RecordingRecord[] }>('/api/recordings'),

  saveRecordingMetadata: (
    code: string,
    body: {
      durationSeconds: number;
      sizeBytes: number;
      format: string;
      base64Data?: string;
      egressId?: string;
      storageUrl?: string;
    }
  ) =>
    request<{ recording: RecordingRecord }>(`/api/meetings/${encodeURIComponent(code)}/recording`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  downloadRecording: async (downloadUrl: string, fileName: string): Promise<void> => {
    const headers: Record<string, string> = {};
    if (inMemoryAuthToken && downloadUrl.startsWith('/api/')) {
      headers.Authorization = `Bearer ${inMemoryAuthToken}`;
    }
    const res = await fetch(downloadUrl, { headers });
    if (!res.ok) throw new Error('Unable to download recording.');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  },

  startEgressRecording: (code: string) =>
    request<{ egressId: string; filepath: string }>(
      `/api/meetings/${encodeURIComponent(code)}/egress/start`,
      { method: 'POST' }
    ),

  stopEgressRecording: (code: string, body: { egressId: string; durationSeconds: number; filepath?: string }) =>
    request<{ ok: boolean; recording: RecordingRecord }>(
      `/api/meetings/${encodeURIComponent(code)}/egress/stop`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),

  listSummaries: () => request<{ summaries: MeetingSummaryRecord[] }>('/api/summaries'),

  getMeetingSummary: (code: string) =>
    request<{ summary: MeetingSummaryRecord | null }>(
      `/api/meetings/${encodeURIComponent(code)}/summary`
    ),

  generateMeetingSummary: (code: string, notes?: string) =>
    request<{ summary: MeetingSummaryRecord }>(
      `/api/meetings/${encodeURIComponent(code)}/summary`,
      {
        method: 'POST',
        body: JSON.stringify({ notes }),
      }
    ),

  getLiveKitToken: (meetingCode: string, passcode?: string) =>
    request<{
      livekitConfigured: boolean;
      mode: 'livekit-sfu' | 'webrtc-mesh';
      token: string | null;
      serverUrl: string | null;
      canPublish: boolean;
      expiresInSeconds: number;
    }>('/api/livekit/token', {
      method: 'POST',
      body: JSON.stringify({ meetingCode, passcode }),
    }),

  refreshLiveKitToken: (meetingCode: string, passcode?: string) =>
    request<{
      livekitConfigured: boolean;
      mode: 'livekit-sfu' | 'webrtc-mesh';
      token: string | null;
      serverUrl: string | null;
      canPublish: boolean;
      expiresInSeconds: number;
    }>('/api/livekit/refresh', {
      method: 'POST',
      body: JSON.stringify({ meetingCode, passcode }),
    }),

  getAdminOverview: () =>
    request<{
      users: UserProfile[];
      meetings: MeetingRecord[];
      recordings: RecordingRecord[];
      summaries: MeetingSummaryRecord[];
      stats: AdminUsageStats;
      activeRooms: Array<{
        code: string;
        participantCount: number;
        waitingCount: number;
        isRecording: boolean;
        scaleMode: MeetingScaleMode;
      }>;
      config: {
        supabaseConfigured: boolean;
        livekitConfigured: boolean;
        livekitEgressConfigured?: boolean;
        geminiConfigured: boolean;
      };
    }>('/api/admin/overview'),

  updateUserRole: (userId: string, role: UserRole) =>
    request<{ user: UserProfile }>(`/api/admin/users/${encodeURIComponent(userId)}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    }),

  suspendUser: (userId: string, isSuspended: boolean) =>
    request<{ user: UserProfile }>(`/api/admin/users/${encodeURIComponent(userId)}/suspend`, {
      method: 'PATCH',
      body: JSON.stringify({ isSuspended }),
    }),

  downloadAdminReportCsv: async (): Promise<void> => {
    const headers: Record<string, string> = {};
    if (inMemoryAuthToken) {
      headers.Authorization = `Bearer ${inMemoryAuthToken}`;
    }
    const res = await fetch('/api/admin/report.csv', { headers });
    if (!res.ok) throw new Error('Unable to export CSV report.');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `meetpro-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  },

  adminEndMeeting: (code: string) =>
    request<{ ok: boolean }>(`/api/admin/meetings/${encodeURIComponent(code)}/end`, {
      method: 'POST',
    }),
};

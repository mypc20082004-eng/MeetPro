import crypto from 'crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AppNotification,
  BreakoutRoom,
  ChatMessage,
  MeetingFileAttachment,
  MeetingInvitation,
  MeetingPoll,
  MeetingRecord,
  MeetingRole,
  MeetingSummaryRecord,
  RecordingRecord,
  UserProfile,
  UserRole,
  WhiteboardElement,
} from './types.ts';

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

interface StoredUser extends UserProfile {
  passwordHash?: string;
}

interface StoredFile {
  id: string;
  meetingCode: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  buffer: Buffer;
  uploadedBy: string;
  createdAt: string;
}

function normalizeServerEnv(raw: string | undefined): string {
  if (!raw) return '';
  let value = raw.trim();
  const prefixed = value.match(/^(?:VITE_SUPABASE_[A-Z0-9_]+|SUPABASE_[A-Z0-9_]+)\s*=\s*(.+)$/);
  if (prefixed && prefixed[1]) {
    value = prefixed[1].trim();
  }
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

function isValidHttpHeaderSecret(value: string): boolean {
  return value.length > 0 && /^[\x21-\x7E]+$/.test(value);
}

const supabaseUrl = (
  normalizeServerEnv(process.env.SUPABASE_URL) ||
  normalizeServerEnv(process.env.VITE_SUPABASE_URL)
).replace(/\/+$/, '');
const rawSupabaseSecretKey =
  normalizeServerEnv(process.env.SUPABASE_SECRET_KEY) ||
  normalizeServerEnv(process.env.SUPABASE_SERVICE_ROLE_KEY);
const supabaseSecretKey = isValidHttpHeaderSecret(rawSupabaseSecretKey) ? rawSupabaseSecretKey : '';

if (rawSupabaseSecretKey && !supabaseSecretKey) {
  console.warn(
    '[MeetPro] SUPABASE_SECRET_KEY contains invalid non-ASCII/whitespace characters and cannot be sent in HTTP headers. Admin database sync is disabled until a valid key is set; JWT verification will use the public Supabase Auth endpoint.'
  );
}

export const supabasePublicUrl = (
  normalizeServerEnv(process.env.VITE_SUPABASE_URL) ||
  supabaseUrl
).replace(/\/+$/, '');
const rawPublicKeyCandidates = [
  normalizeServerEnv(process.env.VITE_SUPABASE_PUBLISHABLE_KEY),
  normalizeServerEnv(process.env.VITE_SUPABASE_ANON_KEY),
];
export const supabasePublicKey =
  rawPublicKeyCandidates.find((k) => isValidHttpHeaderSecret(k)) || '';

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseSecretKey);

export const supabaseAdmin: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseSecretKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  : null;

const usersById = new Map<string, StoredUser>();
const usersByEmail = new Map<string, StoredUser>();
const meetingsByCode = new Map<string, MeetingRecord>();
const chatByRoom = new Map<string, ChatMessage[]>();
const invitationsById = new Map<string, MeetingInvitation>();
const recordings: RecordingRecord[] = [];
const recordingBlobsById = new Map<string, { buffer: Buffer; mimeType: string; fileName: string }>();
const summariesByCode = new Map<string, MeetingSummaryRecord>();
const whiteboardByCode = new Map<string, WhiteboardElement[]>();
const pollsByCode = new Map<string, MeetingPoll[]>();
const notificationsByUser = new Map<string, AppNotification[]>();
const filesById = new Map<string, StoredFile>();
const revokedTokens = new Set<string>();
const resetTokens = new Map<string, { email: string; expiresAt: number }>();

const SAFE_UPLOAD_MIME_TYPES = new Set([
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/json',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/zip',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);

export function hashSecret(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySecret(plain: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  const derived = crypto.scryptSync(plain, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

export function signSessionToken(user: UserProfile): string {
  const payload = {
    sub: user.id,
    email: user.email,
    role: user.role,
    exp: Date.now() + 1000 * 60 * 60 * 12,
    jti: crypto.randomUUID(),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${signature}`;
}

export function verifySessionToken(
  token: string
): { sub: string; email: string; role: UserRole; jti: string } | null {
  if (!token || revokedTokens.has(token)) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed?.sub || !parsed?.exp || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function revokeSessionToken(token: string): void {
  if (token) revokedTokens.add(token);
}

export function generateMeetingCode(): string {
  const part = () => String(Math.floor(100 + Math.random() * 900));
  let code = `${part()}-${part()}-${part()}`;
  while (meetingsByCode.has(code)) {
    code = `${part()}-${part()}-${part()}`;
  }
  return code;
}

export function sanitizeUser(user: StoredUser): UserProfile {
  const { passwordHash: _ignored, ...profile } = user;
  return profile;
}

function seedInitialMeetings(): void {
  if (meetingsByCode.size > 0) return;

  const now = Date.now();
  const sampleUpcoming: MeetingRecord = {
    id: crypto.randomUUID(),
    meetingCode: '842-910-431',
    title: 'Q4 Product Architecture & Design Sync',
    hostId: 'system-seed',
    hostName: 'MeetPro Workspace',
    hasPasscode: false,
    waitingRoomEnabled: true,
    isLocked: false,
    scaleMode: 'standard',
    audioFirstMode: false,
    allowParticipantUnmute: true,
    allowParticipantVideo: true,
    allowParticipantScreenShare: true,
    allowParticipantChat: true,
    allowParticipantWhiteboard: true,
    status: 'scheduled',
    scheduledAt: new Date(now + 1000 * 60 * 90).toISOString(),
    durationMinutes: 45,
    timezone: 'UTC',
    recurrence: 'weekly',
    peakParticipants: 0,
    createdAt: new Date(now - 1000 * 60 * 60 * 24).toISOString(),
  };

  const samplePast: MeetingRecord = {
    id: crypto.randomUUID(),
    meetingCode: '519-304-778',
    title: 'Executive Weekly Operations Review',
    hostId: 'system-seed',
    hostName: 'MeetPro Workspace',
    hasPasscode: true,
    passcodeHash: hashSecret('2026'),
    waitingRoomEnabled: false,
    isLocked: false,
    scaleMode: 'standard',
    audioFirstMode: false,
    allowParticipantUnmute: true,
    allowParticipantVideo: true,
    allowParticipantScreenShare: true,
    allowParticipantChat: true,
    allowParticipantWhiteboard: true,
    status: 'ended',
    scheduledAt: new Date(now - 1000 * 60 * 60 * 20).toISOString(),
    durationMinutes: 60,
    timezone: 'UTC',
    recurrence: 'weekly',
    startedAt: new Date(now - 1000 * 60 * 60 * 20).toISOString(),
    endedAt: new Date(now - 1000 * 60 * 60 * 19).toISOString(),
    peakParticipants: 14,
    createdAt: new Date(now - 1000 * 60 * 60 * 48).toISOString(),
  };

  meetingsByCode.set(sampleUpcoming.meetingCode, sampleUpcoming);
  meetingsByCode.set(samplePast.meetingCode, samplePast);

  recordings.push({
    id: crypto.randomUUID(),
    meetingCode: samplePast.meetingCode,
    meetingTitle: samplePast.title,
    recordedBy: 'MeetPro Workspace',
    durationSeconds: 3420,
    sizeBytes: 48291840,
    format: 'video/webm',
    createdAt: samplePast.endedAt || new Date().toISOString(),
  });
}

seedInitialMeetings();

export async function hydrateFromSupabase(): Promise<void> {
  if (!supabaseAdmin) return;
  try {
    const [profilesRes, meetingsRes, recRes, invRes, sumRes] = await Promise.all([
      supabaseAdmin.from('profiles').select('*').limit(500),
      supabaseAdmin.from('meetings').select('*').order('scheduled_at', { ascending: false }).limit(500),
      supabaseAdmin.from('meeting_recordings').select('*').order('created_at', { ascending: false }).limit(200),
      supabaseAdmin.from('meeting_invitations').select('*').order('created_at', { ascending: false }).limit(500),
      supabaseAdmin.from('meeting_summaries').select('*').order('created_at', { ascending: false }).limit(200),
    ]);

    if (profilesRes.data) {
      for (const row of profilesRes.data) {
        const email = String(row.email).toLowerCase();
        const profile: StoredUser = {
          id: String(row.id),
          email,
          fullName: String(row.full_name || email.split('@')[0]),
          avatarUrl:
            (row.avatar_url as string) || '/src/assets/images/avatar_host_demo_1796644708213.jpg',
          jobTitle: String(row.job_title || 'Team Member'),
          personalMeetingCode: row.personal_meeting_code
            ? String(row.personal_meeting_code)
            : generateMeetingCode(),
          role: row.role === 'admin' ? 'admin' : 'member',
          authProvider: 'email',
          emailVerified: Boolean(row.email_verified),
          isSuspended: Boolean(row.is_suspended),
          createdAt: String(row.created_at || new Date().toISOString()),
        };
        usersById.set(profile.id, profile);
        usersByEmail.set(email, profile);
      }
    }

    if (meetingsRes.data) {
      for (const row of meetingsRes.data) {
        const m: MeetingRecord = {
          id: String(row.id),
          meetingCode: String(row.meeting_code),
          title: String(row.title),
          hostId: String(row.host_id || 'system-seed'),
          hostName: String(row.host_name || 'MeetPro Host'),
          hasPasscode: Boolean(row.has_passcode),
          passcodeHash: row.passcode_hash ? String(row.passcode_hash) : undefined,
          waitingRoomEnabled: Boolean(row.waiting_room_enabled),
          isLocked: Boolean(row.is_locked),
          scaleMode: row.scale_mode === 'large' ? 'large' : 'standard',
          audioFirstMode: Boolean(row.audio_first_mode),
          allowParticipantUnmute: row.allow_participant_unmute ?? true,
          allowParticipantVideo: row.allow_participant_video ?? true,
          allowParticipantScreenShare: row.allow_participant_screen_share ?? true,
          allowParticipantChat: row.allow_participant_chat ?? true,
          allowParticipantWhiteboard: row.allow_participant_whiteboard ?? true,
          status:
            row.status === 'live' || row.status === 'ended' ? row.status : 'scheduled',
          scheduledAt: String(row.scheduled_at || row.created_at),
          durationMinutes: Number(row.duration_minutes) || 45,
          timezone: String(row.timezone || 'UTC'),
          recurrence:
            row.recurrence === 'daily' || row.recurrence === 'weekly' ? row.recurrence : 'none',
          startedAt: row.started_at ? String(row.started_at) : undefined,
          endedAt: row.ended_at ? String(row.ended_at) : undefined,
          peakParticipants: Number(row.peak_participants) || 0,
          createdAt: String(row.created_at || new Date().toISOString()),
        };
        meetingsByCode.set(m.meetingCode, m);
      }
    }

    if (recRes.data && recRes.data.length > 0) {
      recordings.length = 0;
      for (const r of recRes.data) {
        recordings.push({
          id: String(r.id),
          meetingCode: String(r.meeting_code),
          meetingTitle: String(r.meeting_title),
          recordedBy: String(r.recorded_by),
          durationSeconds: Number(r.duration_seconds) || 0,
          sizeBytes: Number(r.size_bytes) || 0,
          format: String(r.format || 'video/webm'),
          storageUrl: r.storage_url ? String(r.storage_url) : undefined,
          createdAt: String(r.created_at),
        });
      }
    }

    if (invRes.data) {
      for (const inv of invRes.data) {
        invitationsById.set(String(inv.id), {
          id: String(inv.id),
          meetingId: String(inv.meeting_id),
          meetingCode: String(inv.meeting_code),
          meetingTitle: String(inv.meeting_title),
          invitedEmail: String(inv.invited_email).toLowerCase(),
          invitedBy: String(inv.invited_by || ''),
          invitedByName: String(inv.invited_by_name || 'Host'),
          status:
            inv.status === 'accepted' || inv.status === 'declined' ? inv.status : 'pending',
          createdAt: String(inv.created_at),
        });
      }
    }

    if (sumRes.data) {
      for (const s of sumRes.data) {
        summariesByCode.set(String(s.meeting_code), {
          id: String(s.id),
          meetingCode: String(s.meeting_code),
          meetingTitle: String(s.meeting_title),
          overview: String(s.overview),
          keyDecisions: Array.isArray(s.key_decisions) ? (s.key_decisions as string[]) : [],
          actionItems: Array.isArray(s.action_items) ? (s.action_items as string[]) : [],
          generatedBy: String(s.generated_by),
          createdAt: String(s.created_at),
        });
      }
    }
  } catch {
    // Non-fatal if migrations have not been run yet
  }
}

export async function createOrUpdateUserFromAuth(params: {
  id?: string;
  email: string;
  fullName: string;
  avatarUrl?: string;
  jobTitle?: string;
  authProvider: 'gmail' | 'email';
  password?: string;
  emailVerified?: boolean;
}): Promise<UserProfile> {
  const normalizedEmail = params.email.trim().toLowerCase();
  const existing = usersByEmail.get(normalizedEmail);
  if (existing) {
    if (params.fullName) existing.fullName = params.fullName;
    if (params.avatarUrl) existing.avatarUrl = params.avatarUrl;
    if (params.jobTitle) existing.jobTitle = params.jobTitle;
    if (typeof params.emailVerified === 'boolean') existing.emailVerified = params.emailVerified;
    return sanitizeUser(existing);
  }

  const isFirstUser = usersById.size === 0;
  const role: UserRole =
    isFirstUser || normalizedEmail === 'mypc20082004@gmail.com' ? 'admin' : 'member';

  const personalMeetingCode = generateMeetingCode();

  const newUser: StoredUser = {
    id: params.id || crypto.randomUUID(),
    email: normalizedEmail,
    fullName: params.fullName.trim() || normalizedEmail.split('@')[0],
    avatarUrl: params.avatarUrl || '/src/assets/images/avatar_host_demo_1796644708213.jpg',
    jobTitle: params.jobTitle || (role === 'admin' ? 'Workspace Admin' : 'Team Member'),
    personalMeetingCode,
    role,
    authProvider: params.authProvider,
    emailVerified: params.emailVerified ?? params.authProvider === 'gmail',
    isSuspended: false,
    createdAt: new Date().toISOString(),
    passwordHash: params.password ? hashSecret(params.password) : undefined,
  };

  usersById.set(newUser.id, newUser);
  usersByEmail.set(normalizedEmail, newUser);

  void createNotification({
    userId: newUser.id,
    type: 'info',
    title: 'Welcome to MeetPro',
    body: `Your Personal Meeting ID is ${personalMeetingCode}.`,
    meetingCode: personalMeetingCode,
  });

  if (supabaseAdmin) {
    try {
      await supabaseAdmin.from('profiles').upsert({
        id: newUser.id,
        email: newUser.email,
        full_name: newUser.fullName,
        avatar_url: newUser.avatarUrl,
        job_title: newUser.jobTitle,
        personal_meeting_code: newUser.personalMeetingCode,
        role: newUser.role,
        email_verified: newUser.emailVerified,
        is_suspended: false,
      });
    } catch {
      // Non-fatal if Supabase schema hasn't been initialized yet
    }
  }

  return sanitizeUser(newUser);
}

export function authenticateEmailUser(email: string, password: string): UserProfile | null {
  const normalizedEmail = email.trim().toLowerCase();
  const user = usersByEmail.get(normalizedEmail);
  if (!user || !user.passwordHash) return null;
  if (!verifySecret(password, user.passwordHash)) return null;
  return sanitizeUser(user);
}

export function requestLocalPasswordReset(email: string): { resetToken?: string } {
  const normalized = email.trim().toLowerCase();
  const user = usersByEmail.get(normalized);
  if (!user) return {};
  const token = crypto.randomBytes(16).toString('hex');
  resetTokens.set(token, { email: normalized, expiresAt: Date.now() + 15 * 60 * 1000 });
  return { resetToken: token };
}

export function completeLocalPasswordReset(token: string, newPassword: string): boolean {
  const entry = resetTokens.get(token);
  if (!entry || entry.expiresAt < Date.now()) return false;
  const user = usersByEmail.get(entry.email);
  if (!user) return false;
  user.passwordHash = hashSecret(newPassword);
  resetTokens.delete(token);
  return true;
}

export function markEmailVerified(userId: string): UserProfile | null {
  const user = usersById.get(userId);
  if (!user) return null;
  user.emailVerified = true;
  if (supabaseAdmin) {
    void supabaseAdmin.from('profiles').update({ email_verified: true }).eq('id', userId);
  }
  return sanitizeUser(user);
}

export function getUserById(id: string): UserProfile | null {
  const user = usersById.get(id);
  return user ? sanitizeUser(user) : null;
}

export function getUserByEmail(email: string): UserProfile | null {
  const user = usersByEmail.get(email.trim().toLowerCase());
  return user ? sanitizeUser(user) : null;
}

export function updateUserProfile(
  id: string,
  updates: Partial<Pick<UserProfile, 'fullName' | 'avatarUrl' | 'jobTitle'>>
): UserProfile | null {
  const user = usersById.get(id);
  if (!user) return null;
  if (typeof updates.fullName === 'string' && updates.fullName.trim()) {
    user.fullName = updates.fullName.trim().slice(0, 80);
  }
  if (typeof updates.avatarUrl === 'string' && updates.avatarUrl.trim()) {
    user.avatarUrl = updates.avatarUrl.trim();
  }
  if (typeof updates.jobTitle === 'string') {
    user.jobTitle = updates.jobTitle.trim().slice(0, 80);
  }
  if (supabaseAdmin) {
    void supabaseAdmin
      .from('profiles')
      .update({
        full_name: user.fullName,
        avatar_url: user.avatarUrl,
        job_title: user.jobTitle,
        updated_at: new Date().toISOString(),
      })
      .eq('id', user.id);
  }
  return sanitizeUser(user);
}

export function listAllUsers(): UserProfile[] {
  return Array.from(usersById.values()).map(sanitizeUser);
}

export function updateUserRole(id: string, role: UserRole): UserProfile | null {
  const user = usersById.get(id);
  if (!user) return null;
  user.role = role;
  if (supabaseAdmin) {
    void supabaseAdmin.from('profiles').update({ role }).eq('id', id);
  }
  return sanitizeUser(user);
}

export function suspendUser(id: string, isSuspended: boolean): UserProfile | null {
  const user = usersById.get(id);
  if (!user) return null;
  user.isSuspended = isSuspended;
  if (supabaseAdmin) {
    void supabaseAdmin.from('profiles').update({ is_suspended: isSuspended }).eq('id', id);
  }
  return sanitizeUser(user);
}

export async function createMeeting(params: {
  title: string;
  meetingCode?: string;
  hostId: string;
  hostName: string;
  passcode?: string;
  waitingRoomEnabled?: boolean;
  scaleMode?: 'standard' | 'large';
  audioFirstMode?: boolean;
  allowParticipantVideo?: boolean;
  allowParticipantWhiteboard?: boolean;
  scheduledAt?: string;
  durationMinutes?: number;
  timezone?: string;
  recurrence?: 'none' | 'daily' | 'weekly';
  status?: 'scheduled' | 'live';
}): Promise<MeetingRecord> {
  const requestedCode = params.meetingCode?.trim();
  const meetingCode =
    requestedCode && !meetingsByCode.has(requestedCode) ? requestedCode : generateMeetingCode();
  const trimmedPasscode = params.passcode?.trim() || '';
  const hasPasscode = trimmedPasscode.length > 0;
  const nowIso = new Date().toISOString();

  const record: MeetingRecord = {
    id: crypto.randomUUID(),
    meetingCode,
    title: params.title.trim().slice(0, 120) || 'MeetPro Video Meeting',
    hostId: params.hostId,
    hostName: params.hostName,
    hasPasscode,
    passcodeHash: hasPasscode ? hashSecret(trimmedPasscode) : undefined,
    passcodePlainForHost: hasPasscode ? trimmedPasscode : undefined,
    waitingRoomEnabled: params.waitingRoomEnabled ?? true,
    isLocked: false,
    scaleMode: params.scaleMode === 'large' ? 'large' : 'standard',
    audioFirstMode: Boolean(params.audioFirstMode),
    allowParticipantUnmute: true,
    allowParticipantVideo: params.allowParticipantVideo ?? params.scaleMode !== 'large',
    allowParticipantScreenShare: params.scaleMode !== 'large',
    allowParticipantChat: true,
    allowParticipantWhiteboard: params.allowParticipantWhiteboard ?? true,
    status: params.status || 'scheduled',
    scheduledAt: params.scheduledAt || nowIso,
    durationMinutes: params.durationMinutes || 45,
    timezone: params.timezone || 'UTC',
    recurrence: params.recurrence || 'none',
    startedAt: params.status === 'live' ? nowIso : undefined,
    peakParticipants: params.status === 'live' ? 1 : 0,
    createdAt: nowIso,
  };

  meetingsByCode.set(meetingCode, record);

  if (supabaseAdmin) {
    try {
      await supabaseAdmin.from('meetings').insert({
        id: record.id,
        meeting_code: record.meetingCode,
        title: record.title,
        host_id: record.hostId,
        host_name: record.hostName,
        passcode_hash: record.passcodeHash || null,
        has_passcode: record.hasPasscode,
        waiting_room_enabled: record.waitingRoomEnabled,
        is_locked: record.isLocked,
        scale_mode: record.scaleMode,
        audio_first_mode: record.audioFirstMode,
        allow_participant_unmute: record.allowParticipantUnmute,
        allow_participant_video: record.allowParticipantVideo,
        allow_participant_screen_share: record.allowParticipantScreenShare,
        allow_participant_chat: record.allowParticipantChat,
        allow_participant_whiteboard: record.allowParticipantWhiteboard,
        status: record.status,
        scheduled_at: record.scheduledAt,
        duration_minutes: record.durationMinutes,
        timezone: record.timezone,
        recurrence: record.recurrence,
      });
    } catch {
      // Non-fatal if Supabase schema isn't created yet
    }
  }

  return sanitizeMeeting(record, params.hostId);
}

export async function ensurePersonalMeetingRoom(user: UserProfile): Promise<MeetingRecord> {
  const code = user.personalMeetingCode || generateMeetingCode();
  const existing = meetingsByCode.get(code);
  if (existing) {
    existing.status = 'live';
    existing.endedAt = undefined;
    existing.startedAt = new Date().toISOString();
    return sanitizeMeeting(existing, user.id);
  }
  return createMeeting({
    title: `${user.fullName}'s Personal Meeting Room`,
    meetingCode: code,
    hostId: user.id,
    hostName: user.fullName,
    waitingRoomEnabled: true,
    scaleMode: 'standard',
    status: 'live',
  });
}

export function sanitizeMeeting(record: MeetingRecord, requesterId?: string): MeetingRecord {
  const { passcodeHash: _h, passcodePlainForHost, ...rest } = record;
  return {
    ...rest,
    passcodePlainForHost:
      requesterId && requesterId === record.hostId ? passcodePlainForHost : undefined,
  };
}

export function getMeetingByCode(code: string): MeetingRecord | null {
  const normalized = code.trim();
  return meetingsByCode.get(normalized) || null;
}

export function verifyMeetingPasscode(record: MeetingRecord, passcode?: string): boolean {
  if (!record.hasPasscode || !record.passcodeHash) return true;
  if (!passcode) return false;
  return verifySecret(passcode.trim(), record.passcodeHash);
}

export function listMeetings(requesterId?: string): MeetingRecord[] {
  return Array.from(meetingsByCode.values())
    .sort((a, b) => new Date(b.scheduledAt).getTime() - new Date(a.scheduledAt).getTime())
    .map((m) => sanitizeMeeting(m, requesterId));
}

export function updateMeeting(
  code: string,
  updates: Partial<
    Pick<
      MeetingRecord,
      | 'title'
      | 'waitingRoomEnabled'
      | 'isLocked'
      | 'scaleMode'
      | 'audioFirstMode'
      | 'allowParticipantUnmute'
      | 'allowParticipantVideo'
      | 'allowParticipantScreenShare'
      | 'allowParticipantChat'
      | 'allowParticipantWhiteboard'
      | 'status'
      | 'scheduledAt'
      | 'durationMinutes'
      | 'startedAt'
      | 'endedAt'
      | 'peakParticipants'
    >
  >
): MeetingRecord | null {
  const meeting = meetingsByCode.get(code);
  if (!meeting) return null;
  Object.assign(meeting, updates);

  if (supabaseAdmin) {
    void supabaseAdmin
      .from('meetings')
      .update({
        title: meeting.title,
        waiting_room_enabled: meeting.waitingRoomEnabled,
        is_locked: meeting.isLocked,
        scale_mode: meeting.scaleMode,
        audio_first_mode: meeting.audioFirstMode,
        allow_participant_unmute: meeting.allowParticipantUnmute,
        allow_participant_video: meeting.allowParticipantVideo,
        allow_participant_screen_share: meeting.allowParticipantScreenShare,
        allow_participant_chat: meeting.allowParticipantChat,
        allow_participant_whiteboard: meeting.allowParticipantWhiteboard,
        status: meeting.status,
        scheduled_at: meeting.scheduledAt,
        duration_minutes: meeting.durationMinutes,
        started_at: meeting.startedAt || null,
        ended_at: meeting.endedAt || null,
        peak_participants: meeting.peakParticipants,
      })
      .eq('meeting_code', code);
  }

  return meeting;
}

export function deleteMeeting(code: string): boolean {
  const existed = meetingsByCode.delete(code);
  if (existed && supabaseAdmin) {
    void supabaseAdmin.from('meetings').delete().eq('meeting_code', code);
  }
  return existed;
}

export function recordParticipantJoin(params: {
  meetingCode: string;
  userId: string;
  displayName: string;
  role: MeetingRole;
}): void {
  const meeting = meetingsByCode.get(params.meetingCode);
  if (!meeting || !supabaseAdmin) return;
  void supabaseAdmin.from('meeting_participants').insert({
    meeting_id: meeting.id,
    meeting_code: params.meetingCode,
    user_id: params.userId,
    display_name: params.displayName,
    role: params.role,
  });
}

export function recordParticipantLeave(meetingCode: string, userId: string): void {
  if (!supabaseAdmin) return;
  void supabaseAdmin
    .from('meeting_participants')
    .update({ left_at: new Date().toISOString() })
    .eq('meeting_code', meetingCode)
    .eq('user_id', userId)
    .is('left_at', null);
}

export function addChatMessage(msg: ChatMessage): void {
  const list = chatByRoom.get(msg.meetingCode) || [];
  list.push(msg);
  if (list.length > 500) list.shift();
  chatByRoom.set(msg.meetingCode, list);

  if (supabaseAdmin && msg.recipientId === 'everyone') {
    const meeting = meetingsByCode.get(msg.meetingCode);
    void supabaseAdmin.from('meeting_messages').insert({
      id: msg.id,
      meeting_id: meeting?.id || null,
      meeting_code: msg.meetingCode,
      sender_id: msg.senderId,
      sender_name: msg.senderName,
      sender_avatar: msg.senderAvatar || null,
      recipient_id: msg.recipientId,
      recipient_name: msg.recipientName,
      content: msg.content,
      attachment_name: msg.attachment?.name || null,
      attachment_url: msg.attachment?.downloadUrl || null,
      attachment_size: msg.attachment?.sizeBytes || null,
      created_at: msg.createdAt,
    });
  }
}

export function getChatHistory(code: string): ChatMessage[] {
  return chatByRoom.get(code) || [];
}

export async function addRecording(
  rec: Omit<RecordingRecord, 'id' | 'createdAt'> & { base64Data?: string }
): Promise<RecordingRecord> {
  const { base64Data, ...meta } = rec;
  const id = crypto.randomUUID();
  let storageUrl = meta.storageUrl;

  if (typeof base64Data === 'string' && base64Data.length > 0) {
    const buffer = Buffer.from(base64Data, 'base64');
    if (buffer.length > 0 && buffer.length <= 50 * 1024 * 1024) {
      const ext = meta.format.includes('mp4') ? 'mp4' : 'webm';
      const storagePath = `${meta.meetingCode}/${id}.${ext}`;
      recordingBlobsById.set(id, {
        buffer,
        mimeType: meta.format || 'video/webm',
        fileName: `meetpro-${meta.meetingCode}.${ext}`,
      });
      storageUrl = `/api/recordings/${id}/download`;

      if (supabaseAdmin) {
        try {
          const uploadRes = await supabaseAdmin.storage
            .from('meeting-recordings')
            .upload(storagePath, buffer, {
              contentType: meta.format || 'video/webm',
              upsert: true,
            });
          if (!uploadRes.error) {
            const signed = await supabaseAdmin.storage
              .from('meeting-recordings')
              .createSignedUrl(storagePath, 60 * 60 * 24 * 7);
            if (signed.data?.signedUrl) {
              storageUrl = signed.data.signedUrl;
            }
          }
        } catch {
          // Keep server download fallback URL
        }
      }
    }
  }

  const full: RecordingRecord = {
    ...meta,
    storageUrl,
    id,
    createdAt: new Date().toISOString(),
  };
  recordings.unshift(full);

  if (supabaseAdmin) {
    const meeting = meetingsByCode.get(full.meetingCode);
    try {
      await supabaseAdmin.from('meeting_recordings').insert({
        id: full.id,
        meeting_id: meeting?.id || null,
        meeting_code: full.meetingCode,
        meeting_title: full.meetingTitle,
        recorded_by: full.recordedBy,
        duration_seconds: full.durationSeconds,
        size_bytes: full.sizeBytes,
        format: full.format,
        storage_url: full.storageUrl || null,
      });
    } catch {
      // Ignore if table not initialized
    }
  }

  return full;
}

export function getRecordingBlob(
  id: string
): { buffer: Buffer; mimeType: string; fileName: string } | null {
  return recordingBlobsById.get(id) || null;
}

export function listRecordings(): RecordingRecord[] {
  return [...recordings];
}

// Invitations
export async function createMeetingInvitations(params: {
  meeting: MeetingRecord;
  emails: string[];
  invitedBy: UserProfile;
}): Promise<MeetingInvitation[]> {
  const created: MeetingInvitation[] = [];
  for (const rawEmail of params.emails) {
    const email = rawEmail.trim().toLowerCase();
    if (!email || !email.includes('@')) continue;

    const existing = Array.from(invitationsById.values()).find(
      (i) => i.meetingCode === params.meeting.meetingCode && i.invitedEmail === email
    );
    if (existing) {
      created.push(existing);
      continue;
    }

    const inv: MeetingInvitation = {
      id: crypto.randomUUID(),
      meetingId: params.meeting.id,
      meetingCode: params.meeting.meetingCode,
      meetingTitle: params.meeting.title,
      invitedEmail: email,
      invitedBy: params.invitedBy.id,
      invitedByName: params.invitedBy.fullName,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    invitationsById.set(inv.id, inv);
    created.push(inv);

    const recipientUser = usersByEmail.get(email);
    if (recipientUser) {
      void createNotification({
        userId: recipientUser.id,
        type: 'invitation',
        title: `Invitation: ${params.meeting.title}`,
        body: `${params.invitedBy.fullName} invited you to Meeting ${params.meeting.meetingCode}.`,
        meetingCode: params.meeting.meetingCode,
      });
    }

    if (supabaseAdmin) {
      try {
        await supabaseAdmin.from('meeting_invitations').upsert({
          id: inv.id,
          meeting_id: inv.meetingId,
          meeting_code: inv.meetingCode,
          meeting_title: inv.meetingTitle,
          invited_email: inv.invitedEmail,
          invited_by: inv.invitedBy,
          invited_by_name: inv.invitedByName,
          status: inv.status,
        });
      } catch {
        // Ignore if table not initialized
      }
    }
  }
  return created;
}

export function listInvitationsForMeeting(code: string): MeetingInvitation[] {
  return Array.from(invitationsById.values())
    .filter((i) => i.meetingCode === code)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export function listInvitationsForUser(email: string): MeetingInvitation[] {
  const normalized = email.trim().toLowerCase();
  return Array.from(invitationsById.values())
    .filter((i) => i.invitedEmail === normalized)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export function respondToInvitation(
  id: string,
  userEmail: string,
  status: 'accepted' | 'declined'
): MeetingInvitation | null {
  const inv = invitationsById.get(id);
  if (!inv || inv.invitedEmail !== userEmail.trim().toLowerCase()) return null;
  inv.status = status;
  if (supabaseAdmin) {
    void supabaseAdmin.from('meeting_invitations').update({ status }).eq('id', id);
  }
  return inv;
}

// Secure meeting file sharing
export function saveMeetingFile(params: {
  meetingCode: string;
  name: string;
  mimeType: string;
  base64Data: string;
  uploadedBy: string;
}): MeetingFileAttachment | { error: string } {
  const cleanMime = params.mimeType.split(';')[0].trim().toLowerCase();
  if (!SAFE_UPLOAD_MIME_TYPES.has(cleanMime)) {
    return {
      error:
        'Unsupported file type. Allowed: PDF, PNG, JPG, WebP, TXT, CSV, JSON, ZIP, DOCX, XLSX, PPTX.',
    };
  }

  const sanitizedName = params.name
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .slice(0, 120) || 'attachment';

  const buffer = Buffer.from(params.base64Data, 'base64');
  if (buffer.length === 0 || buffer.length > 10 * 1024 * 1024) {
    return { error: 'File must be between 1 byte and 10 MB.' };
  }

  const id = crypto.randomUUID();
  if (filesById.size >= 50) {
    const oldestKey = filesById.keys().next().value;
    if (oldestKey) filesById.delete(oldestKey);
  }

  filesById.set(id, {
    id,
    meetingCode: params.meetingCode,
    name: sanitizedName,
    mimeType: cleanMime,
    sizeBytes: buffer.length,
    buffer,
    uploadedBy: params.uploadedBy,
    createdAt: new Date().toISOString(),
  });

  return {
    id,
    name: sanitizedName,
    sizeBytes: buffer.length,
    mimeType: cleanMime,
    downloadUrl: `/api/meetings/${encodeURIComponent(params.meetingCode)}/files/${id}`,
  };
}

export function getMeetingFile(meetingCode: string, fileId: string): StoredFile | null {
  const file = filesById.get(fileId);
  if (!file || file.meetingCode !== meetingCode) return null;
  return file;
}

// Meeting summaries
export async function saveMeetingSummary(
  summary: Omit<MeetingSummaryRecord, 'id' | 'createdAt'>
): Promise<MeetingSummaryRecord> {
  const full: MeetingSummaryRecord = {
    ...summary,
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
  };
  summariesByCode.set(full.meetingCode, full);

  if (supabaseAdmin) {
    const meeting = meetingsByCode.get(full.meetingCode);
    try {
      await supabaseAdmin.from('meeting_summaries').insert({
        id: full.id,
        meeting_id: meeting?.id || null,
        meeting_code: full.meetingCode,
        meeting_title: full.meetingTitle,
        overview: full.overview,
        key_decisions: full.keyDecisions,
        action_items: full.actionItems,
        generated_by: full.generatedBy,
      });
    } catch {
      // Ignore if table not initialized
    }
  }

  return full;
}

export function getMeetingSummary(code: string): MeetingSummaryRecord | null {
  return summariesByCode.get(code) || null;
}

export function listMeetingSummaries(): MeetingSummaryRecord[] {
  return Array.from(summariesByCode.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export function getAdminUsageStats() {
  const allMeetings = Array.from(meetingsByCode.values());
  const totalMinutes = allMeetings.reduce((acc, m) => acc + (m.durationMinutes || 0), 0);
  const peakAttendance = allMeetings.reduce(
    (max, m) => Math.max(max, m.peakParticipants || 0),
    0
  );
  const meetingsWithAttendance = allMeetings.filter((m) => m.peakParticipants > 0);
  const avgParticipants =
    meetingsWithAttendance.length > 0
      ? Math.round(
          (meetingsWithAttendance.reduce((a, m) => a + m.peakParticipants, 0) /
            meetingsWithAttendance.length) *
            10
        ) / 10
      : 0;
  let totalMessages = 0;
  for (const list of chatByRoom.values()) totalMessages += list.length;

  return {
    totalMeetings: allMeetings.length,
    liveMeetings: allMeetings.filter((m) => m.status === 'live').length,
    scheduledMeetings: allMeetings.filter((m) => m.status === 'scheduled').length,
    endedMeetings: allMeetings.filter((m) => m.status === 'ended').length,
    totalScheduledMinutes: totalMinutes,
    peakAttendance,
    avgParticipants,
    totalMessages,
    totalRecordings: recordings.length,
    totalInvitations: invitationsById.size,
  };
}

// Notifications
export async function createNotification(params: {
  userId: string;
  type: AppNotification['type'];
  title: string;
  body?: string;
  meetingCode?: string;
}): Promise<AppNotification> {
  const note: AppNotification = {
    id: crypto.randomUUID(),
    userId: params.userId,
    type: params.type,
    title: params.title.slice(0, 140),
    body: params.body?.slice(0, 400),
    meetingCode: params.meetingCode,
    isRead: false,
    createdAt: new Date().toISOString(),
  };
  const list = notificationsByUser.get(params.userId) || [];
  list.unshift(note);
  if (list.length > 80) list.pop();
  notificationsByUser.set(params.userId, list);

  if (supabaseAdmin) {
    try {
      await supabaseAdmin.from('notifications').insert({
        id: note.id,
        user_id: note.userId,
        type: note.type,
        title: note.title,
        body: note.body || null,
        meeting_code: note.meetingCode || null,
        is_read: false,
      });
    } catch {
      // Non-fatal if migration 002 hasn't been applied yet
    }
  }
  return note;
}

export async function listNotificationsForUser(userId: string): Promise<AppNotification[]> {
  if (supabaseAdmin) {
    try {
      const { data } = await supabaseAdmin
        .from('notifications')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(50);
      if (data && data.length > 0) {
        const mapped: AppNotification[] = data.map((n) => ({
          id: String(n.id),
          userId: String(n.user_id),
          type: (n.type as AppNotification['type']) || 'info',
          title: String(n.title),
          body: n.body ? String(n.body) : undefined,
          meetingCode: n.meeting_code ? String(n.meeting_code) : undefined,
          isRead: Boolean(n.is_read),
          createdAt: String(n.created_at),
        }));
        notificationsByUser.set(userId, mapped);
        return mapped;
      }
    } catch {
      // Fallback to in-memory
    }
  }
  return [...(notificationsByUser.get(userId) || [])];
}

export function markNotificationRead(userId: string, id: string): AppNotification | null {
  const list = notificationsByUser.get(userId) || [];
  const target = list.find((n) => n.id === id);
  if (target) target.isRead = true;
  if (supabaseAdmin) {
    void supabaseAdmin
      .from('notifications')
      .update({ is_read: true })
      .eq('id', id)
      .eq('user_id', userId);
  }
  return target || null;
}

export function markAllNotificationsRead(userId: string): void {
  const list = notificationsByUser.get(userId) || [];
  for (const n of list) n.isRead = true;
  if (supabaseAdmin) {
    void supabaseAdmin.from('notifications').update({ is_read: true }).eq('user_id', userId);
  }
}

// Persistent Whiteboard Sessions
export async function saveWhiteboardSession(
  meetingCode: string,
  elements: WhiteboardElement[],
  savedByUserId?: string
): Promise<WhiteboardElement[]> {
  whiteboardByCode.set(meetingCode, [...elements]);
  if (supabaseAdmin) {
    const meeting = meetingsByCode.get(meetingCode);
    try {
      await supabaseAdmin.from('whiteboard_sessions').upsert(
        {
          meeting_id: meeting?.id || null,
          meeting_code: meetingCode,
          elements,
          saved_by: savedByUserId || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'meeting_code' }
      );
    } catch {
      // Ignore if migration 002 hasn't been run
    }
  }
  return elements;
}

export async function getWhiteboardSession(meetingCode: string): Promise<WhiteboardElement[]> {
  const local = whiteboardByCode.get(meetingCode);
  if (local && local.length > 0) return local;
  if (supabaseAdmin) {
    try {
      const { data } = await supabaseAdmin
        .from('whiteboard_sessions')
        .select('elements')
        .eq('meeting_code', meetingCode)
        .maybeSingle();
      if (data && Array.isArray(data.elements)) {
        const els = data.elements as WhiteboardElement[];
        whiteboardByCode.set(meetingCode, els);
        return els;
      }
    } catch {
      // Ignore
    }
  }
  return local || [];
}

// Persistent Polls & Breakout Rooms
export function persistPollToSupabase(poll: MeetingPoll): void {
  const list = pollsByCode.get(poll.meetingCode) || [];
  const idx = list.findIndex((p) => p.id === poll.id);
  if (idx >= 0) list[idx] = poll;
  else list.unshift(poll);
  pollsByCode.set(poll.meetingCode, list);

  if (supabaseAdmin) {
    const meeting = meetingsByCode.get(poll.meetingCode);
    void supabaseAdmin.from('polls').upsert({
      id: poll.id,
      meeting_id: meeting?.id || null,
      meeting_code: poll.meetingCode,
      question: poll.question,
      options: poll.options,
      is_closed: poll.isClosed,
      created_by: poll.createdBy,
      created_at: poll.createdAt,
    });
  }
}

export function persistPollVoteToSupabase(
  pollId: string,
  userId: string,
  optionId: string
): void {
  if (!supabaseAdmin) return;
  void supabaseAdmin.from('poll_votes').upsert(
    {
      poll_id: pollId,
      user_id: userId,
      option_id: optionId,
    },
    { onConflict: 'poll_id,user_id' }
  );
}

export function persistBreakoutRoomsToSupabase(
  meetingCode: string,
  roomsList: BreakoutRoom[],
  isOpen: boolean,
  endsAt: number | null
): void {
  if (!supabaseAdmin) return;
  const meeting = meetingsByCode.get(meetingCode);
  void (async () => {
    try {
      await supabaseAdmin.from('breakout_rooms').delete().eq('meeting_code', meetingCode);
      for (const r of roomsList) {
        await supabaseAdmin.from('breakout_rooms').insert({
          id: r.id,
          meeting_id: meeting?.id || null,
          meeting_code: meetingCode,
          name: r.name,
          is_open: isOpen,
          ends_at: endsAt ? new Date(endsAt).toISOString() : null,
        });
        for (const uid of r.assignedUserIds) {
          await supabaseAdmin.from('breakout_room_participants').insert({
            breakout_room_id: r.id,
            meeting_code: meetingCode,
            user_id: uid,
          });
        }
      }
    } catch {
      // Ignore if migration 002 hasn't been run
    }
  })();
}

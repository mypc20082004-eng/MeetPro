import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import { resolveUserFromTokenDetailed } from './server/auth.ts';
import {
  addRecording,
  authenticateEmailUser,
  completeLocalPasswordReset,
  createMeeting,
  createMeetingInvitations,
  createNotification,
  createOrUpdateUserFromAuth,
  deleteMeeting,
  ensurePersonalMeetingRoom,
  getAdminUsageStats,
  getChatHistory,
  getMeetingByCode,
  getMeetingFile,
  getMeetingSummary,
  getRecordingBlob,
  getUserByEmail,
  getWhiteboardSession,
  hydrateFromSupabase,
  isSupabaseConfigured,
  listAllUsers,
  listInvitationsForMeeting,
  listInvitationsForUser,
  listMeetings,
  listMeetingSummaries,
  listNotificationsForUser,
  listRecordings,
  markAllNotificationsRead,
  markEmailVerified,
  markNotificationRead,
  requestLocalPasswordReset,
  respondToInvitation,
  revokeSessionToken,
  sanitizeMeeting,
  saveMeetingFile,
  saveMeetingSummary,
  saveWhiteboardSession,
  signSessionToken,
  suspendUser,
  updateMeeting,
  updateUserProfile,
  updateUserRole,
  verifyMeetingPasscode,
} from './server/store.ts';
import {
  createLiveKitParticipantToken,
  isLiveKitConfigured,
  isLiveKitEgressConfigured,
  startLiveKitRoomCompositeEgress,
  stopLiveKitEgress,
} from './server/livekit.ts';
import {
  attachWebSocketServer,
  forceEndMeetingRoom,
  getActiveRoomCount,
  getActiveRoomStats,
  getRoomCaptions,
  getRoomPolls,
  getRoomRoleForUser,
} from './server/ws.ts';
import type { MeetingRole, UserProfile } from './server/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface AuthenticatedRequest extends Request {
  user?: UserProfile;
  rawToken?: string;
}

async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const result = await resolveUserFromTokenDetailed(token);
  if (!result.ok) {
    res.status(result.status).json({ error: result.message, code: result.code });
    return;
  }
  req.user = result.user;
  req.rawToken = token;
  next();
}

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'admin') {
    res.status(403).json({ error: 'Administrator privileges required' });
    return;
  }
  next();
}

function escapeCsvCell(value: unknown): string {
  let str = String(value ?? '');
  // Prevent CSV spreadsheet formula injection
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

async function startServer(): Promise<void> {
  await hydrateFromSupabase();

  const app = express();
  const server = http.createServer(app);
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '2mb' }));

  // Lightweight health endpoint for latency/status checks
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // System readiness status (never exposes secrets)
  app.get('/api/config/status', (_req, res) => {
    res.json({
      supabaseConfigured: isSupabaseConfigured,
      livekitConfigured: isLiveKitConfigured,
      livekitEgressConfigured: isLiveKitEgressConfigured,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      activeRooms: getActiveRoomCount(),
    });
  });

  // Auth routes
  app.post('/api/auth/signup', async (req, res) => {
    const { email, password, fullName, jobTitle } = req.body || {};
    if (typeof email !== 'string' || !email.includes('@')) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (typeof password !== 'string' || password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    if (getUserByEmail(email)) {
      res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
      return;
    }

    const user = await createOrUpdateUserFromAuth({
      email,
      password,
      fullName: typeof fullName === 'string' && fullName.trim() ? fullName : email.split('@')[0],
      jobTitle: typeof jobTitle === 'string' ? jobTitle : undefined,
      authProvider: email.toLowerCase().endsWith('@gmail.com') ? 'gmail' : 'email',
      emailVerified: false,
    });
    const token = signSessionToken(user);
    res.status(201).json({ user, token });
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }
    const user = authenticateEmailUser(email, password);
    if (!user) {
      res.status(401).json({ error: 'Invalid email or password.', code: 'invalid_credentials' });
      return;
    }
    if (user.isSuspended) {
      res.status(403).json({
        error: 'This account has been suspended by an administrator.',
        code: 'account_suspended',
      });
      return;
    }
    const token = signSessionToken(user);
    res.json({ user, token });
  });

  app.post('/api/auth/supabase-exchange', async (req, res) => {
    const { accessToken } = req.body || {};
    if (typeof accessToken !== 'string' || !accessToken.trim()) {
      res.status(401).json({
        error: 'Missing Supabase session token. Please sign in again.',
        code: 'missing_session',
      });
      return;
    }
    const result = await resolveUserFromTokenDetailed(accessToken.trim());
    if (!result.ok) {
      res.status(result.status).json({ error: result.message, code: result.code });
      return;
    }
    res.json({ user: result.user, token: accessToken.trim() });
  });

  app.post('/api/auth/forgot-password', (req, res) => {
    const { email } = req.body || {};
    if (typeof email !== 'string' || !email.includes('@')) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    const result = requestLocalPasswordReset(email);
    // In local workspace mode without external SMTP, return the short-lived reset token
    // so users can complete the reset flow locally. When Supabase is configured, Supabase handles email delivery.
    res.json({
      ok: true,
      resetToken: !isSupabaseConfigured ? result.resetToken : undefined,
    });
  });

  app.post('/api/auth/reset-password', (req, res) => {
    const { token, newPassword } = req.body || {};
    if (typeof token !== 'string' || typeof newPassword !== 'string' || newPassword.length < 6) {
      res.status(400).json({ error: 'Valid reset token and password (6+ chars) are required.' });
      return;
    }
    const ok = completeLocalPasswordReset(token, newPassword);
    if (!ok) {
      res.status(400).json({ error: 'Reset token is invalid or has expired.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/auth/verify-email', requireAuth, (req: AuthenticatedRequest, res) => {
    const updated = markEmailVerified(req.user!.id);
    if (!updated) {
      res.status(404).json({ error: 'User profile not found.' });
      return;
    }
    res.json({ user: updated });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  app.put('/api/auth/profile', requireAuth, (req: AuthenticatedRequest, res) => {
    const { fullName, avatarUrl, jobTitle } = req.body || {};
    const updated = updateUserProfile(req.user!.id, { fullName, avatarUrl, jobTitle });
    if (!updated) {
      res.status(404).json({ error: 'User profile not found.' });
      return;
    }
    res.json({ user: updated });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.rawToken) revokeSessionToken(req.rawToken);
    res.json({ ok: true });
  });

  // Meetings CRUD & verification
  app.get('/api/meetings', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ meetings: listMeetings(req.user!.id) });
  });

  app.post('/api/meetings', requireAuth, async (req: AuthenticatedRequest, res) => {
    const {
      title,
      passcode,
      waitingRoomEnabled,
      scaleMode,
      audioFirstMode,
      allowParticipantVideo,
      allowParticipantWhiteboard,
      scheduledAt,
      durationMinutes,
      timezone,
      recurrence,
      status,
    } = req.body || {};

    const meeting = await createMeeting({
      title: typeof title === 'string' && title.trim() ? title : `${req.user!.fullName}'s Meeting`,
      hostId: req.user!.id,
      hostName: req.user!.fullName,
      passcode: typeof passcode === 'string' ? passcode : undefined,
      waitingRoomEnabled: typeof waitingRoomEnabled === 'boolean' ? waitingRoomEnabled : true,
      scaleMode: scaleMode === 'large' ? 'large' : 'standard',
      audioFirstMode: typeof audioFirstMode === 'boolean' ? audioFirstMode : scaleMode === 'large',
      allowParticipantVideo:
        typeof allowParticipantVideo === 'boolean'
          ? allowParticipantVideo
          : scaleMode !== 'large',
      allowParticipantWhiteboard:
        typeof allowParticipantWhiteboard === 'boolean' ? allowParticipantWhiteboard : true,
      scheduledAt: typeof scheduledAt === 'string' ? scheduledAt : new Date().toISOString(),
      durationMinutes: Number(durationMinutes) || 45,
      timezone: typeof timezone === 'string' ? timezone : 'UTC',
      recurrence: recurrence === 'daily' || recurrence === 'weekly' ? recurrence : 'none',
      status: status === 'live' ? 'live' : 'scheduled',
    });

    res.status(201).json({ meeting });
  });

  app.post('/api/meetings/personal', requireAuth, async (req: AuthenticatedRequest, res) => {
    const meeting = await ensurePersonalMeetingRoom(req.user!);
    res.json({ meeting });
  });

  app.get('/api/meetings/:code', requireAuth, (req: AuthenticatedRequest, res) => {
    const meeting = getMeetingByCode(String(req.params.code));
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found. Check the meeting ID and try again.' });
      return;
    }
    res.json({ meeting: sanitizeMeeting(meeting, req.user!.id) });
  });

  app.post('/api/meetings/:code/verify', requireAuth, (req: AuthenticatedRequest, res) => {
    const meeting = getMeetingByCode(String(req.params.code));
    if (!meeting) {
      res.status(404).json({ error: 'Meeting ID does not exist.' });
      return;
    }
    if (meeting.status === 'ended') {
      res.status(410).json({ error: 'This meeting has already ended.' });
      return;
    }
    const { passcode } = req.body || {};
    const isHost = meeting.hostId === req.user!.id || req.user!.role === 'admin';
    if (!isHost && !verifyMeetingPasscode(meeting, typeof passcode === 'string' ? passcode : undefined)) {
      res.status(403).json({ error: 'Incorrect meeting passcode.' });
      return;
    }
    res.json({ verified: true, meeting: sanitizeMeeting(meeting, req.user!.id) });
  });

  app.patch('/api/meetings/:code', requireAuth, (req: AuthenticatedRequest, res) => {
    const meeting = getMeetingByCode(String(req.params.code));
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    if (meeting.hostId !== req.user!.id && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'Only the host or admin can modify this meeting.' });
      return;
    }
    const updated = updateMeeting(meeting.meetingCode, req.body || {});
    res.json({ meeting: updated ? sanitizeMeeting(updated, req.user!.id) : null });
  });

  app.delete('/api/meetings/:code', requireAuth, (req: AuthenticatedRequest, res) => {
    const meeting = getMeetingByCode(String(req.params.code));
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    if (meeting.hostId !== req.user!.id && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'Only the host or admin can delete this meeting.' });
      return;
    }
    deleteMeeting(meeting.meetingCode);
    res.json({ ok: true });
  });

  // Meeting Invitations
  app.post('/api/meetings/:code/invitations', requireAuth, async (req: AuthenticatedRequest, res) => {
    const meeting = getMeetingByCode(String(req.params.code));
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    if (meeting.hostId !== req.user!.id && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'Only the host or admin can send invitations.' });
      return;
    }
    const emails = Array.isArray(req.body?.emails)
      ? req.body.emails.map((e: unknown) => String(e))
      : [];
    const invitations = await createMeetingInvitations({
      meeting,
      emails,
      invitedBy: req.user!,
    });
    res.status(201).json({ invitations });
  });

  app.get('/api/meetings/:code/invitations', requireAuth, (req: AuthenticatedRequest, res) => {
    const meeting = getMeetingByCode(String(req.params.code));
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    res.json({ invitations: listInvitationsForMeeting(meeting.meetingCode) });
  });

  app.get('/api/invitations', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ invitations: listInvitationsForUser(req.user!.email) });
  });

  app.post('/api/invitations/:id/respond', requireAuth, (req: AuthenticatedRequest, res) => {
    const status = req.body?.status === 'declined' ? 'declined' : 'accepted';
    const updated = respondToInvitation(String(req.params.id), req.user!.email, status);
    if (!updated) {
      res.status(404).json({ error: 'Invitation not found.' });
      return;
    }
    res.json({ invitation: updated });
  });

  // Secure meeting file upload & download
  app.post(
    '/api/meetings/:code/files',
    express.json({ limit: '16mb' }),
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const code = String(req.params.code);
      const meeting = getMeetingByCode(code);
      if (!meeting) {
        res.status(404).json({ error: 'Meeting not found.' });
        return;
      }
      const { name, mimeType, base64Data } = req.body || {};
      if (
        typeof name !== 'string' ||
        typeof mimeType !== 'string' ||
        typeof base64Data !== 'string'
      ) {
        res.status(400).json({ error: 'File name, MIME type, and payload are required.' });
        return;
      }
      const result = saveMeetingFile({
        meetingCode: code,
        name,
        mimeType,
        base64Data,
        uploadedBy: req.user!.fullName,
      });
      if ('error' in result) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.status(201).json({ attachment: result });
    }
  );

  app.get('/api/meetings/:code/files/:fileId', requireAuth, (req, res) => {
    const file = getMeetingFile(String(req.params.code), String(req.params.fileId));
    if (!file) {
      res.status(404).json({ error: 'File not found or expired.' });
      return;
    }
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.name}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(file.buffer);
  });

  // Notifications
  app.get('/api/notifications', requireAuth, async (req: AuthenticatedRequest, res) => {
    const notifications = await listNotificationsForUser(req.user!.id);
    res.json({ notifications });
  });

  app.post('/api/notifications/:id/read', requireAuth, (req: AuthenticatedRequest, res) => {
    const updated = markNotificationRead(req.user!.id, String(req.params.id));
    res.json({ notification: updated });
  });

  app.post('/api/notifications/read-all', requireAuth, (req: AuthenticatedRequest, res) => {
    markAllNotificationsRead(req.user!.id);
    res.json({ ok: true });
  });

  // Whiteboard persistence
  app.get('/api/meetings/:code/whiteboard', requireAuth, async (req: AuthenticatedRequest, res) => {
    const code = String(req.params.code);
    const meeting = getMeetingByCode(code);
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    const elements = await getWhiteboardSession(code);
    res.json({ elements });
  });

  app.put('/api/meetings/:code/whiteboard', requireAuth, async (req: AuthenticatedRequest, res) => {
    const code = String(req.params.code);
    const meeting = getMeetingByCode(code);
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    const isPrivileged =
      meeting.hostId === req.user!.id ||
      req.user!.role === 'admin' ||
      getRoomRoleForUser(code, req.user!.id) === 'cohost';
    if (!meeting.allowParticipantWhiteboard && !isPrivileged) {
      res.status(403).json({ error: 'Whiteboard editing is currently restricted to hosts.' });
      return;
    }
    const elements = Array.isArray(req.body?.elements) ? req.body.elements : [];
    const saved = await saveWhiteboardSession(code, elements, req.user!.id);
    res.json({ elements: saved });
  });

  // Recordings upload, download & metadata
  app.get('/api/recordings', requireAuth, (_req, res) => {
    res.json({ recordings: listRecordings() });
  });

  app.post(
    '/api/meetings/:code/recording',
    express.json({ limit: '40mb' }),
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const code = String(req.params.code);
      const meeting = getMeetingByCode(code);
      const { durationSeconds, sizeBytes, format, base64Data, egressId, storageUrl } = req.body || {};
      const saved = await addRecording({
        meetingCode: code,
        meetingTitle: meeting?.title || 'MeetPro Recording',
        recordedBy: req.user!.fullName,
        durationSeconds: Number(durationSeconds) || 0,
        sizeBytes: Number(sizeBytes) || 0,
        format: typeof format === 'string' ? format : 'video/webm',
        base64Data: typeof base64Data === 'string' ? base64Data : undefined,
        egressId: typeof egressId === 'string' ? egressId : undefined,
        storageUrl: typeof storageUrl === 'string' ? storageUrl : undefined,
      });
      if (meeting?.hostId) {
        void createNotification({
          userId: meeting.hostId,
          type: 'recording',
          title: `Recording saved: ${meeting.title}`,
          body: `Recorded by ${req.user!.fullName} (${saved.durationSeconds}s).`,
          meetingCode: code,
        });
      }
      res.status(201).json({ recording: saved });
    }
  );

  app.get('/api/recordings/:id/download', requireAuth, (req, res) => {
    const blob = getRecordingBlob(String(req.params.id));
    if (!blob) {
      res.status(404).json({ error: 'Recording media file not found or expired from local buffer.' });
      return;
    }
    res.setHeader('Content-Type', blob.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${blob.fileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(blob.buffer);
  });

  // LiveKit Cloud Egress recording
  app.post('/api/meetings/:code/egress/start', requireAuth, async (req: AuthenticatedRequest, res) => {
    const code = String(req.params.code);
    const meeting = getMeetingByCode(code);
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    const isPrivileged =
      meeting.hostId === req.user!.id ||
      req.user!.role === 'admin' ||
      getRoomRoleForUser(code, req.user!.id) === 'cohost';
    if (!isPrivileged) {
      res.status(403).json({ error: 'Only hosts and co-hosts can start cloud egress recordings.' });
      return;
    }
    const result = await startLiveKitRoomCompositeEgress(code);
    if ('error' in result) {
      res.status(isLiveKitEgressConfigured ? 502 : 503).json({ error: result.error });
      return;
    }
    res.status(201).json(result);
  });

  app.post('/api/meetings/:code/egress/stop', requireAuth, async (req: AuthenticatedRequest, res) => {
    const code = String(req.params.code);
    const meeting = getMeetingByCode(code);
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    const isPrivileged =
      meeting.hostId === req.user!.id ||
      req.user!.role === 'admin' ||
      getRoomRoleForUser(code, req.user!.id) === 'cohost';
    if (!isPrivileged) {
      res.status(403).json({ error: 'Only hosts and co-hosts can stop cloud egress recordings.' });
      return;
    }
    const { egressId, durationSeconds, filepath } = req.body || {};
    if (typeof egressId !== 'string' || !egressId.trim()) {
      res.status(400).json({ error: 'Missing egressId.' });
      return;
    }
    const stopRes = await stopLiveKitEgress(egressId.trim());
    if (!stopRes.ok) {
      res.status(502).json({ error: stopRes.error || 'Failed to stop cloud egress.' });
      return;
    }
    const saved = await addRecording({
      meetingCode: code,
      meetingTitle: meeting.title,
      recordedBy: `${req.user!.fullName} (Cloud Egress)`,
      durationSeconds: Number(durationSeconds) || 0,
      sizeBytes: 0,
      format: 'video/mp4',
      egressId: egressId.trim(),
      storageUrl: typeof filepath === 'string' ? filepath : undefined,
    });
    res.json({ ok: true, recording: saved });
  });

  // AI Meeting Summaries via @google/genai
  app.get('/api/summaries', requireAuth, (_req, res) => {
    res.json({ summaries: listMeetingSummaries() });
  });

  app.get('/api/meetings/:code/summary', requireAuth, (req, res) => {
    const summary = getMeetingSummary(String(req.params.code));
    res.json({ summary });
  });

  app.post('/api/meetings/:code/summary', requireAuth, async (req: AuthenticatedRequest, res) => {
    const code = String(req.params.code);
    const meeting = getMeetingByCode(code);
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server to generate AI meeting summaries.',
      });
      return;
    }

    const chat = getChatHistory(code);
    const captions = getRoomCaptions(code);
    const polls = getRoomPolls(code);
    const customNotes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';

    const contextLines = [
      `Meeting Title: ${meeting.title}`,
      `Meeting Code: ${meeting.meetingCode}`,
      `Host: ${meeting.hostName}`,
      `Status: ${meeting.status}`,
      `Peak Participants: ${meeting.peakParticipants}`,
      '',
      'Live Captions Transcript:',
      ...(captions.length > 0
        ? captions.map((c) => `- ${c.speakerName}: ${c.text}`)
        : ['(No live speech captions captured for this session)']),
      '',
      'Meeting Chat Messages:',
      ...(chat.length > 0
        ? chat.map((m) => `- ${m.senderName}: ${m.content}`)
        : ['(No chat messages recorded)']),
      '',
      'Polls:',
      ...(polls.length > 0
        ? polls.map(
            (p) =>
              `- ${p.question} (${p.options.map((o) => `${o.label}: ${o.votes}`).join(', ')})`
          )
        : ['(No polls conducted)']),
      ...(customNotes ? ['', 'Additional Host Notes:', customNotes] : []),
    ].join('\n');

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const summaryPrompt = `Generate an accurate, concise meeting summary strictly based on the session records below. Do not invent facts that are not in the records.\n\n${contextLines}`;
      const summaryConfig = {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            overview: { type: Type.STRING },
            keyDecisions: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            actionItems: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: ['overview', 'keyDecisions', 'actionItems'],
        },
      };

      const candidateModels = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;
      let responseText: string | undefined;
      let lastError: unknown = null;

      for (const model of candidateModels) {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            const response = await ai.models.generateContent({
              model,
              contents: summaryPrompt,
              config: summaryConfig,
            });
            responseText = response.text;
            if (responseText) break;
          } catch (attemptErr) {
            lastError = attemptErr;
            const msg = attemptErr instanceof Error ? attemptErr.message : String(attemptErr);
            const isTransient =
              msg.includes('503') ||
              msg.includes('UNAVAILABLE') ||
              msg.includes('high demand') ||
              msg.includes('429');
            if (!isTransient) {
              throw attemptErr;
            }
            await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
          }
        }
        if (responseText) break;
      }

      if (!responseText) {
        if (lastError) throw lastError;
        res.status(502).json({ error: 'Gemini returned an empty summary response.' });
        return;
      }

      const parsed = JSON.parse(responseText) as {
        overview?: string;
        keyDecisions?: string[];
        actionItems?: string[];
      };

      const saved = await saveMeetingSummary({
        meetingCode: code,
        meetingTitle: meeting.title,
        overview: parsed.overview || 'Summary generated.',
        keyDecisions: Array.isArray(parsed.keyDecisions) ? parsed.keyDecisions : [],
        actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems : [],
        generatedBy: req.user!.fullName,
      });

      res.json({ summary: saved });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate AI meeting summary.';
      const status =
        message.includes('503') || message.includes('UNAVAILABLE') ? 503 : 502;
      res.status(status).json({ error: message });
    }
  });

  // Secure server-side LiveKit JWT generation & short-lived refresh
  async function handleLiveKitTokenRequest(req: AuthenticatedRequest, res: Response) {
    const { meetingCode, passcode } = req.body || {};
    const code = String(meetingCode || '').trim();
    if (!code) {
      res.status(400).json({ error: 'Meeting code is required.' });
      return;
    }

    const meeting = getMeetingByCode(code);
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }

    const isHost = meeting.hostId === req.user!.id || req.user!.role === 'admin';
    if (!isHost && !verifyMeetingPasscode(meeting, typeof passcode === 'string' ? passcode : undefined)) {
      res.status(403).json({ error: 'Invalid meeting passcode.' });
      return;
    }

    const activeRole = getRoomRoleForUser(code, req.user!.id);
    const effectiveRole: MeetingRole = isHost
      ? 'host'
      : activeRole || (meeting.scaleMode === 'large' ? 'audience' : 'participant');

    if (!isLiveKitConfigured) {
      res.json({
        livekitConfigured: false,
        mode: 'webrtc-mesh',
        token: null,
        serverUrl: null,
        canPublish: effectiveRole !== 'audience',
        expiresInSeconds: 0,
      });
      return;
    }

    const lk = await createLiveKitParticipantToken({
      roomName: code,
      participantIdentity: req.user!.id,
      participantName: req.user!.fullName,
      avatarUrl: req.user!.avatarUrl,
      role: effectiveRole,
      scaleMode: meeting.scaleMode,
    });

    res.json({
      livekitConfigured: true,
      mode: 'livekit-sfu',
      token: lk?.token || null,
      serverUrl: lk?.serverUrl || null,
      canPublish: lk?.canPublish ?? true,
      expiresInSeconds: lk?.expiresInSeconds ?? 900,
    });
  }

  app.post('/api/livekit/token', requireAuth, (req: AuthenticatedRequest, res) => {
    void handleLiveKitTokenRequest(req, res);
  });

  app.post('/api/livekit/refresh', requireAuth, (req: AuthenticatedRequest, res) => {
    void handleLiveKitTokenRequest(req, res);
  });

  // Admin dashboard endpoints
  app.get('/api/admin/overview', requireAuth, requireAdmin, (_req, res) => {
    const allMeetings = listMeetings();
    const allUsers = listAllUsers();
    const allRecordings = listRecordings();
    res.json({
      users: allUsers,
      meetings: allMeetings,
      recordings: allRecordings,
      summaries: listMeetingSummaries(),
      stats: getAdminUsageStats(),
      activeRooms: getActiveRoomStats(),
      config: {
        supabaseConfigured: isSupabaseConfigured,
        livekitConfigured: isLiveKitConfigured,
        livekitEgressConfigured: isLiveKitEgressConfigured,
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      },
    });
  });

  app.patch('/api/admin/users/:id/role', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const role = req.body?.role === 'admin' ? 'admin' : 'member';
    const updated = updateUserRole(String(req.params.id), role);
    if (!updated) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    res.json({ user: updated });
  });

  app.patch('/api/admin/users/:id/suspend', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const targetId = String(req.params.id);
    if (targetId === req.user!.id) {
      res.status(400).json({ error: 'Administrators cannot suspend their own account.' });
      return;
    }
    const isSuspended = Boolean(req.body?.isSuspended);
    const updated = suspendUser(targetId, isSuspended);
    if (!updated) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    res.json({ user: updated });
  });

  app.get('/api/admin/report.csv', requireAuth, requireAdmin, (_req, res) => {
    const allMeetings = listMeetings();
    const header = [
      'Meeting Code',
      'Title',
      'Host',
      'Status',
      'Scale Mode',
      'Scheduled At',
      'Duration (min)',
      'Peak Participants',
    ]
      .map(escapeCsvCell)
      .join(',');

    const rows = allMeetings.map((m) =>
      [
        m.meetingCode,
        m.title,
        m.hostName,
        m.status,
        m.scaleMode,
        m.scheduledAt,
        m.durationMinutes,
        m.peakParticipants,
      ]
        .map(escapeCsvCell)
        .join(',')
    );

    const csv = [header, ...rows].join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="meetpro-meetings-report.csv"');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(csv);
  });

  app.post('/api/admin/meetings/:code/end', requireAuth, requireAdmin, (req, res) => {
    const code = String(req.params.code);
    forceEndMeetingRoom(code);
    res.json({ ok: true });
  });

  // Attach real-time WebSocket server on same HTTP server & port
  attachWebSocketServer(server);

  // Vite dev middleware or static production build
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('/{*path}', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`MeetPro server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();

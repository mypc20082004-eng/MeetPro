import type { Server as HttpServer } from 'http';
import crypto from 'crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { resolveUserFromToken } from './auth.ts';
import {
  addChatMessage,
  getChatHistory,
  getMeetingByCode,
  getWhiteboardSession,
  persistBreakoutRoomsToSupabase,
  persistPollToSupabase,
  persistPollVoteToSupabase,
  recordParticipantJoin,
  recordParticipantLeave,
  saveWhiteboardSession,
  updateMeeting,
  verifyMeetingPasscode,
} from './store.ts';
import {
  liveKitDeleteRoom,
  liveKitDisableVideoTrack,
  liveKitMuteAll,
  liveKitRemoveParticipant,
  liveKitSetParticipantPublishPermission,
} from './livekit.ts';
import type {
  BreakoutRoom,
  ChatMessage,
  LiveCaptionEntry,
  MeetingFileAttachment,
  MeetingPoll,
  MeetingRole,
  MeetingScaleMode,
  RoomParticipant,
  WaitingParticipant,
  WhiteboardElement,
} from './types.ts';

interface SocketMeta {
  socketId: string;
  ws: WebSocket;
  meetingCode: string | null;
  userId: string;
  inWaitingRoom: boolean;
}

interface RoomState {
  code: string;
  participants: Map<string, RoomParticipant>;
  waiting: Map<string, WaitingParticipant>;
  breakoutRooms: BreakoutRoom[];
  breakoutOpen: boolean;
  breakoutEndsAt: number | null;
  whiteboard: WhiteboardElement[];
  polls: MeetingPoll[];
  captions: LiveCaptionEntry[];
  isLocked: boolean;
  waitingRoomEnabled: boolean;
  scaleMode: MeetingScaleMode;
  audioFirstMode: boolean;
  allowParticipantUnmute: boolean;
  allowParticipantVideo: boolean;
  allowParticipantScreenShare: boolean;
  allowParticipantChat: boolean;
  allowParticipantWhiteboard: boolean;
  isRecording: boolean;
  recordingStartedBy: string | null;
}

const rooms = new Map<string, RoomState>();
const clients = new Map<string, SocketMeta>();

async function getOrCreateRoomState(code: string): Promise<RoomState> {
  let state = rooms.get(code);
  if (!state) {
    const meeting = getMeetingByCode(code);
    const savedWhiteboard = await getWhiteboardSession(code).catch(() => []);
    state = {
      code,
      participants: new Map(),
      waiting: new Map(),
      breakoutRooms: [],
      breakoutOpen: false,
      breakoutEndsAt: null,
      whiteboard: savedWhiteboard,
      polls: [],
      captions: [],
      isLocked: meeting?.isLocked ?? false,
      waitingRoomEnabled: meeting?.waitingRoomEnabled ?? true,
      scaleMode: meeting?.scaleMode ?? 'standard',
      audioFirstMode: meeting?.audioFirstMode ?? false,
      allowParticipantUnmute: meeting?.allowParticipantUnmute ?? true,
      allowParticipantVideo: meeting?.allowParticipantVideo ?? true,
      allowParticipantScreenShare: meeting?.allowParticipantScreenShare ?? true,
      allowParticipantChat: meeting?.allowParticipantChat ?? true,
      allowParticipantWhiteboard: meeting?.allowParticipantWhiteboard ?? true,
      isRecording: false,
      recordingStartedBy: null,
    };
    rooms.set(code, state);
  }
  return state;
}

function sendToSocket(ws: WebSocket, type: string, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type, payload }));
  }
}

function broadcastRoom(
  code: string,
  type: string,
  payload: unknown,
  excludeSocketId?: string
): void {
  for (const meta of clients.values()) {
    if (
      meta.meetingCode === code &&
      !meta.inWaitingRoom &&
      meta.socketId !== excludeSocketId
    ) {
      sendToSocket(meta.ws, type, payload);
    }
  }
}

function broadcastHosts(code: string, type: string, payload: unknown): void {
  const room = rooms.get(code);
  if (!room) return;
  for (const [socketId, participant] of room.participants.entries()) {
    if (participant.role === 'host' || participant.role === 'cohost') {
      const meta = clients.get(socketId);
      if (meta) sendToSocket(meta.ws, type, payload);
    }
  }
}

function serializeRoomSnapshot(room: RoomState) {
  return {
    code: room.code,
    participants: Array.from(room.participants.values()),
    waiting: Array.from(room.waiting.values()),
    breakoutRooms: room.breakoutRooms,
    breakoutOpen: room.breakoutOpen,
    breakoutEndsAt: room.breakoutEndsAt,
    whiteboard: room.whiteboard,
    polls: room.polls,
    captions: room.captions.slice(-40),
    chat: getChatHistory(room.code),
    isLocked: room.isLocked,
    waitingRoomEnabled: room.waitingRoomEnabled,
    scaleMode: room.scaleMode,
    audioFirstMode: room.audioFirstMode,
    allowParticipantUnmute: room.allowParticipantUnmute,
    allowParticipantVideo: room.allowParticipantVideo,
    allowParticipantScreenShare: room.allowParticipantScreenShare,
    allowParticipantChat: room.allowParticipantChat,
    allowParticipantWhiteboard: room.allowParticipantWhiteboard,
    isRecording: room.isRecording,
    recordingStartedBy: room.recordingStartedBy,
  };
}

function isHostOrCoHost(room: RoomState, socketId: string): boolean {
  const p = room.participants.get(socketId);
  return p?.role === 'host' || p?.role === 'cohost';
}

export function getRoomCaptions(code: string): LiveCaptionEntry[] {
  return rooms.get(code)?.captions || [];
}

export function getRoomPolls(code: string): MeetingPoll[] {
  return rooms.get(code)?.polls || [];
}

export function getRoomRoleForUser(code: string, userId: string): MeetingRole | null {
  const room = rooms.get(code);
  if (!room) return null;
  for (const p of room.participants.values()) {
    if (p.userId === userId) return p.role;
  }
  return null;
}

export function forceEndMeetingRoom(code: string): void {
  const room = rooms.get(code);
  if (!room) return;
  broadcastRoom(code, 'meeting:ended', { reason: 'Ended by host or workspace administrator' });
  for (const waitingUser of room.waiting.values()) {
    const meta = clients.get(waitingUser.socketId);
    if (meta) {
      sendToSocket(meta.ws, 'meeting:ended', { reason: 'Meeting has ended' });
      meta.meetingCode = null;
    }
  }
  for (const [socketId, p] of room.participants.entries()) {
    recordParticipantLeave(code, p.userId);
    const meta = clients.get(socketId);
    if (meta) meta.meetingCode = null;
  }
  rooms.delete(code);
  void liveKitDeleteRoom(code);
  updateMeeting(code, { status: 'ended', endedAt: new Date().toISOString() });
}

export function getActiveRoomCount(): number {
  let count = 0;
  for (const room of rooms.values()) {
    if (room.participants.size > 0) count++;
  }
  return count;
}

export function getActiveRoomStats(): Array<{
  code: string;
  participantCount: number;
  waitingCount: number;
  isRecording: boolean;
  scaleMode: MeetingScaleMode;
}> {
  return Array.from(rooms.values())
    .filter((r) => r.participants.size > 0 || r.waiting.size > 0)
    .map((r) => ({
      code: r.code,
      participantCount: r.participants.size,
      waitingCount: r.waiting.size,
      isRecording: r.isRecording,
      scaleMode: r.scaleMode,
    }));
}

export function attachWebSocketServer(server: HttpServer): void {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    const socketId = crypto.randomUUID();
    const meta: SocketMeta = {
      socketId,
      ws,
      meetingCode: null,
      userId: '',
      inWaitingRoom: false,
    };
    clients.set(socketId, meta);
    sendToSocket(ws, 'ws:connected', { socketId });

    ws.on('message', async (raw) => {
      let parsed: { type: string; payload?: Record<string, unknown> };
      try {
        parsed = JSON.parse(String(raw));
      } catch {
        return;
      }

      const { type, payload = {} } = parsed;

      if (type === 'room:join') {
        const token = typeof payload.token === 'string' ? payload.token : '';
        const authUser = await resolveUserFromToken(token);
        if (!authUser) {
          sendToSocket(ws, 'room:error', {
            message: 'Authentication session expired. Please sign in again.',
          });
          return;
        }

        const code = String(payload.meetingCode || '').trim();
        const meeting = getMeetingByCode(code);
        if (!meeting) {
          sendToSocket(ws, 'room:error', { message: 'Meeting not found.' });
          return;
        }
        if (meeting.status === 'ended') {
          sendToSocket(ws, 'room:error', { message: 'This meeting has already ended.' });
          return;
        }

        const passcode = typeof payload.passcode === 'string' ? payload.passcode : undefined;
        const isHost = meeting.hostId === authUser.id || authUser.role === 'admin';
        if (!isHost && !verifyMeetingPasscode(meeting, passcode)) {
          sendToSocket(ws, 'room:error', { message: 'Incorrect meeting passcode.' });
          return;
        }

        const room = await getOrCreateRoomState(code);
        const isMuted = Boolean(payload.isMuted);
        const isCameraOff = Boolean(payload.isCameraOff);

        const isOwner = meeting.hostId === authUser.id || room.participants.size === 0;
        if (room.isLocked && !isOwner) {
          sendToSocket(ws, 'room:error', {
            message: 'This meeting has been locked by the host.',
          });
          return;
        }

        meta.meetingCode = code;
        meta.userId = authUser.id;

        const hasActiveHost = Array.from(room.participants.values()).some((p) => p.role === 'host');
        const shouldWait = room.waitingRoomEnabled && !isOwner && hasActiveHost;

        if (shouldWait) {
          meta.inWaitingRoom = true;
          const waitingEntry: WaitingParticipant = {
            socketId,
            userId: authUser.id,
            name: authUser.fullName,
            avatarUrl: authUser.avatarUrl,
            requestedAt: new Date().toISOString(),
          };
          room.waiting.set(socketId, waitingEntry);
          sendToSocket(ws, 'room:waiting', {
            meetingCode: code,
            title: meeting.title,
          });
          broadcastHosts(code, 'waiting:updated', { waiting: Array.from(room.waiting.values()) });
          return;
        }

        meta.inWaitingRoom = false;
        // Auto-promote scale mode when > 25 active participants or explicitly configured
        if (room.participants.size >= 25 && room.scaleMode !== 'large') {
          room.scaleMode = 'large';
          room.audioFirstMode = true;
          updateMeeting(code, { scaleMode: 'large', audioFirstMode: true });
        }

        const role: MeetingRole = isOwner
          ? 'host'
          : room.scaleMode === 'large'
            ? 'audience'
            : 'participant';

        const forceAudioOnly = role === 'audience' || room.audioFirstMode;

        const participant: RoomParticipant = {
          socketId,
          userId: authUser.id,
          name: authUser.fullName,
          avatarUrl: authUser.avatarUrl,
          role,
          isMuted: role === 'audience' ? true : isMuted,
          isCameraOff: forceAudioOnly ? true : isCameraOff,
          isScreenSharing: false,
          isHandRaised: false,
          breakoutRoomId: null,
          joinedAt: new Date().toISOString(),
        };

        room.participants.set(socketId, participant);
        const currentPeak = Math.max(meeting.peakParticipants || 0, room.participants.size);
        updateMeeting(code, {
          status: 'live',
          startedAt: meeting.startedAt || new Date().toISOString(),
          peakParticipants: currentPeak,
        });
        recordParticipantJoin({
          meetingCode: code,
          userId: authUser.id,
          displayName: authUser.fullName,
          role,
        });

        sendToSocket(ws, 'room:joined', {
          selfSocketId: socketId,
          snapshot: serializeRoomSnapshot(room),
        });
        broadcastRoom(code, 'participant:joined', { participant }, socketId);
        return;
      }

      if (!meta.meetingCode) return;
      const room = rooms.get(meta.meetingCode);
      if (!room) return;

      if (type === 'participant:update') {
        const p = room.participants.get(socketId);
        if (!p) return;
        const privileged = isHostOrCoHost(room, socketId);
        const isAudience = p.role === 'audience';

        if (typeof payload.isMuted === 'boolean') {
          if (!payload.isMuted && (isAudience || (!room.allowParticipantUnmute && !privileged))) {
            sendToSocket(ws, 'room:notice', {
              message: isAudience
                ? 'Audience members cannot unmute until promoted to speaker by the host.'
                : 'Host has disabled participant unmuting.',
            });
            return;
          }
          p.isMuted = payload.isMuted;
        }
        if (typeof payload.isCameraOff === 'boolean') {
          if (!payload.isCameraOff && (isAudience || (!room.allowParticipantVideo && !privileged))) {
            sendToSocket(ws, 'room:notice', {
              message: isAudience
                ? 'Audience members must be promoted to speaker to enable video.'
                : 'Host has disabled participant cameras.',
            });
            return;
          }
          p.isCameraOff = payload.isCameraOff;
        }
        if (typeof payload.isScreenSharing === 'boolean') {
          if (payload.isScreenSharing && (isAudience || (!room.allowParticipantScreenShare && !privileged))) {
            sendToSocket(ws, 'room:notice', {
              message: 'Screen sharing is restricted to hosts and speakers.',
            });
            return;
          }
          p.isScreenSharing = payload.isScreenSharing;
        }
        if (typeof payload.isHandRaised === 'boolean') p.isHandRaised = payload.isHandRaised;

        broadcastRoom(room.code, 'participant:updated', { participant: p });
        return;
      }

      if (type === 'participant:breakout-switch') {
        const p = room.participants.get(socketId);
        if (!p || !room.breakoutOpen) return;
        const targetRoomId = typeof payload.breakoutRoomId === 'string' ? payload.breakoutRoomId : null;
        if (targetRoomId && !room.breakoutRooms.some((br) => br.id === targetRoomId)) return;
        p.breakoutRoomId = targetRoomId;
        broadcastRoom(room.code, 'participant:updated', { participant: p });
        return;
      }

      if (type === 'reaction:send') {
        const p = room.participants.get(socketId);
        if (!p) return;
        const emoji = String(payload.emoji || '👍').slice(0, 8);
        broadcastRoom(room.code, 'reaction:received', {
          id: crypto.randomUUID(),
          emoji,
          senderId: p.userId,
          senderName: p.name,
        });
        return;
      }

      if (type === 'chat:send') {
        const p = room.participants.get(socketId);
        if (!p) return;
        if (!room.allowParticipantChat && !isHostOrCoHost(room, socketId)) {
          sendToSocket(ws, 'room:notice', { message: 'Chat is restricted to hosts.' });
          return;
        }
        const content = String(payload.content || '').trim().slice(0, 2000);
        const attachment = payload.attachment as MeetingFileAttachment | undefined;
        if (!content && !attachment) return;

        const recipientId = String(payload.recipientId || 'everyone');
        const recipientName = String(payload.recipientName || 'Everyone');

        const msg: ChatMessage = {
          id: crypto.randomUUID(),
          meetingCode: room.code,
          senderId: p.userId,
          senderName: p.name,
          senderAvatar: p.avatarUrl,
          recipientId,
          recipientName,
          content: content || (attachment ? `Shared file: ${attachment.name}` : ''),
          attachment,
          createdAt: new Date().toISOString(),
        };

        if (recipientId === 'everyone') {
          addChatMessage(msg);
          broadcastRoom(room.code, 'chat:message', msg);
        } else {
          sendToSocket(ws, 'chat:message', msg);
          for (const [targetSocketId, targetParticipant] of room.participants.entries()) {
            if (targetParticipant.userId === recipientId && targetSocketId !== socketId) {
              const targetMeta = clients.get(targetSocketId);
              if (targetMeta) sendToSocket(targetMeta.ws, 'chat:message', msg);
            }
          }
        }
        return;
      }

      if (type === 'caption:send') {
        const p = room.participants.get(socketId);
        if (!p || p.isMuted) return;
        const text = String(payload.text || '').trim().slice(0, 500);
        if (!text) return;
        const entry: LiveCaptionEntry = {
          id: String(payload.id || crypto.randomUUID()),
          speakerId: p.userId,
          speakerName: p.name,
          text,
          language: typeof payload.language === 'string' ? payload.language : 'en-US',
          isFinal: Boolean(payload.isFinal),
          timestamp: new Date().toISOString(),
        };
        if (entry.isFinal) {
          room.captions.push(entry);
          if (room.captions.length > 400) room.captions.shift();
        }
        broadcastRoom(room.code, 'caption:received', entry);
        return;
      }

      if (type === 'poll:vote') {
        const p = room.participants.get(socketId);
        if (!p) return;
        const pollId = String(payload.pollId || '');
        const optionId = String(payload.optionId || '');
        const poll = room.polls.find((item) => item.id === pollId);
        if (!poll || poll.isClosed) return;
        if (poll.votedUserIds.includes(p.userId)) return;
        const opt = poll.options.find((o) => o.id === optionId);
        if (!opt) return;
        opt.votes += 1;
        poll.votedUserIds.push(p.userId);
        persistPollToSupabase(poll);
        persistPollVoteToSupabase(poll.id, p.userId, opt.id);
        broadcastRoom(room.code, 'polls:sync', { polls: room.polls });
        return;
      }

      if (type === 'whiteboard:add') {
        if (!room.allowParticipantWhiteboard && !isHostOrCoHost(room, socketId)) {
          sendToSocket(ws, 'room:notice', {
            message: 'Whiteboard editing is currently restricted to hosts.',
          });
          return;
        }
        const element = payload.element as WhiteboardElement | undefined;
        if (!element || !element.id) return;
        if (!room.whiteboard.some((e) => e.id === element.id)) {
          room.whiteboard.push(element);
          broadcastRoom(room.code, 'whiteboard:added', { element }, socketId);
        }
        return;
      }

      if (type === 'whiteboard:undo') {
        if (!room.allowParticipantWhiteboard && !isHostOrCoHost(room, socketId)) return;
        const removed = room.whiteboard.pop();
        if (removed) {
          broadcastRoom(room.code, 'whiteboard:sync', { whiteboard: room.whiteboard });
        }
        return;
      }

      if (type === 'whiteboard:clear') {
        if (!room.allowParticipantWhiteboard && !isHostOrCoHost(room, socketId)) return;
        room.whiteboard = [];
        void saveWhiteboardSession(room.code, [], meta.userId);
        broadcastRoom(room.code, 'whiteboard:sync', { whiteboard: [] });
        return;
      }

      if (type === 'whiteboard:save') {
        if (!room.allowParticipantWhiteboard && !isHostOrCoHost(room, socketId)) return;
        void saveWhiteboardSession(room.code, room.whiteboard, meta.userId);
        sendToSocket(ws, 'room:notice', { message: 'Whiteboard snapshot saved to workspace.' });
        return;
      }

      // WebRTC P2P signaling for mesh fallback
      if (type === 'rtc:signal') {
        const targetSocketId = String(payload.targetSocketId || '');
        const targetMeta = clients.get(targetSocketId);
        if (targetMeta && targetMeta.meetingCode === room.code) {
          sendToSocket(targetMeta.ws, 'rtc:signal', {
            fromSocketId: socketId,
            signal: payload.signal,
          });
        }
        return;
      }

      // Host / Co-Host only controls
      if (!isHostOrCoHost(room, socketId)) return;

      if (type === 'poll:create') {
        const self = room.participants.get(socketId);
        const question = String(payload.question || '').trim().slice(0, 200);
        const rawOptions = Array.isArray(payload.options) ? payload.options : [];
        const options = rawOptions
          .map((o) => String(o || '').trim().slice(0, 100))
          .filter(Boolean)
          .slice(0, 6);
        if (!question || options.length < 2) return;

        const poll: MeetingPoll = {
          id: crypto.randomUUID(),
          meetingCode: room.code,
          question,
          options: options.map((label, idx) => ({ id: `opt-${idx + 1}`, label, votes: 0 })),
          votedUserIds: [],
          isClosed: false,
          createdBy: self?.name || 'Host',
          createdAt: new Date().toISOString(),
        };
        room.polls.unshift(poll);
        persistPollToSupabase(poll);
        broadcastRoom(room.code, 'polls:sync', { polls: room.polls });
        return;
      }

      if (type === 'poll:close') {
        const poll = room.polls.find((item) => item.id === String(payload.pollId || ''));
        if (poll) {
          poll.isClosed = true;
          persistPollToSupabase(poll);
          broadcastRoom(room.code, 'polls:sync', { polls: room.polls });
        }
        return;
      }

      if (type === 'host:mute-all') {
        const allowUnmute = typeof payload.allowUnmute === 'boolean' ? payload.allowUnmute : true;
        room.allowParticipantUnmute = allowUnmute;
        for (const p of room.participants.values()) {
          if (p.socketId !== socketId && p.role !== 'host') {
            p.isMuted = true;
          }
        }
        void liveKitMuteAll(room.code, meta.userId);
        broadcastRoom(room.code, 'room:mute-all', {
          allowParticipantUnmute: allowUnmute,
          participants: Array.from(room.participants.values()),
        });
        return;
      }

      if (type === 'host:mute-user') {
        const targetSocketId = String(payload.targetSocketId || '');
        const target = room.participants.get(targetSocketId);
        if (target) {
          target.isMuted = true;
          broadcastRoom(room.code, 'participant:updated', { participant: target });
          const targetMeta = clients.get(targetSocketId);
          if (targetMeta) sendToSocket(targetMeta.ws, 'host:force-mute', {});
        }
        return;
      }

      if (type === 'host:disable-video') {
        const targetSocketId = String(payload.targetSocketId || '');
        const target = room.participants.get(targetSocketId);
        if (target) {
          target.isCameraOff = true;
          void liveKitDisableVideoTrack(room.code, target.userId);
          broadcastRoom(room.code, 'participant:updated', { participant: target });
          const targetMeta = clients.get(targetSocketId);
          if (targetMeta) sendToSocket(targetMeta.ws, 'host:force-video-off', {});
        }
        return;
      }

      if (type === 'host:set-role') {
        const targetSocketId = String(payload.targetSocketId || '');
        const rawRole = String(payload.role || 'participant');
        const newRole: MeetingRole =
          rawRole === 'cohost' || rawRole === 'speaker' || rawRole === 'audience'
            ? rawRole
            : 'participant';

        const target = room.participants.get(targetSocketId);
        if (target && target.role !== 'host') {
          target.role = newRole;
          const canPublish =
            newRole === 'cohost' ||
            newRole === 'speaker' ||
            (newRole === 'participant' && room.scaleMode !== 'large');

          if (!canPublish) {
            target.isMuted = true;
            target.isCameraOff = true;
            target.isScreenSharing = false;
            const targetMeta = clients.get(targetSocketId);
            if (targetMeta) {
              sendToSocket(targetMeta.ws, 'host:force-mute', {});
              sendToSocket(targetMeta.ws, 'host:force-video-off', {});
            }
          }
          void liveKitSetParticipantPublishPermission(room.code, target.userId, canPublish);
          broadcastRoom(room.code, 'participant:updated', { participant: target });
          const targetMeta = clients.get(targetSocketId);
          if (targetMeta) {
            sendToSocket(targetMeta.ws, 'room:notice', {
              message: `Your role was updated to ${newRole}.`,
            });
          }
        }
        return;
      }

      if (type === 'host:kick') {
        const targetSocketId = String(payload.targetSocketId || '');
        const target = room.participants.get(targetSocketId);
        const targetMeta = clients.get(targetSocketId);
        if (target && target.role !== 'host' && targetMeta) {
          room.participants.delete(targetSocketId);
          recordParticipantLeave(room.code, target.userId);
          void liveKitRemoveParticipant(room.code, target.userId);
          sendToSocket(targetMeta.ws, 'host:kicked', { reason: 'Removed by meeting host' });
          targetMeta.meetingCode = null;
          broadcastRoom(room.code, 'participant:left', { socketId: targetSocketId });
        }
        return;
      }

      if (type === 'host:waiting-action') {
        const targetSocketId = String(payload.targetSocketId || '');
        const admit = Boolean(payload.admit);
        const waitingUser = room.waiting.get(targetSocketId);
        const targetMeta = clients.get(targetSocketId);
        if (!waitingUser || !targetMeta) return;
        room.waiting.delete(targetSocketId);

        if (!admit) {
          sendToSocket(targetMeta.ws, 'room:denied', {
            message: 'Host declined entry from the waiting room.',
          });
          targetMeta.meetingCode = null;
        } else {
          targetMeta.inWaitingRoom = false;
          const role: MeetingRole = room.scaleMode === 'large' ? 'audience' : 'participant';
          const forceAudioOnly = role === 'audience' || room.audioFirstMode;
          const participant: RoomParticipant = {
            socketId: targetSocketId,
            userId: waitingUser.userId,
            name: waitingUser.name,
            avatarUrl: waitingUser.avatarUrl,
            role,
            isMuted: role === 'audience',
            isCameraOff: forceAudioOnly,
            isScreenSharing: false,
            isHandRaised: false,
            breakoutRoomId: null,
            joinedAt: new Date().toISOString(),
          };
          room.participants.set(targetSocketId, participant);
          recordParticipantJoin({
            meetingCode: room.code,
            userId: waitingUser.userId,
            displayName: waitingUser.name,
            role,
          });
          sendToSocket(targetMeta.ws, 'room:joined', {
            selfSocketId: targetSocketId,
            snapshot: serializeRoomSnapshot(room),
          });
          broadcastRoom(room.code, 'participant:joined', { participant }, targetSocketId);
        }
        broadcastHosts(room.code, 'waiting:updated', { waiting: Array.from(room.waiting.values()) });
        return;
      }

      if (type === 'host:settings') {
        if (typeof payload.isLocked === 'boolean') room.isLocked = payload.isLocked;
        if (typeof payload.waitingRoomEnabled === 'boolean')
          room.waitingRoomEnabled = payload.waitingRoomEnabled;
        if (payload.scaleMode === 'standard' || payload.scaleMode === 'large')
          room.scaleMode = payload.scaleMode;
        if (typeof payload.audioFirstMode === 'boolean')
          room.audioFirstMode = payload.audioFirstMode;
        if (typeof payload.allowParticipantUnmute === 'boolean')
          room.allowParticipantUnmute = payload.allowParticipantUnmute;
        if (typeof payload.allowParticipantVideo === 'boolean') {
          room.allowParticipantVideo = payload.allowParticipantVideo;
          if (!payload.allowParticipantVideo) {
            for (const p of room.participants.values()) {
              if (p.role !== 'host' && p.role !== 'cohost') {
                p.isCameraOff = true;
                void liveKitDisableVideoTrack(room.code, p.userId);
              }
            }
          }
        }
        if (typeof payload.allowParticipantScreenShare === 'boolean')
          room.allowParticipantScreenShare = payload.allowParticipantScreenShare;
        if (typeof payload.allowParticipantChat === 'boolean')
          room.allowParticipantChat = payload.allowParticipantChat;
        if (typeof payload.allowParticipantWhiteboard === 'boolean')
          room.allowParticipantWhiteboard = payload.allowParticipantWhiteboard;

        updateMeeting(room.code, {
          isLocked: room.isLocked,
          waitingRoomEnabled: room.waitingRoomEnabled,
          scaleMode: room.scaleMode,
          audioFirstMode: room.audioFirstMode,
          allowParticipantUnmute: room.allowParticipantUnmute,
          allowParticipantVideo: room.allowParticipantVideo,
          allowParticipantScreenShare: room.allowParticipantScreenShare,
          allowParticipantChat: room.allowParticipantChat,
          allowParticipantWhiteboard: room.allowParticipantWhiteboard,
        });
        broadcastRoom(room.code, 'room:settings-updated', {
          isLocked: room.isLocked,
          waitingRoomEnabled: room.waitingRoomEnabled,
          scaleMode: room.scaleMode,
          audioFirstMode: room.audioFirstMode,
          allowParticipantUnmute: room.allowParticipantUnmute,
          allowParticipantVideo: room.allowParticipantVideo,
          allowParticipantScreenShare: room.allowParticipantScreenShare,
          allowParticipantChat: room.allowParticipantChat,
          allowParticipantWhiteboard: room.allowParticipantWhiteboard,
          participants: Array.from(room.participants.values()),
        });
        return;
      }

      if (type === 'host:announcement') {
        const message = String(payload.message || '').trim().slice(0, 300);
        if (message) {
          broadcastRoom(room.code, 'room:announcement', {
            id: crypto.randomUUID(),
            message,
            senderName: room.participants.get(socketId)?.name || 'Host',
          });
        }
        return;
      }

      if (type === 'host:recording-state') {
        const self = room.participants.get(socketId);
        room.isRecording = Boolean(payload.isRecording);
        room.recordingStartedBy = room.isRecording ? self?.name || 'Host' : null;
        broadcastRoom(room.code, 'room:recording-updated', {
          isRecording: room.isRecording,
          recordingStartedBy: room.recordingStartedBy,
        });
        return;
      }

      if (type === 'host:breakout-configure') {
        const roomsPayload = Array.isArray(payload.rooms) ? (payload.rooms as BreakoutRoom[]) : [];
        const open = Boolean(payload.open);
        const durationMinutes = Number(payload.durationMinutes) || 15;
        room.breakoutRooms = roomsPayload;
        room.breakoutOpen = open;
        room.breakoutEndsAt = open ? Date.now() + durationMinutes * 60 * 1000 : null;

        for (const p of room.participants.values()) {
          if (!open) {
            p.breakoutRoomId = null;
          } else {
            const assigned = room.breakoutRooms.find((br) => br.assignedUserIds.includes(p.userId));
            p.breakoutRoomId = assigned ? assigned.id : null;
          }
        }

        persistBreakoutRoomsToSupabase(
          room.code,
          room.breakoutRooms,
          room.breakoutOpen,
          room.breakoutEndsAt
        );
        broadcastRoom(room.code, 'breakout:updated', {
          breakoutRooms: room.breakoutRooms,
          breakoutOpen: room.breakoutOpen,
          breakoutEndsAt: room.breakoutEndsAt,
          participants: Array.from(room.participants.values()),
        });
        return;
      }

      if (type === 'host:breakout-broadcast') {
        const message = String(payload.message || '').trim().slice(0, 400);
        if (message) {
          broadcastRoom(room.code, 'breakout:announcement', { message });
        }
        return;
      }

      if (type === 'host:end-meeting') {
        forceEndMeetingRoom(room.code);
      }
    });

    ws.on('close', () => {
      clients.delete(socketId);
      if (!meta.meetingCode) return;
      const room = rooms.get(meta.meetingCode);
      if (!room) return;

      if (room.waiting.has(socketId)) {
        room.waiting.delete(socketId);
        broadcastHosts(room.code, 'waiting:updated', { waiting: Array.from(room.waiting.values()) });
      }

      const leaving = room.participants.get(socketId);
      if (leaving) {
        room.participants.delete(socketId);
        recordParticipantLeave(room.code, leaving.userId);
        broadcastRoom(room.code, 'participant:left', { socketId });
      }

      if (room.participants.size === 0 && room.waiting.size === 0) {
        const m = getMeetingByCode(room.code);
        if (m && m.status === 'live') {
          updateMeeting(room.code, { status: 'ended', endedAt: new Date().toISOString() });
        }
        rooms.delete(room.code);
      }
    });
  });
}

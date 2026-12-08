import {
  AccessToken,
  EgressClient,
  EncodedFileOutput,
  EncodedFileType,
  RoomServiceClient,
  S3Upload,
} from 'livekit-server-sdk';
import type { MeetingRole, MeetingScaleMode } from './types.ts';

const LIVEKIT_URL = process.env.LIVEKIT_URL || '';
const LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY || '';
const LIVEKIT_API_SECRET = process.env.LIVEKIT_API_SECRET || '';

const EGRESS_S3_BUCKET = process.env.LIVEKIT_EGRESS_S3_BUCKET || '';
const EGRESS_S3_ACCESS_KEY = process.env.LIVEKIT_EGRESS_S3_ACCESS_KEY || '';
const EGRESS_S3_SECRET = process.env.LIVEKIT_EGRESS_S3_SECRET || '';
const EGRESS_S3_REGION = process.env.LIVEKIT_EGRESS_S3_REGION || 'us-east-1';
const EGRESS_S3_ENDPOINT = process.env.LIVEKIT_EGRESS_S3_ENDPOINT || '';

export const isLiveKitConfigured = Boolean(LIVEKIT_URL && LIVEKIT_API_KEY && LIVEKIT_API_SECRET);
export const isLiveKitEgressConfigured = Boolean(
  isLiveKitConfigured && EGRESS_S3_BUCKET && EGRESS_S3_ACCESS_KEY && EGRESS_S3_SECRET
);

let roomService: RoomServiceClient | null = null;
let egressClient: EgressClient | null = null;

function getLiveKitHttpUrl(): string {
  return LIVEKIT_URL.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:');
}

function getRoomService(): RoomServiceClient | null {
  if (!isLiveKitConfigured) return null;
  if (!roomService) {
    roomService = new RoomServiceClient(getLiveKitHttpUrl(), LIVEKIT_API_KEY, LIVEKIT_API_SECRET);
  }
  return roomService;
}

function getEgressClient(): EgressClient | null {
  if (!isLiveKitConfigured) return null;
  if (!egressClient) {
    egressClient = new EgressClient(getLiveKitHttpUrl(), LIVEKIT_API_KEY, LIVEKIT_API_SECRET);
  }
  return egressClient;
}

export async function createLiveKitParticipantToken(params: {
  roomName: string;
  participantIdentity: string;
  participantName: string;
  avatarUrl?: string;
  role: MeetingRole;
  scaleMode?: MeetingScaleMode;
}): Promise<{
  token: string;
  serverUrl: string;
  canPublish: boolean;
  expiresInSeconds: number;
} | null> {
  if (!isLiveKitConfigured) return null;

  const isHostOrCoHost = params.role === 'host' || params.role === 'cohost';
  const canPublish =
    isHostOrCoHost ||
    params.role === 'speaker' ||
    (params.role === 'participant' && params.scaleMode !== 'large');

  const at = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, {
    identity: params.participantIdentity,
    name: params.participantName,
    metadata: JSON.stringify({
      avatarUrl: params.avatarUrl || '',
      role: params.role,
    }),
    // Short-lived 15 minute access token (auto-refreshed by connected clients)
    ttl: '15m',
  });

  at.addGrant({
    roomJoin: true,
    room: params.roomName,
    canPublish,
    canSubscribe: true,
    canPublishData: true,
    roomAdmin: isHostOrCoHost,
  });

  const token = await at.toJwt();
  return {
    token,
    serverUrl: LIVEKIT_URL,
    canPublish,
    expiresInSeconds: 15 * 60,
  };
}

export async function liveKitSetParticipantPublishPermission(
  roomName: string,
  identity: string,
  canPublish: boolean
): Promise<void> {
  const svc = getRoomService();
  if (!svc) return;
  try {
    await svc.updateParticipant(roomName, identity, undefined, {
      canPublish,
      canSubscribe: true,
      canPublishData: true,
    });
  } catch {
    // Non-fatal if participant is connected over WebRTC fallback
  }
}

export async function liveKitMuteAll(roomName: string, exceptIdentity?: string): Promise<void> {
  const svc = getRoomService();
  if (!svc) return;
  try {
    const participants = await svc.listParticipants(roomName);
    await Promise.all(
      participants
        .filter((p) => p.identity !== exceptIdentity)
        .flatMap((p) =>
          p.tracks
            .filter((t) => t.source === 2 || t.type === 0)
            .map((t) =>
              svc.mutePublishedTrack(roomName, p.identity, t.sid, true).catch(() => undefined)
            )
        )
    );
  } catch {
    // Non-fatal if room not active on LiveKit SFU yet
  }
}

export async function liveKitDisableVideoTrack(roomName: string, identity: string): Promise<void> {
  const svc = getRoomService();
  if (!svc) return;
  try {
    const participant = await svc.getParticipant(roomName, identity);
    await Promise.all(
      participant.tracks
        .filter((t) => t.type === 1)
        .map((t) => svc.mutePublishedTrack(roomName, identity, t.sid, true).catch(() => undefined))
    );
  } catch {
    // Non-fatal
  }
}

export async function liveKitRemoveParticipant(roomName: string, identity: string): Promise<void> {
  const svc = getRoomService();
  if (!svc) return;
  try {
    await svc.removeParticipant(roomName, identity);
  } catch {
    // Non-fatal
  }
}

export async function liveKitDeleteRoom(roomName: string): Promise<void> {
  const svc = getRoomService();
  if (!svc) return;
  try {
    await svc.deleteRoom(roomName);
  } catch {
    // Non-fatal if room was already closed
  }
}

export async function startLiveKitRoomCompositeEgress(
  roomName: string
): Promise<{ egressId: string; filepath: string } | { error: string }> {
  if (!isLiveKitEgressConfigured) {
    return {
      error:
        'LiveKit Egress S3 credentials (LIVEKIT_EGRESS_S3_BUCKET, LIVEKIT_EGRESS_S3_ACCESS_KEY, LIVEKIT_EGRESS_S3_SECRET) are not configured.',
    };
  }
  const client = getEgressClient();
  if (!client) return { error: 'LiveKit is not configured.' };

  const filepath = `recordings/${roomName}/${Date.now()}.mp4`;
  try {
    const s3 = new S3Upload({
      accessKey: EGRESS_S3_ACCESS_KEY,
      secret: EGRESS_S3_SECRET,
      region: EGRESS_S3_REGION,
      bucket: EGRESS_S3_BUCKET,
      ...(EGRESS_S3_ENDPOINT ? { endpoint: EGRESS_S3_ENDPOINT, forcePathStyle: true } : {}),
    });
    const output = new EncodedFileOutput({
      fileType: EncodedFileType.MP4,
      filepath,
      output: { case: 's3', value: s3 },
    });
    const info = await client.startRoomCompositeEgress(roomName, output, { layout: 'grid' });
    return { egressId: info.egressId, filepath };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : 'Unable to start LiveKit Egress recording.',
    };
  }
}

export async function stopLiveKitEgress(egressId: string): Promise<{ ok: boolean; error?: string }> {
  const client = getEgressClient();
  if (!client) return { ok: false, error: 'LiveKit is not configured.' };
  try {
    await client.stopEgress(egressId);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to stop LiveKit Egress recording.',
    };
  }
}

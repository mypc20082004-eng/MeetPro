import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ConnectionQuality,
  Room,
  RoomEvent,
  Track,
  VideoPresets,
  type RemoteParticipant,
  type RemoteTrack,
} from 'livekit-client';
import {
  AlertCircle,
  BarChart3,
  Captions,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleDot,
  Copy,
  Hand,
  Headphones,
  LayoutGrid,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  PenTool,
  PhoneOff,
  Pin,
  PinOff,
  Radio,
  Shield,
  Smile,
  Sparkles,
  Users,
  Video,
  VideoOff,
  WifiOff,
} from 'lucide-react';
import { api, getAuthToken } from '../../lib/api';
import { createAudioLevelMonitor } from '../../lib/audioAnalyzer';
import { subscribeMeetingRealtime } from '../../lib/supabase';
import {
  createVirtualBackgroundPipeline,
  type ProcessedVideoPipeline,
} from '../../lib/virtualBackground';
import {
  VIRTUAL_BACKGROUNDS,
  type BreakoutRoom,
  type ChatMessage,
  type FloatingReaction,
  type LiveCaptionEntry,
  type MeetingFileAttachment,
  type MeetingPoll,
  type MeetingRecord,
  type MeetingScaleMode,
  type RecordingRecord,
  type RoomParticipant,
  type UserProfile,
  type VirtualBgId,
  type WaitingParticipant,
  type WhiteboardElement,
} from '../../types';
import { BreakoutRoomsPanel } from './BreakoutRoomsPanel';
import { ChatPanel } from './ChatPanel';
import { ParticipantsPanel } from './ParticipantsPanel';
import { PollsPanel } from './PollsPanel';
import { WhiteboardOverlay } from './WhiteboardOverlay';

interface MeetingRoomProps {
  meeting: MeetingRecord;
  user: UserProfile;
  initialMuted: boolean;
  initialCameraOff: boolean;
  initialVirtualBg: VirtualBgId;
  initialScreenShare?: boolean;
  selectedAudioDeviceId?: string;
  selectedVideoDeviceId?: string;
  selectedSpeakerDeviceId?: string;
  livekitEgressConfigured?: boolean;
  passcode?: string;
  onLeave: () => void;
  onRecordingSaved: (recording: RecordingRecord) => void;
  onNotify?: (title: string, description?: string, variant?: 'success' | 'error' | 'info') => void;
}

type SidePanel = 'none' | 'participants' | 'chat' | 'breakout' | 'polls';
type NetQuality = 'excellent' | 'good' | 'fair' | 'poor';

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>; resultIndex: number }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const REACTION_EMOJIS = ['👍', '👏', '❤️', '😂', '🎉', '🙌'];
const GALLERY_PAGE_SIZE = 9;

function formatElapsed(sec: number): string {
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function ConnectionSignalBars({ quality }: { quality: NetQuality }) {
  const activeBars = quality === 'excellent' ? 3 : quality === 'good' ? 3 : quality === 'fair' ? 2 : 1;
  const barColor =
    quality === 'excellent' || quality === 'good'
      ? 'bg-emerald-400'
      : quality === 'fair'
        ? 'bg-amber-400'
        : 'bg-red-400';

  return (
    <span className="inline-flex items-end gap-0.5 h-3" aria-hidden="true">
      {[1, 2, 3].map((bar) => (
        <span
          key={bar}
          className={`w-0.5 rounded-xs transition-colors ${
            bar === 1 ? 'h-1.5' : bar === 2 ? 'h-2.5' : 'h-3'
          } ${bar <= activeBars ? barColor : 'bg-slate-600'}`}
        />
      ))}
    </span>
  );
}

const VideoStreamTile = memo(function VideoStreamTile({
  stream,
  participant,
  isLocal,
  isPinned,
  isSpeaking,
  isSpeakingSpotlight,
  audioFirstMode,
  speakerDeviceId,
  onTogglePin,
}: {
  stream: MediaStream | null;
  participant: RoomParticipant;
  isLocal: boolean;
  isPinned?: boolean;
  isSpeaking?: boolean;
  isSpeakingSpotlight?: boolean;
  audioFirstMode?: boolean;
  speakerDeviceId?: string;
  onTogglePin?: (socketId: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const showVideo = Boolean(
    stream &&
      (!audioFirstMode || participant.isScreenSharing) &&
      !participant.isCameraOff &&
      stream.getVideoTracks().length > 0
  );

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (stream && showVideo) {
      el.srcObject = stream;
      void el.play().catch(() => undefined);
    } else {
      el.srcObject = null;
    }
  }, [stream, showVideo]);

  useEffect(() => {
    const audioEl = audioRef.current;
    if (!audioEl) return;
    if (stream && !isLocal && !showVideo && stream.getAudioTracks().length > 0) {
      audioEl.srcObject = stream;
      void audioEl.play().catch(() => undefined);
    } else {
      audioEl.srcObject = null;
    }
  }, [stream, isLocal, showVideo]);

  useEffect(() => {
    if (isLocal || !speakerDeviceId) return;
    const applySink = (el: HTMLMediaElement | null) => {
      if (!el) return;
      const sinkEl = el as HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> };
      if (typeof sinkEl.setSinkId === 'function') {
        void sinkEl.setSinkId(speakerDeviceId).catch(() => undefined);
      }
    };
    applySink(videoRef.current);
    applySink(audioRef.current);
  }, [speakerDeviceId, isLocal, showVideo]);

  const activeSpeaking = Boolean(isSpeaking && !participant.isMuted);

  return (
    <div
      className={`group relative rounded-xl overflow-hidden bg-slate-900 border transition-all duration-150 flex items-center justify-center w-full h-full min-h-[180px] ${
        activeSpeaking
          ? 'border-emerald-400 ring-2 ring-emerald-400/50'
          : isPinned
            ? 'border-blue-400 ring-2 ring-blue-400/40'
            : isSpeakingSpotlight
              ? 'border-blue-500'
              : 'border-slate-800'
      }`}
    >
      {showVideo ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={isLocal}
          className={`w-full h-full object-cover ${
            isLocal && !participant.isScreenSharing ? '-scale-x-100' : ''
          }`}
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-2 p-4">
          {!isLocal && <audio ref={audioRef} autoPlay playsInline className="hidden" />}
          <img
            src={participant.avatarUrl}
            alt={participant.name}
            referrerPolicy="no-referrer"
            className={`w-16 h-16 sm:w-20 sm:h-20 rounded-full object-cover border bg-slate-800 transition-shadow ${
              activeSpeaking ? 'border-emerald-400 ring-4 ring-emerald-400/25' : 'border-slate-700'
            }`}
          />
        </div>
      )}

      {/* Hand raised indicator */}
      <AnimatePresence>
        {participant.isHandRaised && (
          <motion.div
            initial={{ opacity: 0, scale: 0.9, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={{ duration: 0.15 }}
            className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-amber-500 text-slate-950 text-xs font-semibold flex items-center gap-1 shadow-sm"
          >
            <Hand className="w-3.5 h-3.5" />
            <span>Hand Raised</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Top right controls: Screen share + Pin button */}
      <div className="absolute top-3 right-3 flex items-center gap-1.5">
        {participant.isScreenSharing && (
          <div className="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-xs font-medium shadow-sm">
            Sharing Screen
          </div>
        )}
        {onTogglePin && (
          <button
            type="button"
            onClick={() => onTogglePin(participant.socketId)}
            title={isPinned ? 'Unpin participant' : 'Pin participant'}
            className={`p-1.5 rounded-lg bg-black/60 hover:bg-black/80 text-white transition-opacity ${
              isPinned ? 'opacity-100 text-blue-300' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
            }`}
          >
            {isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>

      {/* Measured contrast scrim + name label */}
      <div className="absolute inset-x-0 bottom-0 px-3 py-2 bg-gradient-to-t from-black/80 via-black/40 to-transparent flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {participant.isMuted ? (
            <MicOff className="w-3.5 h-3.5 text-red-400 shrink-0" />
          ) : activeSpeaking ? (
            <span className="flex items-end gap-0.5 h-3.5 px-0.5 shrink-0" aria-label="Speaking">
              <span className="w-0.5 h-2 bg-emerald-400 rounded-full animate-pulse" />
              <span className="w-0.5 h-3.5 bg-emerald-400 rounded-full animate-pulse" />
              <span className="w-0.5 h-2.5 bg-emerald-400 rounded-full animate-pulse" />
            </span>
          ) : (
            <Mic className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          )}
          <span className="text-xs font-medium text-white truncate">
            {participant.name} {isLocal ? '(You)' : ''}
          </span>
        </div>
        {participant.role !== 'participant' && (
          <span className="text-[11px] font-medium text-blue-300 capitalize shrink-0">
            {participant.role === 'cohost' ? 'Co-host' : participant.role}
          </span>
        )}
      </div>
    </div>
  );
});

export function MeetingRoom({
  meeting,
  user,
  initialMuted,
  initialCameraOff,
  initialVirtualBg,
  initialScreenShare = false,
  selectedAudioDeviceId,
  selectedVideoDeviceId,
  selectedSpeakerDeviceId,
  livekitEgressConfigured = false,
  passcode,
  onLeave,
  onRecordingSaved,
  onNotify,
}: MeetingRoomProps) {
  const [isMuted, setIsMuted] = useState(initialMuted);
  const [isCameraOff, setIsCameraOff] = useState(initialCameraOff);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [isHandRaised, setIsHandRaised] = useState(false);
  const [virtualBg, setVirtualBg] = useState<VirtualBgId>(initialVirtualBg);

  const [showBgPicker, setShowBgPicker] = useState(false);
  const [showReactionsPicker, setShowReactionsPicker] = useState(false);
  const [showSecurityMenu, setShowSecurityMenu] = useState(false);
  const [showInviteInfo, setShowInviteInfo] = useState(false);
  const [showMicMenu, setShowMicMenu] = useState(false);
  const [showCamMenu, setShowCamMenu] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [activeAudioId, setActiveAudioId] = useState(selectedAudioDeviceId || '');
  const [activeVideoId, setActiveVideoId] = useState(selectedVideoDeviceId || '');
  const [activeSpeakerDeviceId, setActiveSpeakerDeviceId] = useState(selectedSpeakerDeviceId || '');
  const [announcementText, setAnnouncementText] = useState('');

  const [viewMode, setViewMode] = useState<'gallery' | 'speaker'>('gallery');
  const [galleryPage, setGalleryPage] = useState(0);
  const [pinnedSocketId, setPinnedSocketId] = useState<string | null>(null);
  const [whiteboardOpen, setWhiteboardOpen] = useState(false);
  const [sidePanel, setSidePanel] = useState<SidePanel>('none');

  const [inWaitingRoom, setInWaitingRoom] = useState(false);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [noticeBanner, setNoticeBanner] = useState<string | null>(null);
  const [isReconnecting, setIsReconnecting] = useState(false);

  const [connectionMode, setConnectionMode] = useState<'connecting' | 'livekit' | 'webrtc'>(
    'connecting'
  );
  const [connectionQuality, setConnectionQuality] = useState<NetQuality>('excellent');
  const [rttMs, setRttMs] = useState<number | null>(null);
  const [meetingSeconds, setMeetingSeconds] = useState(0);

  const [selfSocketId, setSelfSocketId] = useState('');
  const [participants, setParticipants] = useState<RoomParticipant[]>([]);
  const [waiting, setWaiting] = useState<WaitingParticipant[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [unreadChat, setUnreadChat] = useState(0);
  const [whiteboardElements, setWhiteboardElements] = useState<WhiteboardElement[]>([]);
  const [polls, setPolls] = useState<MeetingPoll[]>([]);
  const [captionsEnabled, setCaptionsEnabled] = useState(false);
  const [captionLang, setCaptionLang] = useState<'en-US' | 'bn-BD'>('en-US');
  const [liveCaptions, setLiveCaptions] = useState<LiveCaptionEntry[]>([]);
  const [breakoutRooms, setBreakoutRooms] = useState<BreakoutRoom[]>([]);
  const [breakoutOpen, setBreakoutOpen] = useState(false);
  const [breakoutEndsAt, setBreakoutEndsAt] = useState<number | null>(null);

  const [isLocked, setIsLocked] = useState(meeting.isLocked);
  const [waitingRoomEnabled, setWaitingRoomEnabled] = useState(meeting.waitingRoomEnabled);
  const [scaleMode, setScaleMode] = useState<MeetingScaleMode>(meeting.scaleMode || 'standard');
  const [audioFirstMode, setAudioFirstMode] = useState<boolean>(meeting.audioFirstMode || false);
  const [allowParticipantUnmute, setAllowParticipantUnmute] = useState(
    meeting.allowParticipantUnmute ?? true
  );
  const [allowParticipantVideo, setAllowParticipantVideo] = useState(
    meeting.allowParticipantVideo ?? true
  );
  const [allowParticipantScreenShare, setAllowParticipantScreenShare] = useState(
    meeting.allowParticipantScreenShare ?? true
  );
  const [allowParticipantChat, setAllowParticipantChat] = useState(
    meeting.allowParticipantChat ?? true
  );
  const [allowParticipantWhiteboard, setAllowParticipantWhiteboard] = useState(
    meeting.allowParticipantWhiteboard ?? true
  );
  const [isRecording, setIsRecording] = useState(false);
  const [recordingStartedBy, setRecordingStartedBy] = useState<string | null>(null);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [reactions, setReactions] = useState<FloatingReaction[]>([]);

  const [localDisplayStream, setLocalDisplayStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [speakingSocketIds, setSpeakingSocketIds] = useState<Record<string, boolean>>({});
  const [activeSpeakerSocketId, setActiveSpeakerSocketId] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const livekitRoomRef = useRef<Room | null>(null);
  const rawCameraStreamRef = useRef<MediaStream | null>(null);
  const pipelineRef = useRef<ProcessedVideoPipeline | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const selfSocketIdRef = useRef<string>('');
  const sidePanelRef = useRef<SidePanel>('none');
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const activeEgressRef = useRef<{ egressId: string; filepath: string; startedAt: number } | null>(
    null
  );
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingStartTimeRef = useRef<number>(0);
  const pendingInitialScreenShareRef = useRef<boolean>(initialScreenShare);
  const speakingTimersRef = useRef<Map<string, number>>(new Map());
  const speechRecRef = useRef<SpeechRecognitionInstance | null>(null);
  const intentionalCloseRef = useRef<boolean>(false);
  const roomErrorRef = useRef<string | null>(null);

  sidePanelRef.current = sidePanel;
  roomErrorRef.current = roomError;

  const selfParticipant = useMemo(
    () => participants.find((p) => p.socketId === selfSocketId),
    [participants, selfSocketId]
  );

  const isHostOrCoHost =
    selfParticipant?.role === 'host' ||
    selfParticipant?.role === 'cohost' ||
    meeting.hostId === user.id;

  const isAudience = selfParticipant?.role === 'audience';

  const showTransientNotice = useCallback((msg: string) => {
    setNoticeBanner(msg);
    setTimeout(() => {
      setNoticeBanner((cur) => (cur === msg ? null : cur));
    }, 4500);
  }, []);

  const markSpeaking = useCallback((socketId: string, isSpeaking: boolean) => {
    if (!socketId) return;
    if (isSpeaking) {
      const existingTimer = speakingTimersRef.current.get(socketId);
      if (existingTimer) {
        window.clearTimeout(existingTimer);
        speakingTimersRef.current.delete(socketId);
      }
      setSpeakingSocketIds((prev) => (prev[socketId] ? prev : { ...prev, [socketId]: true }));
      setActiveSpeakerSocketId(socketId);
    } else if (!speakingTimersRef.current.has(socketId)) {
      const timer = window.setTimeout(() => {
        speakingTimersRef.current.delete(socketId);
        setSpeakingSocketIds((prev) => {
          if (!prev[socketId]) return prev;
          const next = { ...prev };
          delete next[socketId];
          return next;
        });
      }, 550);
      speakingTimersRef.current.set(socketId, timer);
    }
  }, []);

  const sendWs = useCallback((type: string, payload: Record<string, unknown> = {}) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type, payload }));
    }
  }, []);

  const replaceOutgoingVideoTrack = useCallback(async (newTrack: MediaStreamTrack | null) => {
    if (!newTrack) return;
    for (const pc of peerConnectionsRef.current.values()) {
      const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(newTrack).catch(() => undefined);
      }
    }
  }, []);

  const replaceOutgoingAudioTrack = useCallback(async (newTrack: MediaStreamTrack | null) => {
    if (!newTrack) return;
    for (const pc of peerConnectionsRef.current.values()) {
      const sender = pc.getSenders().find((s) => s.track?.kind === 'audio');
      if (sender) {
        await sender.replaceTrack(newTrack).catch(() => undefined);
      }
    }
  }, []);

  const startScreenShareInternal = useCallback(async () => {
    if (isAudience || (!allowParticipantScreenShare && !isHostOrCoHost)) {
      showTransientNotice('Screen sharing is restricted to hosts and speakers.');
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      showTransientNotice('Screen sharing is not supported on this browser or mobile device.');
      return;
    }
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });
      screenStreamRef.current = displayStream;
      setIsScreenSharing(true);
      setLocalDisplayStream(displayStream);
      const screenTrack = displayStream.getVideoTracks()[0];
      await replaceOutgoingVideoTrack(screenTrack);
      if (livekitRoomRef.current) {
        await livekitRoomRef.current.localParticipant.setScreenShareEnabled(true);
      }
      sendWs('participant:update', { isScreenSharing: true });

      screenTrack.onended = () => {
        screenStreamRef.current = null;
        setIsScreenSharing(false);
        if (pipelineRef.current) {
          setLocalDisplayStream(pipelineRef.current.stream);
          void replaceOutgoingVideoTrack(pipelineRef.current.stream.getVideoTracks()[0] || null);
        }
        if (livekitRoomRef.current) {
          void livekitRoomRef.current.localParticipant.setScreenShareEnabled(false);
        }
        sendWs('participant:update', { isScreenSharing: false });
      };
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        showTransientNotice('Screen sharing permission was denied by the browser.');
      } else {
        showTransientNotice('Screen sharing was cancelled.');
      }
    }
  }, [
    allowParticipantScreenShare,
    isAudience,
    isHostOrCoHost,
    replaceOutgoingVideoTrack,
    sendWs,
    showTransientNotice,
  ]);

  // Enumerate devices + watch changes
  useEffect(() => {
    const refreshDevices = async () => {
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        setDevices(list);
      } catch {
        // Ignore
      }
    };
    void refreshDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', refreshDevices);
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', refreshDevices);
    };
  }, []);

  // Initialize local camera/mic + virtual background pipeline + WebSocket (with auto-reconnect) + LiveKit/WebRTC
  useEffect(() => {
    let cancelled = false;
    intentionalCloseRef.current = false;
    let reconnectTimer: number | null = null;
    let tokenRefreshTimer: number | null = null;
    let reconnectAttempts = 0;

    const createPeerConnection = (peerSocketId: string, initiator: boolean) => {
      const existing = peerConnectionsRef.current.get(peerSocketId);
      if (existing) return existing;

      const pc = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      });

      const activeStream = screenStreamRef.current || pipelineRef.current?.stream;
      if (activeStream) {
        for (const track of activeStream.getTracks()) {
          pc.addTrack(track, activeStream);
        }
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendWs('rtc:signal', {
            targetSocketId: peerSocketId,
            signal: { type: 'ice', candidate: event.candidate },
          });
        }
      };

      pc.ontrack = (event) => {
        const [stream] = event.streams;
        if (stream) {
          setRemoteStreams((prev) => ({ ...prev, [peerSocketId]: stream }));
        }
      };

      if (initiator) {
        void pc
          .createOffer()
          .then((offer) => pc.setLocalDescription(offer))
          .then(() => {
            sendWs('rtc:signal', {
              targetSocketId: peerSocketId,
              signal: { type: 'offer', sdp: pc.localDescription },
            });
          })
          .catch(() => undefined);
      }

      peerConnectionsRef.current.set(peerSocketId, pc);
      return pc;
    };

    const connectWebSocket = (useLiveKit: boolean) => {
      if (cancelled || intentionalCloseRef.current) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        reconnectAttempts = 0;
        setIsReconnecting(false);
        ws.send(
          JSON.stringify({
            type: 'room:join',
            payload: {
              token: getAuthToken(),
              meetingCode: meeting.meetingCode,
              passcode,
              isMuted: initialMuted,
              isCameraOff: initialCameraOff,
            },
          })
        );
      };

      ws.onmessage = async (event) => {
        let msg: { type: string; payload: Record<string, unknown> };
        try {
          msg = JSON.parse(event.data as string);
        } catch {
          return;
        }
        const { type, payload } = msg;

        if (type === 'room:waiting') {
          setInWaitingRoom(true);
        } else if (type === 'room:denied' || type === 'room:error' || type === 'host:kicked') {
          intentionalCloseRef.current = true;
          setRoomError(String(payload.message || payload.reason || 'Removed from meeting'));
        } else if (type === 'meeting:ended') {
          intentionalCloseRef.current = true;
          setRoomError(String(payload.reason || 'Meeting ended'));
        } else if (type === 'room:joined') {
          setInWaitingRoom(false);
          const sid = String(payload.selfSocketId);
          selfSocketIdRef.current = sid;
          setSelfSocketId(sid);
          const snap = payload.snapshot as {
            participants: RoomParticipant[];
            waiting: WaitingParticipant[];
            breakoutRooms: BreakoutRoom[];
            breakoutOpen: boolean;
            breakoutEndsAt: number | null;
            whiteboard: WhiteboardElement[];
            polls?: MeetingPoll[];
            captions?: LiveCaptionEntry[];
            chat: ChatMessage[];
            isLocked: boolean;
            waitingRoomEnabled: boolean;
            scaleMode?: MeetingScaleMode;
            audioFirstMode?: boolean;
            allowParticipantUnmute: boolean;
            allowParticipantVideo?: boolean;
            allowParticipantScreenShare?: boolean;
            allowParticipantChat?: boolean;
            allowParticipantWhiteboard?: boolean;
            isRecording: boolean;
            recordingStartedBy: string | null;
          };
          setParticipants(snap.participants);
          setWaiting(snap.waiting);
          setBreakoutRooms(snap.breakoutRooms);
          setBreakoutOpen(snap.breakoutOpen);
          setBreakoutEndsAt(snap.breakoutEndsAt);
          setWhiteboardElements(snap.whiteboard);
          setPolls(snap.polls || []);
          setLiveCaptions(snap.captions || []);
          setChatMessages(snap.chat);
          setIsLocked(snap.isLocked);
          setWaitingRoomEnabled(snap.waitingRoomEnabled);
          setScaleMode(snap.scaleMode || 'standard');
          setAudioFirstMode(Boolean(snap.audioFirstMode));
          setAllowParticipantUnmute(snap.allowParticipantUnmute);
          setAllowParticipantVideo(snap.allowParticipantVideo ?? true);
          setAllowParticipantScreenShare(snap.allowParticipantScreenShare ?? true);
          setAllowParticipantChat(snap.allowParticipantChat ?? true);
          setAllowParticipantWhiteboard(snap.allowParticipantWhiteboard ?? true);
          setIsRecording(snap.isRecording);
          setRecordingStartedBy(snap.recordingStartedBy);

          const selfEntry = snap.participants.find((p) => p.socketId === sid);
          if (selfEntry?.role === 'audience') {
            rawCameraStreamRef.current?.getTracks().forEach((t) => {
              t.enabled = false;
            });
            setIsMuted(true);
            setIsCameraOff(true);
          }

          if (!useLiveKit) {
            for (const p of snap.participants) {
              if (p.socketId !== sid) {
                createPeerConnection(p.socketId, sid < p.socketId);
              }
            }
          }

          if (pendingInitialScreenShareRef.current) {
            pendingInitialScreenShareRef.current = false;
            void startScreenShareInternal();
          }
        } else if (type === 'participant:joined') {
          const participant = payload.participant as RoomParticipant;
          setParticipants((prev) => {
            if (prev.some((p) => p.socketId === participant.socketId)) return prev;
            if (prev.length < 30 && participant.socketId !== selfSocketIdRef.current) {
              showTransientNotice(`${participant.name} joined the meeting.`);
            }
            return [...prev, participant];
          });
          if (!useLiveKit && participant.socketId !== selfSocketIdRef.current) {
            createPeerConnection(
              participant.socketId,
              selfSocketIdRef.current < participant.socketId
            );
          }
        } else if (type === 'participant:updated') {
          const updated = payload.participant as RoomParticipant;
          setParticipants((prev) =>
            prev.map((p) => (p.socketId === updated.socketId ? updated : p))
          );
        } else if (type === 'participant:left') {
          const leftId = String(payload.socketId);
          setParticipants((prev) => {
            const leaver = prev.find((p) => p.socketId === leftId);
            if (leaver && prev.length < 30) {
              showTransientNotice(`${leaver.name} left the meeting.`);
            }
            return prev.filter((p) => p.socketId !== leftId);
          });
          setPinnedSocketId((cur) => (cur === leftId ? null : cur));
          const pc = peerConnectionsRef.current.get(leftId);
          if (pc) {
            pc.close();
            peerConnectionsRef.current.delete(leftId);
          }
          setRemoteStreams((prev) => {
            const copy = { ...prev };
            delete copy[leftId];
            return copy;
          });
        } else if (type === 'waiting:updated') {
          setWaiting((payload.waiting as WaitingParticipant[]) || []);
        } else if (type === 'chat:message') {
          const chatMsg = payload as unknown as ChatMessage;
          setChatMessages((prev) =>
            prev.some((m) => m.id === chatMsg.id) ? prev : [...prev, chatMsg]
          );
          if (sidePanelRef.current !== 'chat') {
            setUnreadChat((c) => c + 1);
          }
        } else if (type === 'polls:sync') {
          setPolls((payload.polls as MeetingPoll[]) || []);
        } else if (type === 'caption:received') {
          const entry = payload as unknown as LiveCaptionEntry;
          setLiveCaptions((prev) => {
            const existingIdx = prev.findIndex((c) => c.id === entry.id);
            if (existingIdx >= 0) {
              const copy = [...prev];
              copy[existingIdx] = entry;
              return copy;
            }
            return [...prev.slice(-25), entry];
          });
        } else if (type === 'reaction:received') {
          const r: FloatingReaction = {
            id: String(payload.id),
            emoji: String(payload.emoji),
            senderId: String(payload.senderId),
            senderName: String(payload.senderName),
            leftPercent: 18 + Math.random() * 64,
          };
          setReactions((prev) => [...prev, r]);
          setTimeout(() => {
            setReactions((prev) => prev.filter((item) => item.id !== r.id));
          }, 2500);
        } else if (type === 'whiteboard:added') {
          const el = payload.element as WhiteboardElement;
          setWhiteboardElements((prev) => (prev.some((x) => x.id === el.id) ? prev : [...prev, el]));
        } else if (type === 'whiteboard:sync') {
          setWhiteboardElements((payload.whiteboard as WhiteboardElement[]) || []);
        } else if (type === 'room:mute-all') {
          setAllowParticipantUnmute(Boolean(payload.allowParticipantUnmute));
          setParticipants((payload.participants as RoomParticipant[]) || []);
          const me = (payload.participants as RoomParticipant[])?.find(
            (p) => p.socketId === selfSocketIdRef.current
          );
          if (me?.isMuted) {
            rawCameraStreamRef.current?.getAudioTracks().forEach((t) => {
              t.enabled = false;
            });
            setIsMuted(true);
            showTransientNotice('The host muted all participants.');
          }
        } else if (type === 'host:force-mute') {
          rawCameraStreamRef.current?.getAudioTracks().forEach((t) => {
            t.enabled = false;
          });
          setIsMuted(true);
          showTransientNotice('You were muted by the host.');
        } else if (type === 'host:force-video-off') {
          rawCameraStreamRef.current?.getVideoTracks().forEach((t) => {
            t.enabled = false;
          });
          setIsCameraOff(true);
          showTransientNotice('Your camera was stopped by the host.');
        } else if (type === 'room:settings-updated') {
          setIsLocked(Boolean(payload.isLocked));
          setWaitingRoomEnabled(Boolean(payload.waitingRoomEnabled));
          if (payload.scaleMode === 'large' || payload.scaleMode === 'standard') {
            setScaleMode(payload.scaleMode);
          }
          if (typeof payload.audioFirstMode === 'boolean') {
            setAudioFirstMode(payload.audioFirstMode);
          }
          setAllowParticipantUnmute(Boolean(payload.allowParticipantUnmute));
          if (typeof payload.allowParticipantVideo === 'boolean') {
            setAllowParticipantVideo(payload.allowParticipantVideo);
          }
          if (typeof payload.allowParticipantScreenShare === 'boolean') {
            setAllowParticipantScreenShare(payload.allowParticipantScreenShare);
          }
          if (typeof payload.allowParticipantChat === 'boolean') {
            setAllowParticipantChat(payload.allowParticipantChat);
          }
          if (typeof payload.allowParticipantWhiteboard === 'boolean') {
            setAllowParticipantWhiteboard(payload.allowParticipantWhiteboard);
          }
          if (Array.isArray(payload.participants)) {
            const updatedList = payload.participants as RoomParticipant[];
            setParticipants(updatedList);
            const me = updatedList.find((p) => p.socketId === selfSocketIdRef.current);
            if (me?.isCameraOff) {
              rawCameraStreamRef.current?.getVideoTracks().forEach((t) => {
                t.enabled = false;
              });
              setIsCameraOff(true);
            }
          }
        } else if (type === 'room:recording-updated') {
          setIsRecording(Boolean(payload.isRecording));
          setRecordingStartedBy((payload.recordingStartedBy as string) || null);
        } else if (type === 'room:notice') {
          showTransientNotice(String(payload.message));
        } else if (type === 'room:announcement') {
          showTransientNotice(`${String(payload.senderName || 'Host')}: ${String(payload.message)}`);
        } else if (type === 'breakout:updated') {
          setBreakoutRooms((payload.breakoutRooms as BreakoutRoom[]) || []);
          setBreakoutOpen(Boolean(payload.breakoutOpen));
          setBreakoutEndsAt((payload.breakoutEndsAt as number) || null);
          setParticipants((payload.participants as RoomParticipant[]) || []);
          showTransientNotice(
            payload.breakoutOpen ? 'Breakout rooms are now open.' : 'Returning to the main session.'
          );
        } else if (type === 'breakout:announcement') {
          showTransientNotice(`Host announcement: ${String(payload.message)}`);
        } else if (type === 'rtc:signal' && !useLiveKit) {
          const fromSocketId = String(payload.fromSocketId);
          const signal = payload.signal as {
            type: 'offer' | 'answer' | 'ice';
            sdp?: RTCSessionDescriptionInit;
            candidate?: RTCIceCandidateInit;
          };
          const pc = createPeerConnection(fromSocketId, false);
          if (signal.type === 'offer' && signal.sdp) {
            await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            sendWs('rtc:signal', {
              targetSocketId: fromSocketId,
              signal: { type: 'answer', sdp: pc.localDescription },
            });
          } else if (signal.type === 'answer' && signal.sdp) {
            await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          } else if (signal.type === 'ice' && signal.candidate) {
            await pc.addIceCandidate(new RTCIceCandidate(signal.candidate)).catch(() => undefined);
          }
        }
      };

      ws.onclose = () => {
        if (cancelled || intentionalCloseRef.current || roomErrorRef.current) return;
        setIsReconnecting(true);
        const delayMs = Math.min(8000, 1000 * 2 ** reconnectAttempts);
        reconnectAttempts += 1;
        reconnectTimer = window.setTimeout(() => {
          connectWebSocket(useLiveKit);
        }, delayMs);
      };
    };

    const boot = async () => {
      // 1. Acquire local camera & microphone respecting pre-join selection
      try {
        let raw: MediaStream;
        try {
          raw = await navigator.mediaDevices.getUserMedia({
            video: selectedVideoDeviceId
              ? { deviceId: { exact: selectedVideoDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
              : { width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: selectedAudioDeviceId ? { deviceId: { exact: selectedAudioDeviceId } } : true,
          });
        } catch {
          raw = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: true,
          });
        }
        if (cancelled) {
          raw.getTracks().forEach((t) => t.stop());
          return;
        }
        raw.getAudioTracks().forEach((t) => {
          t.enabled = !initialMuted;
        });
        raw.getVideoTracks().forEach((t) => {
          t.enabled = !initialCameraOff;
        });
        rawCameraStreamRef.current = raw;
        const pipeline = createVirtualBackgroundPipeline(raw, initialVirtualBg);
        pipelineRef.current = pipeline;
        setLocalDisplayStream(pipeline.stream);

        const list = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        if (!cancelled) setDevices(list);
      } catch {
        setIsCameraOff(true);
        setIsMuted(true);
      }

      // 2. Request LiveKit SFU token (simulcast + adaptiveStream + dynacast for 1,000+ scaling)
      let useLiveKit = false;
      try {
        const lkInfo = await api.getLiveKitToken(meeting.meetingCode, passcode);
        if (lkInfo.livekitConfigured && lkInfo.token && lkInfo.serverUrl && !cancelled) {
          useLiveKit = true;
          const room = new Room({
            adaptiveStream: true,
            dynacast: true,
            publishDefaults: {
              simulcast: true,
              videoSimulcastLayers: [VideoPresets.h180, VideoPresets.h360, VideoPresets.h720],
            },
          });
          livekitRoomRef.current = room;

          room.on(RoomEvent.Reconnecting, () => setIsReconnecting(true));
          room.on(RoomEvent.Reconnected, () => setIsReconnecting(false));

          room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack, _pub, participant: RemoteParticipant) => {
            if (track.kind === Track.Kind.Video || track.kind === Track.Kind.Audio) {
              const key = `lk:${participant.identity}`;
              setRemoteStreams((prev) => {
                const existing = prev[key];
                const tracks = existing
                  ? existing.getTracks().filter((t) => t.kind !== track.kind)
                  : [];
                tracks.push(track.mediaStreamTrack);
                return { ...prev, [key]: new MediaStream(tracks) };
              });
            }
          });

          room.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack, _pub, participant: RemoteParticipant) => {
            const key = `lk:${participant.identity}`;
            setRemoteStreams((prev) => {
              const existing = prev[key];
              if (!existing) return prev;
              const remaining = existing.getTracks().filter((t) => t.id !== track.mediaStreamTrack.id);
              if (remaining.length === 0) {
                const copy = { ...prev };
                delete copy[key];
                return copy;
              }
              return { ...prev, [key]: new MediaStream(remaining) };
            });
          });

          room.on(RoomEvent.ConnectionQualityChanged, (quality, participant) => {
            if (participant.isLocal) {
              if (quality === ConnectionQuality.Excellent) setConnectionQuality('excellent');
              else if (quality === ConnectionQuality.Good) setConnectionQuality('good');
              else if (quality === ConnectionQuality.Poor) setConnectionQuality('poor');
              else if (quality === ConnectionQuality.Lost) setConnectionQuality('poor');
            }
          });

          await room.connect(lkInfo.serverUrl, lkInfo.token);
          if (selectedSpeakerDeviceId) {
            await room.switchActiveDevice('audiooutput', selectedSpeakerDeviceId).catch(() => undefined);
          }
          if (!cancelled) {
            setConnectionMode('livekit');
          }

          if (lkInfo.canPublish) {
            const localStream = pipelineRef.current?.stream || rawCameraStreamRef.current;
            if (localStream) {
              const videoTrack = localStream.getVideoTracks()[0];
              const audioTrack = localStream.getAudioTracks()[0];
              if (videoTrack && !initialCameraOff) {
                await room.localParticipant.publishTrack(videoTrack, {
                  source: Track.Source.Camera,
                });
              }
              if (audioTrack && !initialMuted) {
                await room.localParticipant.publishTrack(audioTrack, {
                  source: Track.Source.Microphone,
                });
              }
            }
          }

          // Refresh short-lived 15m authorization every 10 minutes
          tokenRefreshTimer = window.setInterval(() => {
            void api.refreshLiveKitToken(meeting.meetingCode, passcode).catch(() => undefined);
          }, 10 * 60 * 1000);
        }
      } catch (err) {
        if (!cancelled) {
          showTransientNotice(
            err instanceof Error ? err.message : 'LiveKit unavailable; using WebRTC mesh.'
          );
        }
      }

      if (cancelled) return;
      if (!useLiveKit) {
        setConnectionMode('webrtc');
      }

      // 3. Connect authoritative WebSocket room
      connectWebSocket(useLiveKit);
    };

    void boot();

    return () => {
      cancelled = true;
      intentionalCloseRef.current = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (tokenRefreshTimer) window.clearInterval(tokenRefreshTimer);
      speakingTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      speakingTimersRef.current.clear();
      speechRecRef.current?.stop();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      wsRef.current?.close();
      void livekitRoomRef.current?.disconnect();
      peerConnectionsRef.current.forEach((pc) => pc.close());
      peerConnectionsRef.current.clear();
      pipelineRef.current?.destroy();
      rawCameraStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [meeting.meetingCode]);

  // Auxiliary Supabase Realtime sync for chat when configured
  useEffect(() => {
    const unsubscribe = subscribeMeetingRealtime(meeting.meetingCode, (table, row) => {
      if (table === 'meeting_messages' && typeof row.id === 'string') {
        const msg: ChatMessage = {
          id: row.id,
          meetingCode: String(row.meeting_code || meeting.meetingCode),
          senderId: String(row.sender_id || ''),
          senderName: String(row.sender_name || 'Participant'),
          senderAvatar: row.sender_avatar ? String(row.sender_avatar) : undefined,
          recipientId: String(row.recipient_id || 'everyone'),
          recipientName: String(row.recipient_name || 'Everyone'),
          content: String(row.content || ''),
          createdAt: String(row.created_at || new Date().toISOString()),
        };
        setChatMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      }
    });
    return () => unsubscribe();
  }, [meeting.meetingCode]);

  useEffect(() => {
    pipelineRef.current?.setBackground(virtualBg);
  }, [virtualBg]);

  // Live meeting elapsed duration clock
  useEffect(() => {
    if (inWaitingRoom || roomError) return;
    const timer = window.setInterval(() => {
      setMeetingSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [inWaitingRoom, roomError]);

  // Recording elapsed duration clock
  useEffect(() => {
    if (!isRecording) {
      setRecordingSeconds(0);
      return;
    }
    const timer = window.setInterval(() => {
      setRecordingSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isRecording]);

  // Local active-speaker audio monitor
  useEffect(() => {
    const stream = rawCameraStreamRef.current;
    if (!stream || !selfSocketId || isMuted) {
      if (selfSocketId) markSpeaking(selfSocketId, false);
      return;
    }
    const stop = createAudioLevelMonitor(stream, (_lvl, speaking) => {
      markSpeaking(selfSocketId, speaking);
    });
    return () => stop();
  }, [selfSocketId, isMuted, localDisplayStream, markSpeaking]);

  // Remote participants active-speaker monitors
  useEffect(() => {
    const stoppers: Array<() => void> = [];
    for (const p of participants) {
      if (p.socketId === selfSocketId || p.isMuted) continue;
      const stream = remoteStreams[p.socketId] || remoteStreams[`lk:${p.userId}`];
      if (!stream || stream.getAudioTracks().length === 0) continue;
      const stop = createAudioLevelMonitor(stream, (_lvl, speaking) => {
        markSpeaking(p.socketId, speaking);
      });
      stoppers.push(stop);
    }
    return () => {
      stoppers.forEach((stop) => stop());
    };
  }, [participants, remoteStreams, selfSocketId, markSpeaking]);

  // Live connection quality / RTT telemetry via WebRTC getStats or HTTP health ping
  useEffect(() => {
    const checkQuality = async () => {
      if (connectionMode === 'webrtc' && peerConnectionsRef.current.size > 0) {
        let bestRttMs: number | null = null;
        for (const pc of peerConnectionsRef.current.values()) {
          try {
            const stats = await pc.getStats();
            stats.forEach((report) => {
              if (
                report.type === 'candidate-pair' &&
                report.state === 'succeeded' &&
                typeof report.currentRoundTripTime === 'number'
              ) {
                const ms = Math.round(report.currentRoundTripTime * 1000);
                if (bestRttMs === null || ms < bestRttMs) bestRttMs = ms;
              }
            });
          } catch {
            // Ignore transient stats errors
          }
        }
        if (bestRttMs !== null) {
          setRttMs(bestRttMs);
          setConnectionQuality(
            bestRttMs < 110 ? 'excellent' : bestRttMs < 230 ? 'good' : bestRttMs < 400 ? 'fair' : 'poor'
          );
          return;
        }
      }

      const start = performance.now();
      try {
        await fetch('/api/health', { cache: 'no-store' });
        const ms = Math.max(1, Math.round(performance.now() - start));
        setRttMs(ms);
        if (connectionMode !== 'livekit') {
          setConnectionQuality(ms < 120 ? 'excellent' : ms < 250 ? 'good' : ms < 450 ? 'fair' : 'poor');
        }
      } catch {
        setConnectionQuality('poor');
      }
    };

    void checkQuality();
    const timer = window.setInterval(() => {
      void checkQuality();
    }, 4500);
    return () => window.clearInterval(timer);
  }, [connectionMode]);

  // Live Captions via Web Speech API (English & Bangla)
  useEffect(() => {
    if (!captionsEnabled || isMuted || isAudience) {
      speechRecRef.current?.stop();
      speechRecRef.current = null;
      return;
    }
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      showTransientNotice('Live speech transcription requires Chrome or Edge Web Speech API.');
      setCaptionsEnabled(false);
      return;
    }

    const rec = new SpeechRec();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = captionLang;
    let currentUtteranceId = `cap-${Date.now()}`;

    rec.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const transcript = result[0]?.transcript?.trim();
        if (transcript) {
          sendWs('caption:send', {
            id: currentUtteranceId,
            text: transcript,
            language: captionLang,
            isFinal: result.isFinal,
          });
          if (result.isFinal) {
            currentUtteranceId = `cap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          }
        }
      }
    };

    rec.onerror = () => undefined;
    rec.onend = () => {
      if (captionsEnabled && !isMuted && speechRecRef.current === rec) {
        try {
          rec.start();
        } catch {
          // Ignore
        }
      }
    };

    try {
      rec.start();
      speechRecRef.current = rec;
    } catch {
      // Ignore
    }

    return () => {
      rec.onend = null;
      rec.stop();
      if (speechRecRef.current === rec) speechRecRef.current = null;
    };
  }, [captionsEnabled, captionLang, isMuted, isAudience, sendWs, showTransientNotice]);

  // Filter + prioritize pinned/active-speaker/stage participants
  const myBreakoutId = selfParticipant?.breakoutRoomId || null;
  const visibleParticipants = useMemo(() => {
    const base = breakoutOpen
      ? participants.filter((p) => p.breakoutRoomId === myBreakoutId)
      : participants;

    return [...base].sort((a, b) => {
      if (a.socketId === pinnedSocketId) return -1;
      if (b.socketId === pinnedSocketId) return 1;
      if (a.isScreenSharing !== b.isScreenSharing) return a.isScreenSharing ? -1 : 1;
      const aStage = a.role === 'host' || a.role === 'cohost' || a.role === 'speaker';
      const bStage = b.role === 'host' || b.role === 'cohost' || b.role === 'speaker';
      if (aStage !== bStage) return aStage ? -1 : 1;
      const aSpeak = Boolean(speakingSocketIds[a.socketId] && !a.isMuted);
      const bSpeak = Boolean(speakingSocketIds[b.socketId] && !b.isMuted);
      if (aSpeak !== bSpeak) return aSpeak ? -1 : 1;
      return 0;
    });
  }, [participants, breakoutOpen, myBreakoutId, pinnedSocketId, speakingSocketIds]);

  const totalPages = Math.max(1, Math.ceil(visibleParticipants.length / GALLERY_PAGE_SIZE));
  useEffect(() => {
    if (galleryPage >= totalPages) {
      setGalleryPage(Math.max(0, totalPages - 1));
    }
  }, [galleryPage, totalPages]);

  const paginatedParticipants = useMemo(() => {
    if (visibleParticipants.length <= GALLERY_PAGE_SIZE) return visibleParticipants;
    return visibleParticipants.slice(
      galleryPage * GALLERY_PAGE_SIZE,
      (galleryPage + 1) * GALLERY_PAGE_SIZE
    );
  }, [visibleParticipants, galleryPage]);

  // Selective Video Subscriptions for LiveKit 1,000+ scaling
  useEffect(() => {
    const room = livekitRoomRef.current;
    if (!room) return;

    const visibleUserIds = new Set(paginatedParticipants.map((p) => p.userId));
    if (pinnedSocketId) {
      const pinned = participants.find((p) => p.socketId === pinnedSocketId);
      if (pinned) visibleUserIds.add(pinned.userId);
    }
    if (activeSpeakerSocketId) {
      const active = participants.find((p) => p.socketId === activeSpeakerSocketId);
      if (active) visibleUserIds.add(active.userId);
    }

    for (const remote of room.remoteParticipants.values()) {
      for (const pub of remote.videoTrackPublications.values()) {
        if (pub.source === Track.Source.ScreenShare) {
          pub.setSubscribed(true);
        } else {
          const shouldSubscribe = !audioFirstMode && visibleUserIds.has(remote.identity);
          pub.setSubscribed(shouldSubscribe);
        }
      }
    }
  }, [
    paginatedParticipants,
    participants,
    pinnedSocketId,
    activeSpeakerSocketId,
    audioFirstMode,
  ]);

  const switchAudioDevice = async (deviceId: string) => {
    setActiveAudioId(deviceId);
    setShowMicMenu(false);
    try {
      const nextAudioStream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId ? { deviceId: { exact: deviceId } } : true,
      });
      const newTrack = nextAudioStream.getAudioTracks()[0];
      if (!newTrack) return;
      newTrack.enabled = !isMuted;

      const raw = rawCameraStreamRef.current;
      if (raw) {
        raw.getAudioTracks().forEach((t) => {
          raw.removeTrack(t);
          t.stop();
        });
        raw.addTrack(newTrack);
      }

      await replaceOutgoingAudioTrack(newTrack);
      if (livekitRoomRef.current) {
        await livekitRoomRef.current.switchActiveDevice('audioinput', deviceId).catch(() => undefined);
      }
      onNotify?.('Microphone switched', undefined, 'info');
    } catch {
      showTransientNotice('Could not switch microphone device.');
    }
  };

  const switchSpeakerDevice = async (deviceId: string) => {
    setActiveSpeakerDeviceId(deviceId);
    setShowMicMenu(false);
    if (livekitRoomRef.current && deviceId) {
      await livekitRoomRef.current.switchActiveDevice('audiooutput', deviceId).catch(() => undefined);
    }
    onNotify?.('Speaker updated', undefined, 'info');
  };

  const switchVideoDevice = async (deviceId: string) => {
    setActiveVideoId(deviceId);
    setShowCamMenu(false);
    try {
      const nextCamStream = await navigator.mediaDevices.getUserMedia({
        video: deviceId
          ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : { width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      const newVideoTrack = nextCamStream.getVideoTracks()[0];
      if (!newVideoTrack) return;
      newVideoTrack.enabled = !isCameraOff;

      const oldAudioTracks = rawCameraStreamRef.current?.getAudioTracks() || [];
      rawCameraStreamRef.current?.getVideoTracks().forEach((t) => t.stop());

      const combinedRaw = new MediaStream([newVideoTrack, ...oldAudioTracks]);
      rawCameraStreamRef.current = combinedRaw;

      pipelineRef.current?.destroy();
      const nextPipeline = createVirtualBackgroundPipeline(combinedRaw, virtualBg);
      pipelineRef.current = nextPipeline;

      if (!isScreenSharing) {
        setLocalDisplayStream(nextPipeline.stream);
        const outgoingTrack = nextPipeline.stream.getVideoTracks()[0] || newVideoTrack;
        await replaceOutgoingVideoTrack(outgoingTrack);
      }

      if (livekitRoomRef.current) {
        await livekitRoomRef.current.switchActiveDevice('videoinput', deviceId).catch(() => undefined);
      }
      onNotify?.('Camera switched', undefined, 'info');
    } catch {
      showTransientNotice('Could not switch camera device.');
    }
  };

  const toggleMute = async () => {
    if (isAudience) {
      showTransientNotice('Audience mode: Raise your hand to request stage speaker access.');
      return;
    }
    if (isMuted && !allowParticipantUnmute && !isHostOrCoHost) {
      showTransientNotice('Host has disabled participant unmuting.');
      return;
    }
    const nextMuted = !isMuted;
    rawCameraStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    if (livekitRoomRef.current) {
      const lp = livekitRoomRef.current.localParticipant;
      const existingPub = lp.getTrackPublication(Track.Source.Microphone);
      const localAudioTrack = rawCameraStreamRef.current?.getAudioTracks()[0];
      if (!nextMuted && !existingPub && localAudioTrack) {
        await lp.publishTrack(localAudioTrack, { source: Track.Source.Microphone }).catch(() => undefined);
      } else {
        await lp.setMicrophoneEnabled(!nextMuted).catch(() => undefined);
      }
    }
    setIsMuted(nextMuted);
    if (nextMuted && selfSocketId) {
      markSpeaking(selfSocketId, false);
    }
    sendWs('participant:update', { isMuted: nextMuted });
  };

  const toggleCamera = async () => {
    if (isAudience) {
      showTransientNotice('Audience mode: Only hosts and promoted stage speakers transmit video.');
      return;
    }
    if (isCameraOff && !allowParticipantVideo && !isHostOrCoHost) {
      showTransientNotice('Host has disabled participant cameras.');
      return;
    }
    const nextOff = !isCameraOff;
    rawCameraStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !nextOff;
    });
    if (livekitRoomRef.current) {
      const lp = livekitRoomRef.current.localParticipant;
      const existingPub = lp.getTrackPublication(Track.Source.Camera);
      const processedTrack = (pipelineRef.current?.stream || rawCameraStreamRef.current)?.getVideoTracks()[0];
      if (!nextOff && !existingPub && processedTrack) {
        await lp.publishTrack(processedTrack, { source: Track.Source.Camera }).catch(() => undefined);
      } else {
        await lp.setCameraEnabled(!nextOff).catch(() => undefined);
      }
    }
    setIsCameraOff(nextOff);
    sendWs('participant:update', { isCameraOff: nextOff });
  };

  const toggleScreenShare = async () => {
    if (isScreenSharing) {
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      setIsScreenSharing(false);
      if (pipelineRef.current) {
        setLocalDisplayStream(pipelineRef.current.stream);
        const camTrack = pipelineRef.current.stream.getVideoTracks()[0] || null;
        await replaceOutgoingVideoTrack(camTrack);
      }
      if (livekitRoomRef.current) {
        await livekitRoomRef.current.localParticipant.setScreenShareEnabled(false);
      }
      sendWs('participant:update', { isScreenSharing: false });
      return;
    }

    await startScreenShareInternal();
  };

  const toggleHandRaise = () => {
    const next = !isHandRaised;
    setIsHandRaised(next);
    sendWs('participant:update', { isHandRaised: next });
  };

  const blobToBase64 = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const str = String(reader.result || '');
        resolve(str.includes(',') ? str.split(',')[1] : str);
      };
      reader.onerror = () => reject(new Error('Failed to read recording buffer.'));
      reader.readAsDataURL(blob);
    });

  const toggleRecording = async () => {
    if (isRecording) {
      if (activeEgressRef.current) {
        const eg = activeEgressRef.current;
        activeEgressRef.current = null;
        try {
          const durationSeconds = Math.max(1, Math.round((Date.now() - eg.startedAt) / 1000));
          const res = await api.stopEgressRecording(meeting.meetingCode, {
            egressId: eg.egressId,
            durationSeconds,
            filepath: eg.filepath,
          });
          onRecordingSaved(res.recording);
          onNotify?.('Cloud recording saved', 'MP4 recording stored in S3.', 'success');
        } catch (err) {
          showTransientNotice(
            err instanceof Error ? err.message : 'Unable to finalize cloud egress recording.'
          );
        }
        sendWs('host:recording-state', { isRecording: false });
        return;
      }

      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      sendWs('host:recording-state', { isRecording: false });
      return;
    }

    if (livekitEgressConfigured && isHostOrCoHost) {
      try {
        const eg = await api.startEgressRecording(meeting.meetingCode);
        activeEgressRef.current = { ...eg, startedAt: Date.now() };
        sendWs('host:recording-state', { isRecording: true });
        showTransientNotice('LiveKit Cloud Egress recording started.');
        return;
      } catch {
        // Fallback to browser MediaRecorder if cloud egress cannot initialize
      }
    }

    const sourceStream = screenStreamRef.current || pipelineRef.current?.stream || rawCameraStreamRef.current;
    if (!sourceStream) {
      showTransientNotice('Start camera or screen share to record this meeting.');
      return;
    }

    try {
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
        ? 'video/webm;codecs=vp9,opus'
        : 'video/webm';
      const recorder = new MediaRecorder(sourceStream, { mimeType });
      recordingChunksRef.current = [];
      recordingStartTimeRef.current = Date.now();

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordingChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        const blob = new Blob(recordingChunksRef.current, { type: 'video/webm' });
        const blobUrl = URL.createObjectURL(blob);
        const durationSeconds = Math.max(
          1,
          Math.round((Date.now() - recordingStartTimeRef.current) / 1000)
        );
        try {
          const base64Data =
            blob.size > 0 && blob.size <= 24 * 1024 * 1024
              ? await blobToBase64(blob).catch(() => undefined)
              : undefined;
          const res = await api.saveRecordingMetadata(meeting.meetingCode, {
            durationSeconds,
            sizeBytes: blob.size,
            format: 'video/webm',
            base64Data,
          });
          onRecordingSaved({ ...res.recording, localBlobUrl: blobUrl });
          onNotify?.('Recording saved', 'Available in History & Recordings.', 'success');
          showTransientNotice('Recording saved to History & Recordings.');
        } catch {
          showTransientNotice('Recording saved locally.');
        }
      };

      recorder.start(1000);
      mediaRecorderRef.current = recorder;
      sendWs('host:recording-state', { isRecording: true });
    } catch {
      showTransientNotice('Browser MediaRecorder could not initialize on this stream.');
    }
  };

  const copyMeetingDetails = () => {
    const text = `MeetPro Meeting: ${meeting.title}\nID: ${meeting.meetingCode}${
      passcode ? `\nPasscode: ${passcode}` : ''
    }\nJoin: ${window.location.origin}/?join=${meeting.meetingCode}`;
    void navigator.clipboard.writeText(text);
    setCopiedInvite(true);
    onNotify?.('Invite link copied', `Meeting ID ${meeting.meetingCode}`, 'success');
    setTimeout(() => setCopiedInvite(false), 1800);
  };

  const handleTogglePin = useCallback((socketId: string) => {
    setPinnedSocketId((cur) => (cur === socketId ? null : socketId));
  }, []);

  const activeBreakoutName = useMemo(() => {
    if (!breakoutOpen || !myBreakoutId) return null;
    return breakoutRooms.find((r) => r.id === myBreakoutId)?.name || 'Breakout Room';
  }, [breakoutOpen, myBreakoutId, breakoutRooms]);

  const mics = useMemo(() => devices.filter((d) => d.kind === 'audioinput'), [devices]);
  const speakers = useMemo(() => devices.filter((d) => d.kind === 'audiooutput'), [devices]);
  const cameras = useMemo(() => devices.filter((d) => d.kind === 'videoinput'), [devices]);
  const openPollsCount = useMemo(() => polls.filter((p) => !p.isClosed).length, [polls]);

  // Error State
  if (roomError) {
    return (
      <div className="fixed inset-0 z-50 bg-slate-950 text-white flex items-center justify-center p-6">
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center space-y-4 shadow-2xl"
        >
          <div className="w-11 h-11 rounded-full bg-red-600/20 text-red-400 flex items-center justify-center mx-auto">
            <AlertCircle className="w-5 h-5" />
          </div>
          <h2 className="text-lg font-display font-bold">Meeting Unavailable</h2>
          <p className="text-sm text-slate-300">{roomError}</p>
          <button
            type="button"
            onClick={onLeave}
            className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-xs font-semibold text-white active:scale-[0.98]"
          >
            Return to Workspace
          </button>
        </motion.div>
      </div>
    );
  }

  // Waiting Room Screen
  if (inWaitingRoom) {
    return (
      <div className="fixed inset-0 z-50 bg-slate-950 text-white flex items-center justify-center p-6 overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-24 opacity-40 animate-gradient-drift"
          style={{
            background:
              'radial-gradient(600px circle at 25% 30%, rgba(37, 99, 235, 0.28), transparent 60%), radial-gradient(600px circle at 75% 75%, rgba(16, 185, 129, 0.14), transparent 60%)',
          }}
        />
        <motion.div
          initial={{ opacity: 0, y: 12, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
          className="relative z-10 max-w-md w-full bg-slate-900/90 backdrop-blur-md border border-slate-800 rounded-2xl p-8 text-center space-y-5 shadow-2xl"
        >
          <div className="w-14 h-14 rounded-2xl bg-blue-600/20 border border-blue-500/30 text-blue-400 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>

          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-xs font-medium text-amber-300">
              <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
              <span>Waiting for host admission</span>
            </div>
            <h2 className="text-xl font-display font-bold">{meeting.title}</h2>
            <p className="text-xs text-slate-300 leading-relaxed">
              Please wait — <strong className="text-white">{meeting.hostName}</strong> has been
              notified and will let you into the room shortly.
            </p>
          </div>

          <div className="py-2.5 px-4 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between text-xs">
            <span className="text-slate-400">Meeting ID</span>
            <span className="font-mono text-slate-200 tabular-nums">{meeting.meetingCode}</span>
          </div>

          <button
            type="button"
            onClick={onLeave}
            className="w-full py-2.5 px-4 rounded-lg border border-slate-700 text-xs font-semibold text-slate-200 hover:bg-slate-800 transition-colors active:scale-[0.98]"
          >
            Leave Waiting Room
          </button>
        </motion.div>
      </div>
    );
  }

  const gridCols =
    paginatedParticipants.length <= 1
      ? 'grid-cols-1 max-w-4xl mx-auto'
      : paginatedParticipants.length <= 2
        ? 'grid-cols-1 md:grid-cols-2'
        : paginatedParticipants.length <= 4
          ? 'grid-cols-1 sm:grid-cols-2'
          : 'grid-cols-2 lg:grid-cols-3';

  return (
    <div className="fixed inset-0 z-40 bg-slate-950 text-white flex flex-col">
      {/* Top Meeting Bar */}
      <header className="h-14 px-3 sm:px-4 border-b border-slate-800 bg-slate-900/95 flex items-center justify-between gap-3 shrink-0 relative">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setShowInviteInfo((v) => !v)}
            className="flex items-center gap-2 px-2.5 py-1 rounded-lg hover:bg-slate-800 text-left min-w-0 transition-colors"
          >
            {isLocked ? (
              <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            ) : (
              <Shield className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            )}
            <span className="text-sm font-semibold truncate">{meeting.title}</span>
            <span className="hidden sm:inline text-xs font-mono text-slate-400 shrink-0">
              {meeting.meetingCode}
            </span>
          </button>

          {/* Live Meeting Status & Elapsed Timer */}
          <div className="hidden md:flex items-center gap-2 px-2.5 py-1 rounded-md bg-slate-800/80 text-[11px] font-mono tabular-nums text-slate-300 shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            <span>{formatElapsed(meetingSeconds)}</span>
          </div>

          {/* Connection Quality Indicator */}
          <div
            title={
              rttMs !== null
                ? `Network: ${connectionQuality} (${rttMs}ms) · ${
                    connectionMode === 'livekit' ? 'LiveKit SFU' : 'WebRTC Mesh'
                  }`
                : 'Checking connection quality'
            }
            className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-800/60 text-[11px] text-slate-300 shrink-0"
          >
            <ConnectionSignalBars quality={connectionQuality} />
            <span className="hidden lg:inline capitalize">
              {connectionMode === 'livekit' ? 'LiveKit' : 'WebRTC'}
            </span>
            {rttMs !== null && (
              <span className="font-mono tabular-nums text-slate-400">{rttMs}ms</span>
            )}
          </div>

          {scaleMode === 'large' && (
            <span className="hidden xl:inline-flex items-center gap-1 text-[11px] font-medium text-blue-300 shrink-0">
              <Radio className="w-3.5 h-3.5" />
              Large Stage Mode
            </span>
          )}

          {isRecording && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-red-600/20 border border-red-500/40 text-xs font-mono tabular-nums text-red-300 shrink-0">
              <CircleDot className="w-3.5 h-3.5 text-red-500 animate-pulse" />
              <span>REC {formatElapsed(recordingSeconds)}</span>
            </div>
          )}

          {activeBreakoutName && (
            <span className="text-xs font-medium text-blue-300 truncate">
              {activeBreakoutName}
              {breakoutEndsAt
                ? ` · ${Math.max(1, Math.ceil((breakoutEndsAt - Date.now()) / 60000))}m left`
                : ''}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setAudioFirstMode((v) => !v)}
            title="Audio-First Mode (pauses incoming video streams to save bandwidth)"
            className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
              audioFirstMode
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'bg-slate-800 text-slate-300 hover:text-white'
            }`}
          >
            <Headphones className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">{audioFirstMode ? 'Audio-First On' : 'Audio-First'}</span>
          </button>

          {totalPages > 1 && viewMode === 'gallery' && !whiteboardOpen && (
            <div className="hidden sm:flex items-center gap-1 bg-slate-800 rounded-lg px-1.5 py-0.5 text-xs">
              <button
                type="button"
                disabled={galleryPage === 0}
                onClick={() => setGalleryPage((p) => Math.max(0, p - 1))}
                aria-label="Previous gallery page"
                className="p-1 text-slate-300 hover:text-white disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="font-mono tabular-nums text-[11px] px-1">
                {galleryPage + 1}/{totalPages}
              </span>
              <button
                type="button"
                disabled={galleryPage >= totalPages - 1}
                onClick={() => setGalleryPage((p) => Math.min(totalPages - 1, p + 1))}
                aria-label="Next gallery page"
                className="p-1 text-slate-300 hover:text-white disabled:opacity-40"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="flex items-center gap-1 p-0.5 bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setViewMode('gallery');
                setWhiteboardOpen(false);
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                viewMode === 'gallery' && !whiteboardOpen
                  ? 'bg-slate-700 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Gallery
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode('speaker');
                setWhiteboardOpen(false);
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                viewMode === 'speaker' && !whiteboardOpen
                  ? 'bg-slate-700 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Speaker
            </button>
          </div>
        </div>

        <AnimatePresence>
          {showInviteInfo && (
            <motion.div
              initial={{ opacity: 0, y: -6, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.97 }}
              transition={{ duration: 0.15 }}
              className="absolute top-14 left-4 z-50 w-72 bg-slate-900 border border-slate-700 rounded-xl p-4 shadow-xl space-y-2.5"
            >
              <p className="text-xs font-semibold text-white">{meeting.title}</p>
              <div className="text-xs text-slate-300 space-y-1 font-mono">
                <p>Meeting ID: {meeting.meetingCode}</p>
                {passcode && <p>Passcode: {passcode}</p>}
                {recordingStartedBy && <p>Recording by: {recordingStartedBy}</p>}
                <p>Scale Mode: {scaleMode}</p>
              </div>
              <button
                type="button"
                onClick={copyMeetingDetails}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold active:scale-[0.98]"
              >
                {copiedInvite ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedInvite ? 'Copied Invitation' : 'Copy Invite Link'}</span>
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      {/* Main Stage + Optional Side Panel */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        <div className="flex-1 p-3 sm:p-4 relative min-w-0 flex flex-col">
          {/* Reconnecting Banner */}
          <AnimatePresence>
            {isReconnecting && (
              <motion.div
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="mb-3 mx-auto px-4 py-1.5 rounded-lg bg-amber-950/90 border border-amber-500/40 text-xs text-amber-200 flex items-center gap-2 shadow-md shrink-0"
              >
                <WifiOff className="w-3.5 h-3.5 animate-pulse" />
                <span>Reconnecting to meeting room...</span>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Recording Privacy Consent Banner */}
          <AnimatePresence>
            {isRecording && (
              <motion.div
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="mb-3 mx-auto px-4 py-1.5 rounded-lg bg-red-950/90 border border-red-500/40 text-xs text-red-100 flex items-center gap-2 shadow-md shrink-0"
              >
                <CircleDot className="w-3.5 h-3.5 text-red-400 animate-pulse shrink-0" />
                <span>
                  This meeting is being recorded by {recordingStartedBy || 'Host'}. Continuing
                  implies consent.
                </span>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Active Screen Share Banner */}
          <AnimatePresence>
            {isScreenSharing && (
              <motion.div
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="mb-3 mx-auto px-4 py-1.5 rounded-lg bg-emerald-950/90 border border-emerald-500/40 text-xs flex items-center gap-3 shadow-md shrink-0"
              >
                <span className="text-emerald-300 font-medium flex items-center gap-1.5">
                  <MonitorUp className="w-3.5 h-3.5" />
                  You are sharing your screen
                </span>
                <button
                  type="button"
                  onClick={() => void toggleScreenShare()}
                  className="px-2.5 py-1 rounded bg-red-600 hover:bg-red-700 text-white font-semibold text-[11px]"
                >
                  Stop Share
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {noticeBanner && (
              <motion.div
                initial={{ opacity: 0, y: -10, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.97 }}
                transition={{ duration: 0.16 }}
                className="absolute top-4 left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-lg bg-slate-800/95 backdrop-blur-xs border border-slate-700 text-xs font-medium text-white shadow-lg"
              >
                {noticeBanner}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Floating Emoji Reactions */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden z-30">
            {reactions.map((r) => (
              <div
                key={r.id}
                style={{ left: `${r.leftPercent}%` }}
                className="absolute bottom-8 flex flex-col items-center animate-float-reaction"
              >
                <span className="text-3xl">{r.emoji}</span>
                <span className="text-[11px] font-medium text-white bg-black/60 px-2 py-0.5 rounded mt-1">
                  {r.senderName}
                </span>
              </div>
            ))}
          </div>

          {whiteboardOpen ? (
            <WhiteboardOverlay
              elements={whiteboardElements}
              selfUserId={user.id}
              selfUserName={user.fullName}
              canEdit={allowParticipantWhiteboard || isHostOrCoHost}
              onAddElement={(el) => {
                setWhiteboardElements((prev) => [...prev, el]);
                sendWs('whiteboard:add', { element: el });
              }}
              onUndo={() => sendWs('whiteboard:undo')}
              onClear={() => sendWs('whiteboard:clear')}
              onSaveSnapshot={() => sendWs('whiteboard:save')}
              onClose={() => setWhiteboardOpen(false)}
            />
          ) : viewMode === 'speaker' && visibleParticipants.length > 1 ? (
            <div className="flex-1 flex flex-col gap-3 min-h-0">
              {(() => {
                const pinned = pinnedSocketId
                  ? visibleParticipants.find((p) => p.socketId === pinnedSocketId)
                  : undefined;
                const activeSpeaker = activeSpeakerSocketId
                  ? visibleParticipants.find((p) => p.socketId === activeSpeakerSocketId && !p.isMuted)
                  : undefined;
                const spotlight =
                  pinned ||
                  visibleParticipants.find((p) => p.isScreenSharing) ||
                  activeSpeaker ||
                  visibleParticipants.find((p) => p.socketId !== selfSocketId) ||
                  visibleParticipants[0];
                const others = visibleParticipants
                  .filter((p) => p.socketId !== spotlight.socketId)
                  .slice(0, 12);
                return (
                  <>
                    <div className="flex-1 min-h-0">
                      <VideoStreamTile
                        participant={spotlight}
                        isLocal={spotlight.socketId === selfSocketId}
                        isPinned={spotlight.socketId === pinnedSocketId}
                        isSpeaking={Boolean(speakingSocketIds[spotlight.socketId])}
                        isSpeakingSpotlight
                        audioFirstMode={audioFirstMode}
                        speakerDeviceId={activeSpeakerDeviceId}
                        onTogglePin={handleTogglePin}
                        stream={
                          spotlight.socketId === selfSocketId
                            ? localDisplayStream
                            : remoteStreams[spotlight.socketId] ||
                              remoteStreams[`lk:${spotlight.userId}`] ||
                              null
                        }
                      />
                    </div>
                    <div className="h-32 flex gap-3 overflow-x-auto shrink-0">
                      {others.map((p) => (
                        <div key={p.socketId} className="w-52 shrink-0 h-full">
                          <VideoStreamTile
                            participant={p}
                            isLocal={p.socketId === selfSocketId}
                            isPinned={p.socketId === pinnedSocketId}
                            isSpeaking={Boolean(speakingSocketIds[p.socketId])}
                            audioFirstMode={audioFirstMode}
                            speakerDeviceId={activeSpeakerDeviceId}
                            onTogglePin={handleTogglePin}
                            stream={
                              p.socketId === selfSocketId
                                ? localDisplayStream
                                : remoteStreams[p.socketId] || remoteStreams[`lk:${p.userId}`] || null
                            }
                          />
                        </div>
                      ))}
                    </div>
                  </>
                );
              })()}
            </div>
          ) : (
            <div className={`flex-1 grid ${gridCols} gap-3 min-h-0 auto-rows-fr`}>
              {paginatedParticipants.map((p) => {
                const isLocal = p.socketId === selfSocketId;
                const stream = isLocal
                  ? localDisplayStream
                  : remoteStreams[p.socketId] || remoteStreams[`lk:${p.userId}`] || null;
                return (
                  <VideoStreamTile
                    key={p.socketId}
                    participant={p}
                    isLocal={isLocal}
                    isPinned={p.socketId === pinnedSocketId}
                    isSpeaking={Boolean(speakingSocketIds[p.socketId])}
                    audioFirstMode={audioFirstMode}
                    speakerDeviceId={activeSpeakerDeviceId}
                    onTogglePin={handleTogglePin}
                    stream={stream}
                  />
                );
              })}
            </div>
          )}

          {/* Live Captions Overlay (English + Bangla + Privacy Notice) */}
          <AnimatePresence>
            {captionsEnabled && (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                className="mt-3 mx-auto max-w-2xl w-full px-4 py-2.5 rounded-xl bg-black/85 border border-slate-700/80 text-xs text-slate-100 space-y-1.5 shrink-0"
              >
                <div className="flex items-center justify-between gap-2 pb-1 border-b border-slate-800 text-[10px] text-slate-400">
                  <span>Live speech recognition via browser audio service</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setCaptionLang('en-US')}
                      className={`px-2 py-0.5 rounded ${
                        captionLang === 'en-US'
                          ? 'bg-blue-600 text-white font-semibold'
                          : 'bg-slate-800 text-slate-300 hover:text-white'
                      }`}
                    >
                      English
                    </button>
                    <button
                      type="button"
                      onClick={() => setCaptionLang('bn-BD')}
                      className={`px-2 py-0.5 rounded ${
                        captionLang === 'bn-BD'
                          ? 'bg-blue-600 text-white font-semibold'
                          : 'bg-slate-800 text-slate-300 hover:text-white'
                      }`}
                    >
                      বাংলা
                    </button>
                  </div>
                </div>
                {liveCaptions.length === 0 ? (
                  <p className="text-slate-400 text-center">
                    Live captions listening ({captionLang === 'bn-BD' ? 'Bangla' : 'English'})...
                    Speak while unmuted to transcribe.
                  </p>
                ) : (
                  liveCaptions.slice(-2).map((c) => (
                    <p key={c.id} className="leading-relaxed">
                      <strong className="text-blue-300 font-semibold">{c.speakerName}:</strong>{' '}
                      <span className={c.isFinal ? 'text-white' : 'text-slate-300 italic'}>
                        {c.text}
                      </span>
                    </p>
                  ))
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <AnimatePresence>
          {sidePanel !== 'none' && (
            <motion.aside
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 24 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="w-full sm:w-80 lg:w-96 shrink-0 h-full z-30 absolute sm:static inset-0"
            >
              {sidePanel === 'participants' && (
                <ParticipantsPanel
                  participants={participants}
                  waiting={waiting}
                  selfSocketId={selfSocketId}
                  isHostOrCoHost={isHostOrCoHost}
                  allowParticipantUnmute={allowParticipantUnmute}
                  pinnedSocketId={pinnedSocketId}
                  speakingSocketIds={speakingSocketIds}
                  onPinUser={handleTogglePin}
                  onMuteAll={(allow) => sendWs('host:mute-all', { allowUnmute: allow })}
                  onMuteUser={(sid) => sendWs('host:mute-user', { targetSocketId: sid })}
                  onDisableVideo={(sid) => sendWs('host:disable-video', { targetSocketId: sid })}
                  onSetRole={(sid, role) => sendWs('host:set-role', { targetSocketId: sid, role })}
                  onKickUser={(sid) => sendWs('host:kick', { targetSocketId: sid })}
                  onWaitingAction={(sid, admit) =>
                    sendWs('host:waiting-action', { targetSocketId: sid, admit })
                  }
                  onClose={() => setSidePanel('none')}
                />
              )}

              {sidePanel === 'chat' && (
                <ChatPanel
                  messages={chatMessages}
                  participants={participants}
                  selfUserId={user.id}
                  meetingCode={meeting.meetingCode}
                  allowParticipantChat={allowParticipantChat}
                  isHostOrCoHost={isHostOrCoHost}
                  onSendMessage={(content, recipientId, recipientName, attachment?: MeetingFileAttachment) =>
                    sendWs('chat:send', { content, recipientId, recipientName, attachment })
                  }
                  onNotify={onNotify}
                  onClose={() => setSidePanel('none')}
                />
              )}

              {sidePanel === 'polls' && (
                <PollsPanel
                  polls={polls}
                  selfUserId={user.id}
                  isHostOrCoHost={isHostOrCoHost}
                  onCreatePoll={(question, options) => sendWs('poll:create', { question, options })}
                  onVotePoll={(pollId, optionId) => sendWs('poll:vote', { pollId, optionId })}
                  onClosePoll={(pollId) => sendWs('poll:close', { pollId })}
                  onClose={() => setSidePanel('none')}
                />
              )}

              {sidePanel === 'breakout' && (
                <BreakoutRoomsPanel
                  rooms={breakoutRooms}
                  isOpen={breakoutOpen}
                  endsAt={breakoutEndsAt}
                  participants={participants}
                  selfUserId={user.id}
                  selfBreakoutRoomId={selfParticipant?.breakoutRoomId || null}
                  isHostOrCoHost={isHostOrCoHost}
                  onConfigure={(rooms, open, durationMinutes) =>
                    sendWs('host:breakout-configure', { rooms, open, durationMinutes })
                  }
                  onBroadcast={(message) => sendWs('host:breakout-broadcast', { message })}
                  onSwitchBreakout={(roomId) =>
                    sendWs('participant:breakout-switch', { breakoutRoomId: roomId })
                  }
                  onClose={() => setSidePanel('none')}
                />
              )}
            </motion.aside>
          )}
        </AnimatePresence>
      </div>

      {/* Bottom Meeting Controls Bar */}
      <footer className="px-3 sm:px-6 py-2.5 border-t border-slate-800 bg-slate-900 flex flex-wrap items-center justify-between gap-2 shrink-0 relative">
        {/* Left: Media + Device Selectors + Virtual BG */}
        <div className="flex items-center gap-1 sm:gap-1.5">
          {/* Mic + Speaker Selector */}
          <div className="relative flex items-center">
            <button
              type="button"
              onClick={() => void toggleMute()}
              className={`flex flex-col items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-l-lg text-[11px] font-medium transition-all active:scale-95 ${
                isAudience
                  ? 'bg-slate-800/70 text-slate-400'
                  : isMuted
                    ? 'bg-red-600/20 text-red-400 hover:bg-red-600/30'
                    : 'text-slate-200 hover:bg-slate-800'
              }`}
            >
              {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              <span>{isAudience ? 'Audience' : isMuted ? 'Unmute' : 'Mute'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowMicMenu((v) => !v);
                setShowCamMenu(false);
                setShowBgPicker(false);
              }}
              aria-label="Select microphone and speaker"
              className="self-stretch px-1 rounded-r-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>

            <AnimatePresence>
              {showMicMenu && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.97 }}
                  transition={{ duration: 0.14 }}
                  className="absolute bottom-14 left-0 z-50 w-64 bg-slate-900 border border-slate-700 rounded-xl p-1.5 shadow-xl space-y-0.5 max-h-72 overflow-y-auto"
                >
                  <p className="px-2.5 py-1 text-[11px] font-semibold text-slate-400">
                    Select Microphone
                  </p>
                  {mics.length === 0 ? (
                    <p className="px-2.5 py-1.5 text-xs text-slate-400">Default Microphone</p>
                  ) : (
                    mics.map((m) => (
                      <button
                        key={m.deviceId}
                        type="button"
                        onClick={() => void switchAudioDevice(m.deviceId)}
                        className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs truncate ${
                          activeAudioId === m.deviceId
                            ? 'bg-blue-600 text-white font-semibold'
                            : 'text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        {m.label || 'Microphone'}
                      </button>
                    ))
                  )}

                  <div className="my-1 border-t border-slate-800" />
                  <p className="px-2.5 py-1 text-[11px] font-semibold text-slate-400">
                    Select Speaker
                  </p>
                  {speakers.length === 0 ? (
                    <p className="px-2.5 py-1.5 text-xs text-slate-400">Default Speaker</p>
                  ) : (
                    speakers.map((s) => (
                      <button
                        key={s.deviceId}
                        type="button"
                        onClick={() => void switchSpeakerDevice(s.deviceId)}
                        className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs truncate ${
                          activeSpeakerDeviceId === s.deviceId
                            ? 'bg-blue-600 text-white font-semibold'
                            : 'text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        {s.label || 'Speaker'}
                      </button>
                    ))
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Camera + Selector */}
          <div className="relative flex items-center">
            <button
              type="button"
              onClick={() => void toggleCamera()}
              className={`flex flex-col items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-l-lg text-[11px] font-medium transition-all active:scale-95 ${
                isAudience
                  ? 'bg-slate-800/70 text-slate-400'
                  : isCameraOff
                    ? 'bg-red-600/20 text-red-400 hover:bg-red-600/30'
                    : 'text-slate-200 hover:bg-slate-800'
              }`}
            >
              {isCameraOff ? <VideoOff className="w-4 h-4" /> : <Video className="w-4 h-4" />}
              <span>{isCameraOff ? 'Start Video' : 'Stop Video'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowCamMenu((v) => !v);
                setShowMicMenu(false);
                setShowBgPicker(false);
              }}
              aria-label="Select camera"
              className="self-stretch px-1 rounded-r-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>

            <AnimatePresence>
              {showCamMenu && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.97 }}
                  transition={{ duration: 0.14 }}
                  className="absolute bottom-14 left-0 z-50 w-60 bg-slate-900 border border-slate-700 rounded-xl p-1.5 shadow-xl space-y-0.5"
                >
                  <p className="px-2.5 py-1 text-[11px] font-semibold text-slate-400">
                    Select Camera
                  </p>
                  {cameras.length === 0 ? (
                    <p className="px-2.5 py-1.5 text-xs text-slate-400">Default Camera</p>
                  ) : (
                    cameras.map((c) => (
                      <button
                        key={c.deviceId}
                        type="button"
                        onClick={() => void switchVideoDevice(c.deviceId)}
                        className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs truncate ${
                          activeVideoId === c.deviceId
                            ? 'bg-blue-600 text-white font-semibold'
                            : 'text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        {c.label || 'Camera'}
                      </button>
                    ))
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Virtual Background Picker */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowBgPicker((v) => !v);
                setShowMicMenu(false);
                setShowCamMenu(false);
              }}
              className={`flex flex-col items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-lg text-[11px] font-medium transition-all active:scale-95 ${
                virtualBg !== 'none'
                  ? 'bg-blue-600/20 text-blue-300'
                  : 'text-slate-200 hover:bg-slate-800'
              }`}
            >
              <Sparkles className="w-4 h-4" />
              <span className="hidden sm:inline">Background</span>
            </button>

            <AnimatePresence>
              {showBgPicker && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.97 }}
                  transition={{ duration: 0.14 }}
                  className="absolute bottom-14 left-0 z-50 w-56 bg-slate-900 border border-slate-700 rounded-xl p-2 shadow-xl space-y-1"
                >
                  <p className="px-2 py-1 text-[11px] font-semibold text-slate-400">
                    Virtual Backgrounds
                  </p>
                  {VIRTUAL_BACKGROUNDS.map((bg) => (
                    <button
                      key={bg.id}
                      type="button"
                      onClick={() => {
                        setVirtualBg(bg.id);
                        setShowBgPicker(false);
                      }}
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                        virtualBg === bg.id
                          ? 'bg-blue-600 text-white font-semibold'
                          : 'text-slate-200 hover:bg-slate-800'
                      }`}
                    >
                      {bg.label}
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Center: Collaboration Tools */}
        <div className="flex items-center gap-1 sm:gap-1.5">
          {isHostOrCoHost && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowSecurityMenu((v) => !v)}
                className="flex flex-col items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-slate-200 hover:bg-slate-800 transition-all active:scale-95"
              >
                <Shield className="w-4 h-4" />
                <span className="hidden md:inline">Security</span>
              </button>
              <AnimatePresence>
                {showSecurityMenu && (
                  <motion.div
                    initial={{ opacity: 0, y: 6, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.97 }}
                    transition={{ duration: 0.14 }}
                    className="absolute bottom-14 left-0 z-50 w-64 bg-slate-900 border border-slate-700 rounded-xl p-3 shadow-xl space-y-2.5 text-xs"
                  >
                    <label className="flex items-center justify-between cursor-pointer">
                      <span>Lock Meeting</span>
                      <input
                        type="checkbox"
                        checked={isLocked}
                        onChange={(e) => sendWs('host:settings', { isLocked: e.target.checked })}
                        className="accent-blue-600"
                      />
                    </label>
                    <label className="flex items-center justify-between cursor-pointer">
                      <span>Waiting Room</span>
                      <input
                        type="checkbox"
                        checked={waitingRoomEnabled}
                        onChange={(e) =>
                          sendWs('host:settings', { waitingRoomEnabled: e.target.checked })
                        }
                        className="accent-blue-600"
                      />
                    </label>
                    <label className="flex items-center justify-between cursor-pointer">
                      <span>Large Stage Mode (1,000+)</span>
                      <input
                        type="checkbox"
                        checked={scaleMode === 'large'}
                        onChange={(e) =>
                          sendWs('host:settings', {
                            scaleMode: e.target.checked ? 'large' : 'standard',
                            audioFirstMode: e.target.checked,
                          })
                        }
                        className="accent-blue-600"
                      />
                    </label>
                    <label className="flex items-center justify-between cursor-pointer">
                      <span>Allow Participant Video</span>
                      <input
                        type="checkbox"
                        checked={allowParticipantVideo}
                        onChange={(e) =>
                          sendWs('host:settings', { allowParticipantVideo: e.target.checked })
                        }
                        className="accent-blue-600"
                      />
                    </label>
                    <label className="flex items-center justify-between cursor-pointer">
                      <span>Allow Screen Share</span>
                      <input
                        type="checkbox"
                        checked={allowParticipantScreenShare}
                        onChange={(e) =>
                          sendWs('host:settings', { allowParticipantScreenShare: e.target.checked })
                        }
                        className="accent-blue-600"
                      />
                    </label>
                    <label className="flex items-center justify-between cursor-pointer">
                      <span>Allow Participant Chat</span>
                      <input
                        type="checkbox"
                        checked={allowParticipantChat}
                        onChange={(e) =>
                          sendWs('host:settings', { allowParticipantChat: e.target.checked })
                        }
                        className="accent-blue-600"
                      />
                    </label>
                    <label className="flex items-center justify-between cursor-pointer">
                      <span>Allow Whiteboard Edit</span>
                      <input
                        type="checkbox"
                        checked={allowParticipantWhiteboard}
                        onChange={(e) =>
                          sendWs('host:settings', { allowParticipantWhiteboard: e.target.checked })
                        }
                        className="accent-blue-600"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        sendWs('host:mute-all', { allowUnmute: true });
                        setShowSecurityMenu(false);
                      }}
                      className="w-full py-1.5 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-left font-medium"
                    >
                      Mute All Participants
                    </button>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!announcementText.trim()) return;
                        sendWs('host:announcement', { message: announcementText.trim() });
                        setAnnouncementText('');
                        setShowSecurityMenu(false);
                      }}
                      className="pt-2 border-t border-slate-800 flex gap-1.5"
                    >
                      <input
                        type="text"
                        value={announcementText}
                        onChange={(e) => setAnnouncementText(e.target.value)}
                        placeholder="Announce to room..."
                        className="flex-1 px-2 py-1 rounded bg-slate-800 border border-slate-700 text-[11px] text-white"
                      />
                      <button
                        type="submit"
                        className="px-2 py-1 rounded bg-blue-600 text-white text-[11px] font-semibold"
                      >
                        Send
                      </button>
                    </form>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          <button
            type="button"
            onClick={() => setSidePanel((p) => (p === 'participants' ? 'none' : 'participants'))}
            className={`relative flex flex-col items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-all active:scale-95 ${
              sidePanel === 'participants'
                ? 'bg-slate-800 text-blue-400'
                : 'text-slate-200 hover:bg-slate-800'
            }`}
          >
            <Users className="w-4 h-4" />
            <span className="hidden md:inline font-mono tabular-nums">
              People ({participants.length})
            </span>
            {isHostOrCoHost && waiting.length > 0 && (
              <span className="absolute top-1 right-1.5 w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setUnreadChat(0);
              setSidePanel((p) => (p === 'chat' ? 'none' : 'chat'));
            }}
            className={`relative flex flex-col items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-all active:scale-95 ${
              sidePanel === 'chat'
                ? 'bg-slate-800 text-blue-400'
                : 'text-slate-200 hover:bg-slate-800'
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            <span className="hidden md:inline">Chat</span>
            {unreadChat > 0 && (
              <span className="absolute top-0.5 right-1 px-1 min-w-[16px] h-4 rounded-full bg-blue-600 text-white text-[10px] font-mono flex items-center justify-center">
                {unreadChat}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => void toggleScreenShare()}
            className={`flex flex-col items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-all active:scale-95 ${
              isScreenSharing
                ? 'bg-emerald-600/20 text-emerald-400'
                : 'text-slate-200 hover:bg-slate-800'
            }`}
          >
            <MonitorUp className="w-4 h-4" />
            <span className="hidden md:inline">{isScreenSharing ? 'Stop Share' : 'Share'}</span>
          </button>

          <button
            type="button"
            onClick={() => setWhiteboardOpen((w) => !w)}
            className={`flex flex-col items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-all active:scale-95 ${
              whiteboardOpen
                ? 'bg-blue-600/20 text-blue-400'
                : 'text-slate-200 hover:bg-slate-800'
            }`}
          >
            <PenTool className="w-4 h-4" />
            <span className="hidden lg:inline">Whiteboard</span>
          </button>

          <button
            type="button"
            onClick={() => setSidePanel((p) => (p === 'polls' ? 'none' : 'polls'))}
            className={`relative flex flex-col items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-all active:scale-95 ${
              sidePanel === 'polls'
                ? 'bg-slate-800 text-blue-400'
                : 'text-slate-200 hover:bg-slate-800'
            }`}
          >
            <BarChart3 className="w-4 h-4" />
            <span className="hidden lg:inline">Polls</span>
            {openPollsCount > 0 && (
              <span className="absolute top-0.5 right-1 px-1 min-w-[16px] h-4 rounded-full bg-emerald-600 text-white text-[10px] font-mono flex items-center justify-center">
                {openPollsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setCaptionsEnabled((c) => !c)}
            className={`flex flex-col items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-all active:scale-95 ${
              captionsEnabled
                ? 'bg-blue-600/20 text-blue-400'
                : 'text-slate-200 hover:bg-slate-800'
            }`}
          >
            <Captions className="w-4 h-4" />
            <span className="hidden xl:inline">Captions</span>
          </button>

          <button
            type="button"
            onClick={() => void toggleRecording()}
            className={`flex flex-col items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-all active:scale-95 ${
              isRecording
                ? 'bg-red-600/20 text-red-400'
                : 'text-slate-200 hover:bg-slate-800'
            }`}
          >
            <CircleDot className="w-4 h-4" />
            <span className="hidden lg:inline">{isRecording ? 'Stop Rec' : 'Record'}</span>
          </button>

          <button
            type="button"
            onClick={() => setSidePanel((p) => (p === 'breakout' ? 'none' : 'breakout'))}
            className={`flex flex-col items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-all active:scale-95 ${
              sidePanel === 'breakout' || breakoutOpen
                ? 'bg-blue-600/20 text-blue-400'
                : 'text-slate-200 hover:bg-slate-800'
            }`}
          >
            <LayoutGrid className="w-4 h-4" />
            <span className="hidden xl:inline">Breakout</span>
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowReactionsPicker((v) => !v)}
              className={`flex flex-col items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-all active:scale-95 ${
                isHandRaised
                  ? 'bg-amber-500/20 text-amber-400'
                  : 'text-slate-200 hover:bg-slate-800'
              }`}
            >
              <Smile className="w-4 h-4" />
              <span className="hidden lg:inline">React</span>
            </button>

            <AnimatePresence>
              {showReactionsPicker && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.97 }}
                  transition={{ duration: 0.14 }}
                  className="absolute bottom-14 right-0 z-50 bg-slate-900 border border-slate-700 rounded-xl p-2 shadow-xl space-y-2"
                >
                  <div className="flex items-center gap-1">
                    {REACTION_EMOJIS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => {
                          sendWs('reaction:send', { emoji });
                          setShowReactionsPicker(false);
                        }}
                        className="w-8 h-8 rounded-lg hover:bg-slate-800 text-lg flex items-center justify-center active:scale-90 transition-transform"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      toggleHandRaise();
                      setShowReactionsPicker(false);
                    }}
                    className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white"
                  >
                    <Hand className="w-3.5 h-3.5 text-amber-400" />
                    <span>{isHandRaised ? 'Lower Hand' : 'Raise Hand'}</span>
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Right: Leave / End */}
        <div className="flex items-center gap-2">
          {isHostOrCoHost ? (
            <>
              <button
                type="button"
                onClick={onLeave}
                className="px-3 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 whitespace-nowrap active:scale-[0.98]"
              >
                Leave
              </button>
              <button
                type="button"
                onClick={() => {
                  sendWs('host:end-meeting');
                  onLeave();
                }}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold whitespace-nowrap active:scale-[0.98]"
              >
                <PhoneOff className="w-3.5 h-3.5" />
                <span>End All</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onLeave}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold whitespace-nowrap active:scale-[0.98]"
            >
              <PhoneOff className="w-3.5 h-3.5" />
              <span>Leave</span>
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}

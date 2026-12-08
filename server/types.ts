export type UserRole = 'admin' | 'member';
export type MeetingRole = 'host' | 'cohost' | 'speaker' | 'audience' | 'participant';
export type MeetingStatus = 'scheduled' | 'live' | 'ended';
export type MeetingScaleMode = 'standard' | 'large';

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string;
  jobTitle: string;
  personalMeetingCode?: string;
  role: UserRole;
  authProvider: 'gmail' | 'email';
  emailVerified?: boolean;
  isSuspended?: boolean;
  createdAt: string;
}

export interface MeetingRecord {
  id: string;
  meetingCode: string;
  title: string;
  hostId: string;
  hostName: string;
  hasPasscode: boolean;
  passcodeHash?: string;
  passcodePlainForHost?: string;
  waitingRoomEnabled: boolean;
  isLocked: boolean;
  scaleMode: MeetingScaleMode;
  audioFirstMode: boolean;
  allowParticipantUnmute: boolean;
  allowParticipantVideo: boolean;
  allowParticipantScreenShare: boolean;
  allowParticipantChat: boolean;
  allowParticipantWhiteboard: boolean;
  status: MeetingStatus;
  scheduledAt: string;
  durationMinutes: number;
  timezone: string;
  recurrence: 'none' | 'daily' | 'weekly';
  startedAt?: string;
  endedAt?: string;
  peakParticipants: number;
  createdAt: string;
}

export interface MeetingInvitation {
  id: string;
  meetingId: string;
  meetingCode: string;
  meetingTitle: string;
  invitedEmail: string;
  invitedBy: string;
  invitedByName: string;
  status: 'pending' | 'accepted' | 'declined';
  createdAt: string;
}

export interface RecordingRecord {
  id: string;
  meetingCode: string;
  meetingTitle: string;
  recordedBy: string;
  durationSeconds: number;
  sizeBytes: number;
  format: string;
  storageUrl?: string;
  egressId?: string;
  createdAt: string;
}

export interface MeetingFileAttachment {
  id: string;
  name: string;
  sizeBytes: number;
  mimeType: string;
  downloadUrl: string;
}

export interface ChatMessage {
  id: string;
  meetingCode: string;
  senderId: string;
  senderName: string;
  senderAvatar?: string;
  recipientId: string;
  recipientName: string;
  content: string;
  attachment?: MeetingFileAttachment;
  createdAt: string;
}

export interface PollOption {
  id: string;
  label: string;
  votes: number;
}

export interface MeetingPoll {
  id: string;
  meetingCode: string;
  question: string;
  options: PollOption[];
  votedUserIds: string[];
  isClosed: boolean;
  createdBy: string;
  createdAt: string;
}

export interface LiveCaptionEntry {
  id: string;
  speakerId: string;
  speakerName: string;
  text: string;
  language?: string;
  isFinal: boolean;
  timestamp: string;
}

export interface MeetingSummaryRecord {
  id: string;
  meetingCode: string;
  meetingTitle: string;
  overview: string;
  keyDecisions: string[];
  actionItems: string[];
  generatedBy: string;
  createdAt: string;
}

export interface WhiteboardPoint {
  x: number;
  y: number;
}

export interface WhiteboardElement {
  id: string;
  tool: 'pen' | 'highlighter' | 'eraser' | 'line' | 'rect' | 'circle' | 'text';
  color: string;
  size: number;
  points: WhiteboardPoint[];
  text?: string;
  authorId: string;
  authorName: string;
}

export interface BreakoutRoom {
  id: string;
  name: string;
  assignedUserIds: string[];
}

export interface AppNotification {
  id: string;
  userId: string;
  type: 'invitation' | 'meeting' | 'recording' | 'security' | 'info';
  title: string;
  body?: string;
  meetingCode?: string;
  isRead: boolean;
  createdAt: string;
}

export interface RoomParticipant {
  socketId: string;
  userId: string;
  name: string;
  avatarUrl: string;
  role: MeetingRole;
  isMuted: boolean;
  isCameraOff: boolean;
  isScreenSharing: boolean;
  isHandRaised: boolean;
  breakoutRoomId: string | null;
  joinedAt: string;
}

export interface WaitingParticipant {
  socketId: string;
  userId: string;
  name: string;
  avatarUrl: string;
  requestedAt: string;
}

import { memo, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Hand,
  Mic,
  MicOff,
  Pin,
  PinOff,
  Radio,
  Search,
  Shield,
  UserMinus,
  VideoOff,
  X,
} from 'lucide-react';
import type { MeetingRole, RoomParticipant, WaitingParticipant } from '../../types';

interface ParticipantsPanelProps {
  participants: RoomParticipant[];
  waiting: WaitingParticipant[];
  selfSocketId: string;
  isHostOrCoHost: boolean;
  allowParticipantUnmute: boolean;
  pinnedSocketId: string | null;
  speakingSocketIds?: Record<string, boolean>;
  onPinUser: (socketId: string) => void;
  onMuteAll: (allowUnmute: boolean) => void;
  onMuteUser: (socketId: string) => void;
  onDisableVideo: (socketId: string) => void;
  onSetRole: (socketId: string, role: Exclude<MeetingRole, 'host'>) => void;
  onKickUser: (socketId: string) => void;
  onWaitingAction: (socketId: string, admit: boolean) => void;
  onClose: () => void;
}

const PARTICIPANTS_PAGE_SIZE = 50;

const ParticipantRow = memo(function ParticipantRow({
  p,
  isSelf,
  isPinned,
  isSpeaking,
  isHostOrCoHost,
  onPinUser,
  onMuteUser,
  onDisableVideo,
  onSetRole,
  onKickUser,
}: {
  p: RoomParticipant;
  isSelf: boolean;
  isPinned: boolean;
  isSpeaking: boolean;
  isHostOrCoHost: boolean;
  onPinUser: (socketId: string) => void;
  onMuteUser: (socketId: string) => void;
  onDisableVideo: (socketId: string) => void;
  onSetRole: (socketId: string, role: Exclude<MeetingRole, 'host'>) => void;
  onKickUser: (socketId: string) => void;
}) {
  const roleLabel =
    p.role === 'cohost'
      ? 'Co-host'
      : p.role === 'speaker'
        ? 'Stage Speaker'
        : p.role === 'audience'
          ? 'Audience'
          : p.role === 'host'
            ? 'Host'
            : 'Participant';

  return (
    <div className="px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="relative shrink-0">
          <img
            src={p.avatarUrl}
            alt={p.name}
            referrerPolicy="no-referrer"
            className={`w-8 h-8 rounded-full object-cover bg-slate-200 dark:bg-slate-800 transition-shadow ${
              isSpeaking && !p.isMuted
                ? 'ring-2 ring-emerald-500 ring-offset-1 ring-offset-white dark:ring-offset-slate-900'
                : ''
            }`}
          />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
            {p.name} {isSelf ? '(You)' : ''}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <span>{roleLabel}</span>
            {isSpeaking && !p.isMuted && (
              <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                · Speaking
              </span>
            )}
            {isPinned && (
              <span className="text-blue-600 dark:text-blue-400 font-medium">· Pinned</span>
            )}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {p.isHandRaised && (
          <Hand className="w-3.5 h-3.5 text-amber-500" aria-label="Hand raised" />
        )}
        {p.isCameraOff && <VideoOff className="w-3.5 h-3.5 text-slate-400" aria-label="Camera off" />}
        {p.isMuted ? (
          <MicOff className="w-3.5 h-3.5 text-red-500" />
        ) : isSpeaking ? (
          <div className="flex items-end gap-0.5 h-3.5 px-0.5" aria-label="Speaking">
            <span className="w-0.5 h-2 bg-emerald-500 rounded-full animate-pulse" />
            <span className="w-0.5 h-3.5 bg-emerald-500 rounded-full animate-pulse" />
            <span className="w-0.5 h-2.5 bg-emerald-500 rounded-full animate-pulse" />
          </div>
        ) : (
          <Mic className="w-3.5 h-3.5 text-emerald-500" />
        )}

        <button
          type="button"
          onClick={() => onPinUser(p.socketId)}
          title={isPinned ? 'Unpin participant' : 'Pin participant'}
          className={`p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors ${
            isPinned ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400'
          }`}
        >
          {isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
        </button>

        {isHostOrCoHost && !isSelf && p.role !== 'host' && (
          <div className="flex items-center gap-0.5 ml-0.5">
            {p.role === 'audience' ? (
              <button
                type="button"
                onClick={() => onSetRole(p.socketId, 'speaker')}
                title="Promote to stage speaker"
                className="p-1 rounded hover:bg-blue-100 dark:hover:bg-blue-950/60 text-blue-600 dark:text-blue-400 transition-colors"
              >
                <Radio className="w-3.5 h-3.5" />
              </button>
            ) : p.role === 'speaker' ? (
              <button
                type="button"
                onClick={() => onSetRole(p.socketId, 'audience')}
                title="Move back to audience"
                className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-amber-500 transition-colors"
              >
                <Radio className="w-3.5 h-3.5" />
              </button>
            ) : null}

            {!p.isMuted && (
              <button
                type="button"
                onClick={() => onMuteUser(p.socketId)}
                title="Mute participant"
                className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 transition-colors"
              >
                <MicOff className="w-3.5 h-3.5" />
              </button>
            )}
            {!p.isCameraOff && (
              <button
                type="button"
                onClick={() => onDisableVideo(p.socketId)}
                title="Turn off camera"
                className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 transition-colors"
              >
                <VideoOff className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                onSetRole(p.socketId, p.role === 'cohost' ? 'participant' : 'cohost')
              }
              title={p.role === 'cohost' ? 'Remove Co-host' : 'Make Co-host'}
              className={`p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors ${
                p.role === 'cohost' ? 'text-blue-600' : 'text-slate-500'
              }`}
            >
              {p.role === 'cohost' ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Shield className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onKickUser(p.socketId)}
              title="Remove from meeting"
              className="p-1 rounded hover:bg-red-100 dark:hover:bg-red-950/60 text-red-600 transition-colors"
            >
              <UserMinus className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
});

export function ParticipantsPanel({
  participants,
  waiting,
  selfSocketId,
  isHostOrCoHost,
  allowParticipantUnmute,
  pinnedSocketId,
  speakingSocketIds = {},
  onPinUser,
  onMuteAll,
  onMuteUser,
  onDisableVideo,
  onSetRole,
  onKickUser,
  onWaitingAction,
  onClose,
}: ParticipantsPanelProps) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [allowUnmuteNext, setAllowUnmuteNext] = useState(allowParticipantUnmute);

  const ROW_HEIGHT = 54;
  const VISIBLE_WINDOW_ROWS = 14;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? participants.filter((p) => p.name.toLowerCase().includes(q))
      : participants;

    // Sort active speakers, raised hands, and hosts first for 1,000+ large rooms
    return [...list].sort((a, b) => {
      if (a.socketId === pinnedSocketId) return -1;
      if (b.socketId === pinnedSocketId) return 1;
      if (a.isHandRaised !== b.isHandRaised) return a.isHandRaised ? -1 : 1;
      const aSpeak = Boolean(speakingSocketIds[a.socketId] && !a.isMuted);
      const bSpeak = Boolean(speakingSocketIds[b.socketId] && !b.isMuted);
      if (aSpeak !== bSpeak) return aSpeak ? -1 : 1;
      return 0;
    });
  }, [participants, search, pinnedSocketId, speakingSocketIds]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PARTICIPANTS_PAGE_SIZE));
  useEffect(() => {
    if (page >= totalPages) setPage(Math.max(0, totalPages - 1));
  }, [page, totalPages]);

  const pageRows = useMemo(
    () =>
      filtered.slice(page * PARTICIPANTS_PAGE_SIZE, (page + 1) * PARTICIPANTS_PAGE_SIZE),
    [filtered, page]
  );

  const useWindowing = pageRows.length > 24;
  const startWindowIdx = useWindowing ? Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 3) : 0;
  const endWindowIdx = useWindowing
    ? Math.min(pageRows.length, startWindowIdx + VISIBLE_WINDOW_ROWS + 6)
    : pageRows.length;
  const renderedRows = pageRows.slice(startWindowIdx, endWindowIdx);
  const topSpacer = startWindowIdx * ROW_HEIGHT;
  const bottomSpacer = Math.max(0, (pageRows.length - endWindowIdx) * ROW_HEIGHT);

  return (
    <div className="h-full flex flex-col bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800">
      <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-white font-mono tabular-nums">
          Participants ({participants.length})
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close participants panel"
          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5 shrink-0">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            placeholder="Find a participant..."
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        {isHostOrCoHost && (
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onMuteAll(allowUnmuteNext)}
                className="flex-1 py-1.5 px-3 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 transition-all active:scale-[0.98]"
              >
                Mute All
              </button>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={allowUnmuteNext}
                onChange={(e) => setAllowUnmuteNext(e.target.checked)}
                className="accent-blue-600"
              />
              <span>Allow participants to unmute themselves</span>
            </label>
          </div>
        )}
      </div>

      <div
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800"
      >
        {/* Waiting Room Queue */}
        {isHostOrCoHost && waiting.length > 0 && (
          <div className="p-3 bg-amber-50/70 dark:bg-amber-950/25 space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                Waiting Room ({waiting.length})
              </p>
              {waiting.length > 1 && (
                <button
                  type="button"
                  onClick={() => waiting.forEach((w) => onWaitingAction(w.socketId, true))}
                  className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Admit All
                </button>
              )}
            </div>
            <AnimatePresence initial={false}>
              {waiting.map((w) => (
                <motion.div
                  key={w.socketId}
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 8 }}
                  transition={{ duration: 0.16 }}
                  className="flex items-center justify-between gap-2 py-1.5"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <img
                      src={w.avatarUrl}
                      alt={w.name}
                      referrerPolicy="no-referrer"
                      className="w-7 h-7 rounded-full object-cover shrink-0 bg-slate-200 dark:bg-slate-800"
                    />
                    <span className="text-xs font-medium text-slate-900 dark:text-white truncate">
                      {w.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onWaitingAction(w.socketId, true)}
                      title="Admit"
                      className="px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium active:scale-95 transition-all"
                    >
                      Admit
                    </button>
                    <button
                      type="button"
                      onClick={() => onWaitingAction(w.socketId, false)}
                      title="Remove"
                      className="p-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}

        {/* Active Participants (paginated + windowed for 1,000+ rooms) */}
        {pageRows.length === 0 ? (
          <p className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            No participants match &ldquo;{search}&rdquo;.
          </p>
        ) : (
          <>
            {topSpacer > 0 && <div style={{ height: topSpacer }} aria-hidden="true" />}
            {renderedRows.map((p) => (
              <ParticipantRow
                key={p.socketId}
                p={p}
                isSelf={p.socketId === selfSocketId}
                isPinned={p.socketId === pinnedSocketId}
                isSpeaking={Boolean(speakingSocketIds[p.socketId])}
                isHostOrCoHost={isHostOrCoHost}
                onPinUser={onPinUser}
                onMuteUser={onMuteUser}
                onDisableVideo={onDisableVideo}
                onSetRole={onSetRole}
                onKickUser={onKickUser}
              />
            ))}
            {bottomSpacer > 0 && <div style={{ height: bottomSpacer }} aria-hidden="true" />}
          </>
        )}
      </div>

      {totalPages > 1 && (
        <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 shrink-0">
          <button
            type="button"
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="inline-flex items-center gap-1 disabled:opacity-40 hover:text-slate-900 dark:hover:text-white"
          >
            <ChevronLeft className="w-3.5 h-3.5" /> Prev
          </button>
          <span className="font-mono tabular-nums">
            Page {page + 1} / {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages - 1}
            onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
            className="inline-flex items-center gap-1 disabled:opacity-40 hover:text-slate-900 dark:hover:text-white"
          >
            Next <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { ArrowRightLeft, Clock, LayoutGrid, Megaphone, Shuffle, X } from 'lucide-react';
import type { BreakoutRoom, RoomParticipant } from '../../types';

interface BreakoutRoomsPanelProps {
  rooms: BreakoutRoom[];
  isOpen: boolean;
  endsAt: number | null;
  participants: RoomParticipant[];
  selfUserId: string;
  selfBreakoutRoomId: string | null;
  isHostOrCoHost: boolean;
  onConfigure: (rooms: BreakoutRoom[], open: boolean, durationMinutes: number) => void;
  onBroadcast: (message: string) => void;
  onSwitchBreakout: (roomId: string | null) => void;
  onClose: () => void;
}

export function BreakoutRoomsPanel({
  rooms,
  isOpen,
  endsAt,
  participants,
  selfUserId,
  selfBreakoutRoomId,
  isHostOrCoHost,
  onConfigure,
  onBroadcast,
  onSwitchBreakout,
  onClose,
}: BreakoutRoomsPanelProps) {
  const [roomCount, setRoomCount] = useState(Math.max(2, rooms.length || 2));
  const [durationMinutes, setDurationMinutes] = useState(15);
  const [draftRooms, setDraftRooms] = useState<BreakoutRoom[]>(() =>
    rooms.length > 0
      ? rooms
      : [
          { id: 'br-1', name: 'Breakout Room 1', assignedUserIds: [] },
          { id: 'br-2', name: 'Breakout Room 2', assignedUserIds: [] },
        ]
  );
  const [broadcastText, setBroadcastText] = useState('');
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);

  useEffect(() => {
    if (!isOpen || !endsAt) {
      setRemainingSeconds(null);
      return;
    }
    const update = () => {
      setRemainingSeconds(Math.max(0, Math.floor((endsAt - Date.now()) / 1000)));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, endsAt]);

  const handleGenerateRooms = (count: number) => {
    setRoomCount(count);
    const next: BreakoutRoom[] = Array.from({ length: count }, (_, idx) => ({
      id: `br-${idx + 1}`,
      name: `Breakout Room ${idx + 1}`,
      assignedUserIds: [],
    }));
    setDraftRooms(next);
  };

  const handleAutoAssign = () => {
    const assignable = participants.filter((p) => p.role !== 'host');
    const next = draftRooms.map((r) => ({ ...r, assignedUserIds: [] as string[] }));
    assignable.forEach((p, idx) => {
      const targetRoom = next[idx % next.length];
      if (targetRoom) targetRoom.assignedUserIds.push(p.userId);
    });
    setDraftRooms(next);
  };

  const assignParticipantToRoom = (userId: string, roomId: string) => {
    setDraftRooms((prev) =>
      prev.map((r) => ({
        ...r,
        assignedUserIds:
          r.id === roomId
            ? Array.from(new Set([...r.assignedUserIds, userId]))
            : r.assignedUserIds.filter((id) => id !== userId),
      }))
    );
  };

  const handleSendBroadcast = (e: React.FormEvent) => {
    e.preventDefault();
    if (!broadcastText.trim()) return;
    onBroadcast(broadcastText.trim());
    setBroadcastText('');
  };

  const assignedRoomForSelf = rooms.find((r) => r.assignedUserIds.includes(selfUserId));

  return (
    <div className="h-full flex flex-col bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800">
      <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <LayoutGrid className="w-4 h-4 text-blue-600" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Breakout Rooms</h3>
        </div>
        <div className="flex items-center gap-2">
          {remainingSeconds !== null && (
            <span className="inline-flex items-center gap-1 text-xs font-mono text-amber-600 dark:text-amber-400">
              <Clock className="w-3 h-3" />
              {Math.floor(remainingSeconds / 60)}:{String(remainingSeconds % 60).padStart(2, '0')}
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {!isHostOrCoHost ? (
          <div className="space-y-3">
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {isOpen
                ? assignedRoomForSelf
                  ? `You are assigned to ${assignedRoomForSelf.name}.`
                  : 'Breakout rooms are currently active.'
                : 'The host has not opened breakout rooms yet.'}
            </p>

            {isOpen && selfBreakoutRoomId && (
              <button
                type="button"
                onClick={() => onSwitchBreakout(null)}
                className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                <span>Return to Main Room</span>
              </button>
            )}

            {rooms.map((r) => {
              const isInside = selfBreakoutRoomId === r.id;
              const isAssigned = r.assignedUserIds.includes(selfUserId);
              return (
                <div
                  key={r.id}
                  className={`p-3 rounded-lg border flex items-center justify-between gap-2 ${
                    isInside
                      ? 'border-blue-600 bg-blue-50/60 dark:bg-blue-950/30'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">{r.name}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {r.assignedUserIds.length} assigned {isInside ? '· Current room' : ''}
                    </p>
                  </div>
                  {isOpen && isAssigned && !isInside && (
                    <button
                      type="button"
                      onClick={() => onSwitchBreakout(r.id)}
                      className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                    >
                      Join Room
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  Rooms
                </label>
                <select
                  value={roomCount}
                  onChange={(e) => handleGenerateRooms(Number(e.target.value))}
                  disabled={isOpen}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                >
                  {[2, 3, 4, 5, 6].map((n) => (
                    <option key={n} value={n}>
                      {n} Rooms
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  Timer (min)
                </label>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value) || 15)}
                  disabled={isOpen}
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>
            </div>

            {!isOpen && (
              <button
                type="button"
                onClick={handleAutoAssign}
                className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Shuffle className="w-3.5 h-3.5" />
                <span>Auto-Assign Participants</span>
              </button>
            )}

            {isOpen && selfBreakoutRoomId && (
              <button
                type="button"
                onClick={() => onSwitchBreakout(null)}
                className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                <span>Return to Main Room</span>
              </button>
            )}

            <div className="space-y-3">
              {draftRooms.map((room) => (
                <div
                  key={room.id}
                  className={`p-3 rounded-lg border space-y-2 ${
                    selfBreakoutRoomId === room.id
                      ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/20'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-white">
                      {room.name}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-mono text-slate-500">
                        {room.assignedUserIds.length}
                      </span>
                      {isOpen && selfBreakoutRoomId !== room.id && (
                        <button
                          type="button"
                          onClick={() => onSwitchBreakout(room.id)}
                          className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          Enter
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="space-y-1">
                    {room.assignedUserIds.map((uid) => {
                      const p = participants.find((part) => part.userId === uid);
                      return (
                        <div
                          key={uid}
                          className="text-xs text-slate-600 dark:text-slate-300 flex items-center justify-between"
                        >
                          <span className="truncate">{p?.name || uid}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Assign Participant
              </p>
              {participants.map((p) => {
                const currentRoom = draftRooms.find((r) => r.assignedUserIds.includes(p.userId));
                return (
                  <div key={p.userId} className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate text-slate-700 dark:text-slate-300">{p.name}</span>
                    <select
                      value={currentRoom?.id || ''}
                      onChange={(e) => assignParticipantToRoom(p.userId, e.target.value)}
                      className="px-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                    >
                      <option value="">Main Room</option>
                      {draftRooms.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>

            {isOpen && (
              <form
                onSubmit={handleSendBroadcast}
                className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2"
              >
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <Megaphone className="w-3.5 h-3.5 text-blue-600" />
                  <span>Broadcast to All Rooms</span>
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={broadcastText}
                    onChange={(e) => setBroadcastText(e.target.value)}
                    placeholder="2 minutes remaining..."
                    className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold"
                  >
                    Send
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </div>

      {isHostOrCoHost && (
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 shrink-0">
          {isOpen ? (
            <button
              type="button"
              onClick={() => onConfigure(draftRooms, false, durationMinutes)}
              className="w-full py-2.5 px-4 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
            >
              Close All Breakout Rooms
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onConfigure(draftRooms, true, durationMinutes)}
              className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
            >
              Open All Breakout Rooms
            </button>
          )}
        </div>
      )}
    </div>
  );
}


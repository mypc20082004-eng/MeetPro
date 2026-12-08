import { useState } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, Loader2, Lock, MonitorUp, Radio, Shield, Video, X } from 'lucide-react';
import type { MeetingScaleMode } from '../types';

interface CreateMeetingModalProps {
  defaultTitle: string;
  initialScreenShare?: boolean;
  onCancel: () => void;
  onCreate: (options: {
    title: string;
    passcode?: string;
    waitingRoomEnabled: boolean;
    startScreenShare: boolean;
    scaleMode: MeetingScaleMode;
  }) => Promise<void>;
}

export function CreateMeetingModal({
  defaultTitle,
  initialScreenShare = false,
  onCancel,
  onCreate,
}: CreateMeetingModalProps) {
  const [title, setTitle] = useState(defaultTitle);
  const [usePasscode, setUsePasscode] = useState(false);
  const [passcode, setPasscode] = useState(() => String(Math.floor(100000 + Math.random() * 900000)));
  const [waitingRoomEnabled, setWaitingRoomEnabled] = useState(false);
  const [startScreenShare, setStartScreenShare] = useState(initialScreenShare);
  const [scaleMode, setScaleMode] = useState<MeetingScaleMode>('standard');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!title.trim()) {
      setError('Please enter a meeting topic.');
      return;
    }
    if (usePasscode && passcode.trim().length < 4) {
      setError('Passcode must be at least 4 characters.');
      return;
    }
    setCreating(true);
    try {
      await onCreate({
        title: title.trim(),
        passcode: usePasscode ? passcode.trim() : undefined,
        waitingRoomEnabled,
        startScreenShare,
        scaleMode,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start meeting');
      setCreating(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <motion.form
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 10 }}
        transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
        onSubmit={handleSubmit}
        className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xl"
      >
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <Video className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-base font-display font-bold text-slate-900 dark:text-white">
                Start New Meeting
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Configure room capacity and security
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {error && (
            <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 p-2.5 rounded-lg">
              {error}
            </p>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Meeting Topic
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Design Review Session"
              className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Room Capacity Mode
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setScaleMode('standard')}
                className={`p-2.5 rounded-lg border text-left transition-colors ${
                  scaleMode === 'standard'
                    ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                <p className="text-xs font-semibold">Standard</p>
                <p className="text-[11px] opacity-80">Interactive team call</p>
              </button>
              <button
                type="button"
                onClick={() => setScaleMode('large')}
                className={`p-2.5 rounded-lg border text-left transition-colors ${
                  scaleMode === 'large'
                    ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                <p className="text-xs font-semibold flex items-center gap-1">
                  <Radio className="w-3 h-3" /> Large Stage
                </p>
                <p className="text-[11px] opacity-80">1,000+ audio-first</p>
              </button>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                <Lock className="w-3.5 h-3.5 text-slate-400" />
                <span>Require Passcode</span>
              </span>
              <input
                type="checkbox"
                checked={usePasscode}
                onChange={(e) => setUsePasscode(e.target.checked)}
                className="w-4 h-4 accent-blue-600"
              />
            </label>

            {usePasscode && (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="6-digit passcode"
                  className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => setPasscode(String(Math.floor(100000 + Math.random() * 900000)))}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  Generate
                </button>
              </div>
            )}

            <label className="flex items-center justify-between cursor-pointer">
              <span className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                <Shield className="w-3.5 h-3.5 text-slate-400" />
                <span>Enable Waiting Room</span>
              </span>
              <input
                type="checkbox"
                checked={waitingRoomEnabled}
                onChange={(e) => setWaitingRoomEnabled(e.target.checked)}
                className="w-4 h-4 accent-blue-600"
              />
            </label>

            <label className="flex items-center justify-between cursor-pointer">
              <span className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                <MonitorUp className="w-3.5 h-3.5 text-slate-400" />
                <span>Start Screen Sharing</span>
              </span>
              <input
                type="checkbox"
                checked={startScreenShare}
                onChange={(e) => setStartScreenShare(e.target.checked)}
                className="w-4 h-4 accent-blue-600"
              />
            </label>
          </div>
        </div>

        <div className="px-6 py-4 bg-slate-50 dark:bg-slate-950/60 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={creating}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white active:scale-[0.98]"
          >
            {creating ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Creating...</span>
              </>
            ) : (
              <>
                <span>Continue to Room</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </div>
      </motion.form>
    </motion.div>
  );
}

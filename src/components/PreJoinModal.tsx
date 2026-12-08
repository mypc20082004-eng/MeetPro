import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertCircle,
  ArrowRight,
  Loader2,
  Lock,
  Mic,
  MicOff,
  Sparkles,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { createAudioLevelMonitor } from '../lib/audioAnalyzer';
import { createVirtualBackgroundPipeline, type ProcessedVideoPipeline } from '../lib/virtualBackground';
import { VIRTUAL_BACKGROUNDS, type MeetingRecord, type VirtualBgId } from '../types';

interface PreJoinModalProps {
  meeting: MeetingRecord;
  initialPasscode?: string;
  onCancel: () => void;
  onJoinConfirmed: (options: {
    isMuted: boolean;
    isCameraOff: boolean;
    virtualBg: VirtualBgId;
    passcode?: string;
    selectedAudioDeviceId?: string;
    selectedVideoDeviceId?: string;
    selectedSpeakerDeviceId?: string;
  }) => Promise<void>;
}

export function PreJoinModal({
  meeting,
  initialPasscode = '',
  onCancel,
  onJoinConfirmed,
}: PreJoinModalProps) {
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(false);
  const [virtualBg, setVirtualBg] = useState<VirtualBgId>('none');
  const [passcode, setPasscode] = useState(initialPasscode);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedVideoId, setSelectedVideoId] = useState<string>('');
  const [selectedAudioId, setSelectedAudioId] = useState<string>('');
  const [selectedSpeakerId, setSelectedSpeakerId] = useState<string>('');
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const rawStreamRef = useRef<MediaStream | null>(null);
  const pipelineRef = useRef<ProcessedVideoPipeline | null>(null);

  useEffect(() => {
    let mounted = true;
    let stopAudioMonitor: (() => void) | null = null;

    const initMedia = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: selectedVideoId ? { deviceId: { exact: selectedVideoId } } : { width: 1280, height: 720 },
          audio: selectedAudioId ? { deviceId: { exact: selectedAudioId } } : true,
        });
        if (!mounted) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        rawStreamRef.current = stream;
        const pipeline = createVirtualBackgroundPipeline(stream, virtualBg);
        pipelineRef.current = pipeline;
        if (videoRef.current) {
          videoRef.current.srcObject = pipeline.stream;
        }
        stopAudioMonitor = createAudioLevelMonitor(stream, (lvl) => {
          if (mounted) setMicLevel(lvl);
        });
        const list = await navigator.mediaDevices.enumerateDevices();
        if (mounted) setDevices(list);
      } catch {
        if (mounted) {
          setMediaError('Camera or microphone access unavailable. You can still join in listen-only mode.');
          setIsCameraOff(true);
        }
      }
    };

    void initMedia();

    return () => {
      mounted = false;
      stopAudioMonitor?.();
      pipelineRef.current?.destroy();
      rawStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [selectedVideoId, selectedAudioId]);

  useEffect(() => {
    pipelineRef.current?.setBackground(virtualBg);
  }, [virtualBg]);

  useEffect(() => {
    rawStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !isMuted;
    });
  }, [isMuted]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setJoinError(null);
    setJoining(true);
    try {
      await onJoinConfirmed({
        isMuted,
        isCameraOff,
        virtualBg,
        passcode: passcode.trim() || undefined,
        selectedAudioDeviceId: selectedAudioId || undefined,
        selectedVideoDeviceId: selectedVideoId || undefined,
        selectedSpeakerDeviceId: selectedSpeakerId || undefined,
      });
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : 'Unable to verify meeting access');
      setJoining(false);
    }
  };

  const cameras = devices.filter((d) => d.kind === 'videoinput');
  const mics = devices.filter((d) => d.kind === 'audioinput');
  const speakers = devices.filter((d) => d.kind === 'audiooutput');

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <motion.form
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 10 }}
        transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
        onSubmit={handleSubmit}
        className="w-full max-w-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-2xl"
      >
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-base font-display font-bold text-slate-900 dark:text-white">
              {meeting.title}
            </h2>
            <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
              Meeting ID: {meeting.meetingCode} · Host: {meeting.hostName}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid md:grid-cols-12 gap-6 p-6">
          {/* Live Video Preview */}
          <div className="md:col-span-7 space-y-3">
            <div className="relative aspect-video rounded-xl overflow-hidden bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-center">
              {!isCameraOff && !mediaError ? (
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover -scale-x-100"
                />
              ) : (
                <div className="text-center px-6">
                  <VideoOff className="w-8 h-8 text-slate-500 mx-auto mb-2" />
                  <p className="text-xs text-slate-400">
                    {mediaError || 'Camera is turned off'}
                  </p>
                </div>
              )}

              {/* Real-time Mic Audio Level Indicator */}
              {!isMuted && !mediaError && (
                <div className="absolute top-3 left-3 px-2.5 py-1.5 rounded-lg bg-slate-900/75 backdrop-blur-xs flex items-center gap-1.5">
                  <Mic className="w-3 h-3 text-emerald-400" />
                  <div className="w-14 h-1.5 rounded-full bg-slate-700 overflow-hidden">
                    <div
                      className="h-full bg-emerald-400 transition-[width] duration-100"
                      style={{ width: `${Math.round(micLevel * 100)}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsMuted((m) => !m)}
                  aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
                  className={`p-2.5 rounded-full text-white transition-all active:scale-95 ${
                    isMuted ? 'bg-red-600 hover:bg-red-700' : 'bg-slate-900/80 hover:bg-slate-800'
                  }`}
                >
                  {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => setIsCameraOff((c) => !c)}
                  aria-label={isCameraOff ? 'Turn on camera' : 'Turn off camera'}
                  className={`p-2.5 rounded-full text-white transition-all active:scale-95 ${
                    isCameraOff ? 'bg-red-600 hover:bg-red-700' : 'bg-slate-900/80 hover:bg-slate-800'
                  }`}
                >
                  {isCameraOff ? <VideoOff className="w-4 h-4" /> : <Video className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select
                value={selectedAudioId}
                onChange={(e) => setSelectedAudioId(e.target.value)}
                aria-label="Select Microphone"
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 truncate"
              >
                <option value="">Default Microphone</option>
                {mics.map((m) => (
                  <option key={m.deviceId} value={m.deviceId}>
                    {m.label || 'Microphone'}
                  </option>
                ))}
              </select>
              <select
                value={selectedVideoId}
                onChange={(e) => setSelectedVideoId(e.target.value)}
                aria-label="Select Camera"
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 truncate"
              >
                <option value="">Default Camera</option>
                {cameras.map((c) => (
                  <option key={c.deviceId} value={c.deviceId}>
                    {c.label || 'Camera'}
                  </option>
                ))}
              </select>
              <select
                value={selectedSpeakerId}
                onChange={(e) => setSelectedSpeakerId(e.target.value)}
                aria-label="Select Speaker"
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 truncate"
              >
                <option value="">Default Speaker</option>
                {speakers.map((s) => (
                  <option key={s.deviceId} value={s.deviceId}>
                    {s.label || 'Speaker'}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Virtual Backgrounds & Passcode */}
          <div className="md:col-span-5 flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                <span>Virtual Background</span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {VIRTUAL_BACKGROUNDS.map((bg) => (
                  <button
                    key={bg.id}
                    type="button"
                    onClick={() => setVirtualBg(bg.id)}
                    className={`px-2.5 py-2 text-xs font-medium rounded-lg border text-left truncate transition-all active:scale-[0.98] ${
                      virtualBg === bg.id
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {bg.label}
                  </button>
                ))}
              </div>

              {meeting.hasPasscode && !initialPasscode && (
                <div className="pt-2">
                  <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    <Lock className="w-3.5 h-3.5" />
                    <span>Meeting Passcode Required</span>
                  </label>
                  <input
                    type="password"
                    required
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="Enter passcode"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              )}

              {joinError && (
                <div className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{joinError}</span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={onCancel}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={joining}
                className="flex items-center gap-1.5 px-5 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white active:scale-[0.98]"
              >
                {joining ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Joining...</span>
                  </>
                ) : (
                  <>
                    <span>Join Meeting</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </motion.form>
    </motion.div>
  );
}

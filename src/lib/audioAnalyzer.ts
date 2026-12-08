/**
 * Lightweight Web Audio API voice activity / RMS level detector for
 * active speaker highlighting and pre-join mic test meters.
 */
export function createAudioLevelMonitor(
  stream: MediaStream,
  onLevel: (level: number, isSpeaking: boolean) => void
): () => void {
  const audioTracks = stream.getAudioTracks();
  if (audioTracks.length === 0) {
    onLevel(0, false);
    return () => undefined;
  }

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    return () => undefined;
  }

  let stopped = false;
  let ctx: AudioContext | null = null;
  let timerId = 0;

  try {
    ctx = new AudioCtx();
    const source = ctx.createMediaStreamSource(new MediaStream([audioTracks[0]]));
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);

    const data = new Uint8Array(analyser.frequencyBinCount);

    const sample = () => {
      if (stopped) return;
      if (!audioTracks[0].enabled || audioTracks[0].readyState !== 'live') {
        onLevel(0, false);
      } else {
        analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) {
          const normalized = (data[i] - 128) / 128;
          sumSq += normalized * normalized;
        }
        const rms = Math.sqrt(sumSq / data.length);
        const level = Math.min(1, rms * 4.2);
        onLevel(level, level > 0.14);
      }
      timerId = window.setTimeout(sample, 130);
    };

    sample();
  } catch {
    return () => undefined;
  }

  return () => {
    stopped = true;
    window.clearTimeout(timerId);
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => undefined);
    }
  };
}

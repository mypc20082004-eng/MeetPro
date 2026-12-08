import { VIRTUAL_BACKGROUNDS, type VirtualBgId } from '../types';

export interface ProcessedVideoPipeline {
  stream: MediaStream;
  setBackground: (bgId: VirtualBgId) => void;
  destroy: () => void;
}

/**
 * Real-time Canvas2D virtual background & blur processor.
 * Produces a live 30fps MediaStream from the raw camera track so both
 * the local preview and outgoing LiveKit/WebRTC tracks reflect the selected background.
 */
export function createVirtualBackgroundPipeline(
  rawStream: MediaStream,
  initialBg: VirtualBgId = 'none'
): ProcessedVideoPipeline {
  const videoTrack = rawStream.getVideoTracks()[0];
  if (!videoTrack) {
    return {
      stream: rawStream,
      setBackground: () => undefined,
      destroy: () => undefined,
    };
  }

  let currentBg: VirtualBgId = initialBg;
  let rafId = 0;
  let stopped = false;

  const sourceVideo = document.createElement('video');
  sourceVideo.muted = true;
  sourceVideo.playsInline = true;
  sourceVideo.srcObject = new MediaStream([videoTrack]);
  void sourceVideo.play().catch(() => undefined);

  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d');

  const foregroundCanvas = document.createElement('canvas');
  foregroundCanvas.width = 1280;
  foregroundCanvas.height = 720;
  const fgCtx = foregroundCanvas.getContext('2d');

  const loadedImages = new Map<string, HTMLImageElement>();
  for (const option of VIRTUAL_BACKGROUNDS) {
    if (option.imageUrl) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = option.imageUrl;
      loadedImages.set(option.id, img);
    }
  }

  const renderFrame = () => {
    if (stopped) return;
    if (ctx && fgCtx && sourceVideo.readyState >= 2) {
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      if (currentBg === 'none') {
        ctx.filter = 'none';
        ctx.drawImage(sourceVideo, 0, 0, w, h);
      } else if (currentBg === 'blur-soft' || currentBg === 'blur-strong') {
        const blurPx = currentBg === 'blur-soft' ? 10 : 22;
        ctx.save();
        ctx.filter = `blur(${blurPx}px)`;
        ctx.drawImage(sourceVideo, -20, -20, w + 40, h + 40);
        ctx.restore();

        // Crisp subject focus zone
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(w / 2, h * 0.56, w * 0.27, h * 0.44, 0, 0, Math.PI * 2);
        ctx.clip();
        ctx.filter = 'none';
        ctx.drawImage(sourceVideo, 0, 0, w, h);
        ctx.restore();
      } else {
        const bgImg = loadedImages.get(currentBg);
        if (bgImg && bgImg.complete && bgImg.naturalWidth > 0) {
          ctx.drawImage(bgImg, 0, 0, w, h);
        } else {
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(0, 0, w, h);
        }

        // Feathered portrait frame over studio backdrop
        fgCtx.clearRect(0, 0, w, h);
        fgCtx.save();
        fgCtx.drawImage(sourceVideo, 0, 0, w, h);
        fgCtx.globalCompositeOperation = 'destination-in';
        const grad = fgCtx.createRadialGradient(
          w * 0.5,
          h * 0.52,
          w * 0.14,
          w * 0.5,
          h * 0.54,
          w * 0.34
        );
        grad.addColorStop(0, 'rgba(0,0,0,1)');
        grad.addColorStop(0.75, 'rgba(0,0,0,0.92)');
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        fgCtx.fillStyle = grad;
        fgCtx.fillRect(0, 0, w, h);
        fgCtx.restore();

        ctx.drawImage(foregroundCanvas, 0, 0, w, h);
      }
    }
    rafId = requestAnimationFrame(renderFrame);
  };

  rafId = requestAnimationFrame(renderFrame);
  const processedStream = canvas.captureStream(30);
  for (const audioTrack of rawStream.getAudioTracks()) {
    processedStream.addTrack(audioTrack);
  }

  return {
    stream: processedStream,
    setBackground: (bgId: VirtualBgId) => {
      currentBg = bgId;
    },
    destroy: () => {
      stopped = true;
      cancelAnimationFrame(rafId);
      sourceVideo.srcObject = null;
      processedStream.getVideoTracks().forEach((t) => t.stop());
    },
  };
}

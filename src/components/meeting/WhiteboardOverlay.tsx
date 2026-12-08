import { useEffect, useRef, useState } from 'react';
import {
  Circle,
  Download,
  Eraser,
  Highlighter,
  Lock,
  Minus,
  Pen,
  Save,
  Square,
  Trash2,
  Type,
  Undo2,
  X,
} from 'lucide-react';
import type { WhiteboardElement, WhiteboardPoint } from '../../types';

interface WhiteboardOverlayProps {
  elements: WhiteboardElement[];
  selfUserId: string;
  selfUserName: string;
  canEdit: boolean;
  onAddElement: (el: WhiteboardElement) => void;
  onUndo: () => void;
  onClear: () => void;
  onSaveSnapshot?: () => void;
  onClose: () => void;
}

const COLORS = ['#0F172A', '#2563EB', '#DC2626', '#16A34A', '#D97706', '#FFFFFF'];

export function WhiteboardOverlay({
  elements,
  selfUserId,
  selfUserName,
  canEdit,
  onAddElement,
  onUndo,
  onClear,
  onSaveSnapshot,
  onClose,
}: WhiteboardOverlayProps) {
  const [tool, setTool] = useState<WhiteboardElement['tool']>('pen');
  const [color, setColor] = useState('#2563EB');
  const [size, setSize] = useState(3);
  const [draft, setDraft] = useState<WhiteboardElement | null>(null);
  const [textInput, setTextInput] = useState<{ x: number; y: number; value: string } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const drawElement = (ctx: CanvasRenderingContext2D, el: WhiteboardElement) => {
    if (el.points.length === 0) return;
    ctx.save();
    const isEraser = el.tool === 'eraser';
    ctx.strokeStyle = isEraser ? '#FFFFFF' : el.color;
    ctx.fillStyle = el.color;
    ctx.lineWidth =
      el.tool === 'highlighter'
        ? el.size * 4
        : isEraser
          ? el.size * 4.5
          : el.size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = el.tool === 'highlighter' ? 0.32 : 1;

    if (el.tool === 'pen' || el.tool === 'highlighter' || isEraser) {
      ctx.beginPath();
      ctx.moveTo(el.points[0].x, el.points[0].y);
      for (let i = 1; i < el.points.length; i++) {
        ctx.lineTo(el.points[i].x, el.points[i].y);
      }
      ctx.stroke();
    } else if (el.tool === 'line' && el.points.length >= 2) {
      const start = el.points[0];
      const end = el.points[el.points.length - 1];
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
    } else if (el.tool === 'rect' && el.points.length >= 2) {
      const start = el.points[0];
      const end = el.points[el.points.length - 1];
      ctx.strokeRect(start.x, start.y, end.x - start.x, end.y - start.y);
    } else if (el.tool === 'circle' && el.points.length >= 2) {
      const start = el.points[0];
      const end = el.points[el.points.length - 1];
      const rx = Math.abs(end.x - start.x) / 2;
      const ry = Math.abs(end.y - start.y) / 2;
      const cx = (start.x + end.x) / 2;
      const cy = (start.y + end.y) / 2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (el.tool === 'text' && el.text) {
      ctx.font = `600 ${Math.max(14, el.size * 5)}px "DM Sans", sans-serif`;
      ctx.fillText(el.text, el.points[0].x, el.points[0].y);
    }
    ctx.restore();
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = rect.width * dpr;
      canvas.height = rect.height * dpr;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.scale(dpr, dpr);
      }
    };

    resize();
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.scale(dpr, dpr);

    for (const el of elements) {
      drawElement(ctx, el);
    }
    if (draft) {
      drawElement(ctx, draft);
    }
    ctx.restore();
  }, [elements, draft]);

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>): WhiteboardPoint => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canEdit) return;
    const pt = getPoint(e);
    if (tool === 'text') {
      setTextInput({ x: pt.x, y: pt.y, value: '' });
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraft({
      id: crypto.randomUUID(),
      tool,
      color: tool === 'eraser' ? '#FFFFFF' : color,
      size,
      points: [pt],
      authorId: selfUserId,
      authorName: selfUserName,
    });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draft || !canEdit) return;
    const pt = getPoint(e);
    setDraft((prev) => {
      if (!prev) return null;
      if (prev.tool === 'pen' || prev.tool === 'highlighter' || prev.tool === 'eraser') {
        return { ...prev, points: [...prev.points, pt] };
      }
      return { ...prev, points: [prev.points[0], pt] };
    });
  };

  const handlePointerUp = () => {
    if (!draft) return;
    if (draft.points.length >= 1 && canEdit) {
      onAddElement(draft);
    }
    setDraft(null);
  };

  const commitText = () => {
    if (canEdit && textInput && textInput.value.trim()) {
      onAddElement({
        id: crypto.randomUUID(),
        tool: 'text',
        color,
        size,
        points: [{ x: textInput.x, y: textInput.y }],
        text: textInput.value.trim(),
        authorId: selfUserId,
        authorName: selfUserName,
      });
    }
    setTextInput(null);
  };

  const exportPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = canvas.width;
    exportCanvas.height = canvas.height;
    const ctx = exportCanvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
    ctx.drawImage(canvas, 0, 0);
    const url = exportCanvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `meetpro-whiteboard-${Date.now()}.png`;
    a.click();
  };

  const tools: Array<{ id: WhiteboardElement['tool']; icon: typeof Pen; label: string }> = [
    { id: 'pen', icon: Pen, label: 'Pen' },
    { id: 'highlighter', icon: Highlighter, label: 'Highlighter' },
    { id: 'eraser', icon: Eraser, label: 'Eraser' },
    { id: 'line', icon: Minus, label: 'Line' },
    { id: 'rect', icon: Square, label: 'Rectangle' },
    { id: 'circle', icon: Circle, label: 'Ellipse' },
    { id: 'text', icon: Type, label: 'Text' },
  ];

  return (
    <div className="w-full h-full flex flex-col bg-white rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800">
      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        {canEdit ? (
          <>
            <div className="flex items-center gap-1">
              {tools.map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTool(t.id)}
                    title={t.label}
                    className={`p-2 rounded-lg transition-colors ${
                      tool === t.id
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1.5 px-2">
                {COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setColor(c)}
                    aria-label={`Color ${c}`}
                    className={`w-5 h-5 rounded-full border ${
                      color === c ? 'ring-2 ring-blue-600 ring-offset-1' : 'border-slate-300'
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>

              <input
                type="range"
                min={1}
                max={10}
                value={size}
                onChange={(e) => setSize(Number(e.target.value))}
                title="Stroke size"
                className="w-20 accent-blue-600"
              />
            </div>
          </>
        ) : (
          <div className="flex items-center gap-2 text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg">
            <Lock className="w-3.5 h-3.5" />
            <span>View-only mode — Host restricted whiteboard editing</span>
          </div>
        )}

        <div className="flex items-center gap-1 ml-auto">
          {canEdit && (
            <>
              <button
                type="button"
                onClick={onUndo}
                title="Undo"
                className="p-2 rounded-lg text-slate-700 hover:bg-slate-200"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onClear}
                title="Clear board"
                className="p-2 rounded-lg text-red-600 hover:bg-red-50"
              >
                <Trash2 className="w-4 h-4" />
              </button>
              {onSaveSnapshot && (
                <button
                  type="button"
                  onClick={onSaveSnapshot}
                  title="Save board to workspace"
                  className="p-2 rounded-lg text-blue-600 hover:bg-blue-50"
                >
                  <Save className="w-4 h-4" />
                </button>
              )}
            </>
          )}
          <button
            type="button"
            onClick={exportPng}
            title="Export PNG"
            className="p-2 rounded-lg text-slate-700 hover:bg-slate-200"
          >
            <Download className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Close Whiteboard"
            className="ml-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold flex items-center gap-1"
          >
            <X className="w-3.5 h-3.5" />
            <span>Close</span>
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        className={`relative flex-1 bg-white ${canEdit ? 'cursor-crosshair' : 'cursor-default'}`}
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          className="w-full h-full touch-none block"
        />

        {canEdit && textInput && (
          <input
            type="text"
            autoFocus
            value={textInput.value}
            onChange={(e) => setTextInput({ ...textInput, value: e.target.value })}
            onBlur={commitText}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitText();
              if (e.key === 'Escape') setTextInput(null);
            }}
            placeholder="Type & press Enter"
            style={{ left: textInput.x, top: textInput.y - 16 }}
            className="absolute px-2 py-1 text-sm font-medium border border-blue-500 rounded bg-white text-slate-900 shadow-sm focus:outline-none"
          />
        )}
      </div>
    </div>
  );
}


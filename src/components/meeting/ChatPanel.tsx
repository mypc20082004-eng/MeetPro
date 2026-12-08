import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Download, FileText, Loader2, MessageSquare, Paperclip, Send, X } from 'lucide-react';
import { api } from '../../lib/api';
import type { ChatMessage, MeetingFileAttachment, RoomParticipant } from '../../types';

interface ChatPanelProps {
  messages: ChatMessage[];
  participants: RoomParticipant[];
  selfUserId: string;
  meetingCode: string;
  allowParticipantChat?: boolean;
  isHostOrCoHost?: boolean;
  onSendMessage: (
    content: string,
    recipientId: string,
    recipientName: string,
    attachment?: MeetingFileAttachment
  ) => void;
  onNotify?: (title: string, description?: string, variant?: 'success' | 'error' | 'info') => void;
  onClose: () => void;
}

export function ChatPanel({
  messages,
  participants,
  selfUserId,
  meetingCode,
  allowParticipantChat = true,
  isHostOrCoHost = false,
  onSendMessage,
  onNotify,
  onClose,
}: ChatPanelProps) {
  const [text, setText] = useState('');
  const [recipientId, setRecipientId] = useState('everyone');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const canChat = allowParticipantChat || isHostOrCoHost;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canChat || !text.trim()) return;
    const target = participants.find((p) => p.userId === recipientId);
    const recipientName = target ? target.name : 'Everyone';
    onSendMessage(text.trim(), recipientId, recipientName);
    setText('');
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canChat) return;
    setUploadError(null);

    if (file.size > 10 * 1024 * 1024) {
      setUploadError('File exceeds 10 MB limit.');
      return;
    }

    setUploading(true);
    try {
      const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          const idx = result.indexOf(',');
          resolve(idx >= 0 ? result.slice(idx + 1) : result);
        };
        reader.onerror = () => reject(new Error('Could not read file.'));
        reader.readAsDataURL(file);
      });

      const res = await api.uploadMeetingFile(meetingCode, {
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        base64Data,
      });

      const target = participants.find((p) => p.userId === recipientId);
      const recipientName = target ? target.name : 'Everyone';
      onSendMessage(text.trim() || `Shared ${file.name}`, recipientId, recipientName, res.attachment);
      setText('');
      onNotify?.('File shared', file.name, 'success');
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const exportTranscript = () => {
    const lines = messages.map(
      (m) =>
        `[${new Date(m.createdAt).toLocaleTimeString()}] ${m.senderName} -> ${m.recipientName}: ${m.content}`
    );
    const blob = new Blob([lines.join('\n')], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `meetpro-chat-${meetingCode}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="h-full flex flex-col bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800">
      <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Meeting Chat</h3>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={exportTranscript}
            disabled={messages.length === 0}
            title="Download chat transcript"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors"
          >
            <Download className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close chat panel"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {messages.length === 0 ? (
          <div className="pt-12 text-center space-y-2 px-4">
            <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center mx-auto">
              <MessageSquare className="w-4 h-4" />
            </div>
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
              No messages yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Send messages or share documents securely with everyone or direct recipients.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isSelf = msg.senderId === selfUserId;
            const isDirect = msg.recipientId !== 'everyone';
            return (
              <motion.div
                key={msg.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                className="space-y-1"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    {isSelf ? 'You' : msg.senderName}
                    {isDirect && (
                      <span className="font-normal text-blue-600 dark:text-blue-400">
                        {' '}
                        → {msg.recipientName} (Direct)
                      </span>
                    )}
                  </span>
                  <span className="font-mono tabular-nums">
                    {new Date(msg.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
                <div
                  className={`px-3 py-2 rounded-lg text-xs leading-relaxed break-words space-y-2 ${
                    isSelf
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100'
                  }`}
                >
                  <p>{msg.content}</p>
                  {msg.attachment && (
                    <button
                      type="button"
                      onClick={() =>
                        void api
                          .downloadMeetingFile(msg.attachment!.downloadUrl, msg.attachment!.name)
                          .catch(() => onNotify?.('Download failed', undefined, 'error'))
                      }
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border text-left transition-colors ${
                        isSelf
                          ? 'border-white/25 bg-white/10 hover:bg-white/20 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 text-slate-800 dark:text-slate-100'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <FileText className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate font-medium">{msg.attachment.name}</span>
                      </span>
                      <span className="text-[10px] font-mono opacity-80 shrink-0">
                        {Math.max(1, Math.round(msg.attachment.sizeBytes / 1024))} KB
                      </span>
                    </button>
                  )}
                </div>
              </motion.div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      <form
        onSubmit={handleSubmit}
        className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0"
      >
        {uploadError && (
          <p className="text-[11px] text-red-600 dark:text-red-400">{uploadError}</p>
        )}

        {!canChat ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-2">
            Host has restricted chat to hosts only.
          </p>
        ) : (
          <>
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400">To:</span>
              <select
                value={recipientId}
                onChange={(e) => setRecipientId(e.target.value)}
                className="flex-1 px-2 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              >
                <option value="everyone">Everyone</option>
                {participants
                  .slice(0, 100)
                  .filter((p) => p.userId !== selfUserId)
                  .map((p) => (
                    <option key={p.userId} value={p.userId}>
                      {p.name} (Direct Message)
                    </option>
                  ))}
              </select>
            </div>

            <div className="flex items-center gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                onChange={(e) => void handleFileChange(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                title="Share a secure file (PDF, image, CSV, Office doc up to 10 MB)"
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                {uploading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Paperclip className="w-4 h-4" />
                )}
              </button>
              <input
                type="text"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Type a message..."
                className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="submit"
                disabled={!text.trim()}
                className="p-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white active:scale-95 transition-all"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}

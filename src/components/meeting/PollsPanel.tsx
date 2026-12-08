import { useState } from 'react';
import { motion } from 'motion/react';
import { BarChart3, CheckCircle2, Lock, Plus, Trash2, X } from 'lucide-react';
import type { MeetingPoll } from '../../types';

interface PollsPanelProps {
  polls: MeetingPoll[];
  selfUserId: string;
  isHostOrCoHost: boolean;
  onCreatePoll: (question: string, options: string[]) => void;
  onVotePoll: (pollId: string, optionId: string) => void;
  onClosePoll: (pollId: string) => void;
  onClose: () => void;
}

export function PollsPanel({
  polls,
  selfUserId,
  isHostOrCoHost,
  onCreatePoll,
  onVotePoll,
  onClosePoll,
  onClose,
}: PollsPanelProps) {
  const [creating, setCreating] = useState(false);
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);

  const handleAddOption = () => {
    if (options.length < 6) setOptions([...options, '']);
  };

  const handleRemoveOption = (idx: number) => {
    if (options.length > 2) setOptions(options.filter((_, i) => i !== idx));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanQ = question.trim();
    const cleanOpts = options.map((o) => o.trim()).filter(Boolean);
    if (!cleanQ || cleanOpts.length < 2) return;
    onCreatePoll(cleanQ, cleanOpts);
    setQuestion('');
    setOptions(['', '']);
    setCreating(false);
  };

  return (
    <div className="h-full flex flex-col bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800">
      <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Live Polls ({polls.length})
          </h3>
        </div>
        <div className="flex items-center gap-1">
          {isHostOrCoHost && !creating && (
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Poll</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close polls panel"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {creating && isHostOrCoHost && (
          <form
            onSubmit={handleSubmit}
            className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 space-y-3"
          >
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Poll Question
              </label>
              <input
                type="text"
                required
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Which roadmap priority ships first?"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Options (2–6)
                </span>
                {options.length < 6 && (
                  <button
                    type="button"
                    onClick={handleAddOption}
                    className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    + Add Option
                  </button>
                )}
              </div>
              {options.map((opt, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    required
                    value={opt}
                    onChange={(e) => {
                      const next = [...options];
                      next[idx] = e.target.value;
                      setOptions(next);
                    }}
                    placeholder={`Option ${idx + 1}`}
                    className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                  />
                  {options.length > 2 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveOption(idx)}
                      className="p-1.5 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
              >
                Launch Poll
              </button>
            </div>
          </form>
        )}

        {polls.length === 0 && !creating ? (
          <div className="pt-12 text-center space-y-2 px-4">
            <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center mx-auto">
              <BarChart3 className="w-4 h-4" />
            </div>
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">No active polls</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {isHostOrCoHost
                ? 'Create a live poll to gather instant feedback from all participants.'
                : 'When the host launches a poll, you can vote and view real-time results here.'}
            </p>
          </div>
        ) : (
          polls.map((poll) => {
            const totalVotes = poll.options.reduce((sum, o) => sum + o.votes, 0);
            const hasVoted = poll.votedUserIds.includes(selfUserId);
            const canVote = !poll.isClosed && !hasVoted;

            return (
              <motion.div
                key={poll.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-semibold text-slate-900 dark:text-white leading-snug">
                      {poll.question}
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
                      {totalVotes} {totalVotes === 1 ? 'vote' : 'votes'} · By {poll.createdBy}
                    </p>
                  </div>
                  {poll.isClosed && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
                      <Lock className="w-3 h-3" /> Closed
                    </span>
                  )}
                </div>

                <div className="space-y-2">
                  {poll.options.map((opt) => {
                    const pct = totalVotes > 0 ? Math.round((opt.votes / totalVotes) * 100) : 0;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={!canVote}
                        onClick={() => onVotePoll(poll.id, opt.id)}
                        className={`relative w-full text-left p-2.5 rounded-lg border overflow-hidden transition-colors ${
                          canVote
                            ? 'border-slate-200 dark:border-slate-700 hover:border-blue-500 bg-white dark:bg-slate-900 cursor-pointer'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 cursor-default'
                        }`}
                      >
                        <div
                          className="absolute inset-y-0 left-0 bg-blue-500/15 dark:bg-blue-500/20 transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                        <div className="relative z-10 flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {opt.label}
                          </span>
                          <span className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300 shrink-0">
                            {pct}% ({opt.votes})
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between pt-1">
                  {hasVoted ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Vote recorded
                    </span>
                  ) : (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {poll.isClosed ? 'Voting ended' : 'Select an option to vote'}
                    </span>
                  )}
                  {isHostOrCoHost && !poll.isClosed && (
                    <button
                      type="button"
                      onClick={() => onClosePoll(poll.id)}
                      className="text-[11px] font-semibold text-red-600 dark:text-red-400 hover:underline"
                    >
                      End Poll
                    </button>
                  )}
                </div>
              </motion.div>
            );
          })
        )}
      </div>
    </div>
  );
}

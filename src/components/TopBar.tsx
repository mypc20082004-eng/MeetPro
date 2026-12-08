import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Bell, CheckCheck, Moon, Plus, Sun, Video } from 'lucide-react';
import type { AppNotification, ThemeMode, UserProfile, WorkspaceTab } from '../types';

interface TopBarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  user: UserProfile;
  notifications: AppNotification[];
  onMarkNotificationRead: (id: string) => void;
  onMarkAllNotificationsRead: () => void;
  onSelectNotification: (notification: AppNotification) => void;
  onOpenCreateMeeting: () => void;
}

const TAB_TITLES: Record<WorkspaceTab, string> = {
  home: 'Workspace / Overview',
  schedule: 'Workspace / Schedule',
  history: 'Workspace / History & Recordings',
  profile: 'Workspace / Profile & Avatar',
  admin: 'Workspace / Admin Console',
};

export function TopBar({
  activeTab,
  onSelectTab,
  theme,
  onToggleTheme,
  user,
  notifications,
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onSelectNotification,
  onOpenCreateMeeting,
}: TopBarProps) {
  const [notifOpen, setNotifOpen] = useState(false);
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return (
    <header className="h-16 px-4 lg:px-8 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4 shrink-0 relative z-20">
      <div className="flex items-center gap-3 min-w-0">
        <span className="md:hidden w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
          <Video className="w-4 h-4" />
        </span>
        <AnimatePresence mode="wait">
          <motion.span
            key={activeTab}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.14 }}
            className="text-sm font-medium text-slate-600 dark:text-slate-300 truncate"
          >
            {TAB_TITLES[activeTab]}
          </motion.span>
        </AnimatePresence>
      </div>

      <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
        {/* Notifications Bell */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setNotifOpen((v) => !v)}
            aria-label="Notifications"
            className="relative p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors active:scale-95"
          >
            <Bell className="w-4 h-4" />
            {unreadCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-blue-600 text-white text-[10px] font-mono font-semibold flex items-center justify-center">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>

          <AnimatePresence>
            {notifOpen && (
              <motion.div
                initial={{ opacity: 0, y: 6, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 6, scale: 0.97 }}
                transition={{ duration: 0.15 }}
                className="absolute right-0 mt-2 w-80 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl overflow-hidden z-50"
              >
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900 dark:text-white">
                    Notifications ({unreadCount} unread)
                  </span>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={onMarkAllNotificationsRead}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      <span>Mark all read</span>
                    </button>
                  )}
                </div>

                <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                  {notifications.length === 0 ? (
                    <p className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                      No notifications yet.
                    </p>
                  ) : (
                    notifications.slice(0, 15).map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          onMarkNotificationRead(n.id);
                          onSelectNotification(n);
                          setNotifOpen(false);
                        }}
                        className={`w-full text-left px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors flex items-start gap-2.5 ${
                          n.isRead ? 'opacity-70' : 'bg-blue-50/40 dark:bg-blue-950/20'
                        }`}
                      >
                        {!n.isRead && (
                          <span className="w-2 h-2 rounded-full bg-blue-600 mt-1.5 shrink-0" />
                        )}
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {n.title}
                          </p>
                          {n.body && (
                            <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2">
                              {n.body}
                            </p>
                          )}
                          <p className="text-[10px] font-mono text-slate-400">
                            {new Date(n.createdAt).toLocaleString([], {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </p>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label="Toggle theme"
          className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors active:scale-95"
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={theme}
              initial={{ opacity: 0, rotate: -20, scale: 0.85 }}
              animate={{ opacity: 1, rotate: 0, scale: 1 }}
              exit={{ opacity: 0, rotate: 20, scale: 0.85 }}
              transition={{ duration: 0.14 }}
              className="block"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </motion.span>
          </AnimatePresence>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('profile')}
          aria-label="Open profile"
          className="md:hidden w-8 h-8 rounded-full overflow-hidden border border-slate-200 dark:border-slate-700 active:scale-95 transition-transform"
        >
          <img
            src={user.avatarUrl}
            alt={user.fullName}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        </button>

        <button
          type="button"
          onClick={onOpenCreateMeeting}
          className="flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-all active:scale-[0.98] whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>New Meeting</span>
        </button>
      </div>
    </header>
  );
}


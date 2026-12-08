import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { Calendar, Clock, Home, ShieldCheck, UserCircle, AlertCircle, X } from 'lucide-react';
import { AdminDashboard } from './components/AdminDashboard';
import { AuthScreen } from './components/AuthScreen';
import { CreateMeetingModal } from './components/CreateMeetingModal';
import { DashboardHome } from './components/DashboardHome';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HistoryView } from './components/HistoryView';
import { MeetingRoom } from './components/meeting/MeetingRoom';
import { PreJoinModal } from './components/PreJoinModal';
import { ProfileView } from './components/ProfileView';
import { ScheduleView } from './components/ScheduleView';
import { Sidebar } from './components/Sidebar';
import { ToastStack, type ToastItem } from './components/ToastStack';
import { TopBar } from './components/TopBar';
import { ApiError, api, getAuthToken, setAuthToken } from './lib/api';
import { formatSupabaseAuthError, supabaseClient } from './lib/supabase';
import type {
  AppNotification,
  MeetingInvitation,
  MeetingRecord,
  MeetingScaleMode,
  RecordingRecord,
  SystemConfigStatus,
  ThemeMode,
  UserProfile,
  VirtualBgId,
  WorkspaceTab,
} from './types';

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = window.localStorage.getItem('meetpro_theme');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [configStatus, setConfigStatus] = useState<SystemConfigStatus | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('home');
  const [meetings, setMeetings] = useState<MeetingRecord[]>([]);
  const [invitations, setInvitations] = useState<MeetingInvitation[]>([]);
  const [recordings, setRecordings] = useState<RecordingRecord[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [authRestoring, setAuthRestoring] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const handledOAuthCodeRef = useRef<string | null>(null);

  const [createMeetingPrompt, setCreateMeetingPrompt] = useState<{
    startScreenShare: boolean;
  } | null>(null);

  const [preJoinTarget, setPreJoinTarget] = useState<{
    meeting: MeetingRecord;
    passcode?: string;
    startScreenShare?: boolean;
  } | null>(null);

  const [activeSession, setActiveSession] = useState<{
    meeting: MeetingRecord;
    isMuted: boolean;
    isCameraOff: boolean;
    virtualBg: VirtualBgId;
    passcode?: string;
    initialScreenShare?: boolean;
    selectedAudioDeviceId?: string;
    selectedVideoDeviceId?: string;
    selectedSpeakerDeviceId?: string;
  } | null>(null);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const addToast = useCallback(
    (title: string, description?: string, variant: 'success' | 'error' | 'info' = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, title, description, variant }]);
      window.setTimeout(() => {
        dismissToast(id);
      }, 4000);
    },
    [dismissToast]
  );

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    window.localStorage.setItem('meetpro_theme', theme);
  }, [theme]);

  useEffect(() => {
    void api.getConfigStatus().then(setConfigStatus).catch(() => undefined);
  }, []);

  // Handle Supabase OAuth callback redirects, PKCE exchange & session restoration
  useEffect(() => {
    const url = new URL(window.location.href);
    const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
    const authCode = url.searchParams.get('code');
    const oauthErrorCode =
      url.searchParams.get('error_code') ||
      url.searchParams.get('error') ||
      hashParams.get('error_code') ||
      hashParams.get('error');
    const oauthErrorDescription =
      url.searchParams.get('error_description') ||
      hashParams.get('error_description');

    const hasOAuthCallbackParams = Boolean(
      oauthErrorCode ||
        oauthErrorDescription ||
        authCode ||
        hashParams.has('access_token') ||
        hashParams.has('refresh_token')
    );

    const cleanOAuthParamsFromUrl = () => {
      const cleaned = new URL(window.location.href);
      ['code', 'state', 'error', 'error_code', 'error_description'].forEach((k) =>
        cleaned.searchParams.delete(k)
      );
      if (
        cleaned.hash.includes('access_token=') ||
        cleaned.hash.includes('error=') ||
        cleaned.hash.includes('refresh_token=')
      ) {
        cleaned.hash = '';
      }
      const nextUrl = `${cleaned.pathname}${cleaned.search}${cleaned.hash}`;
      window.history.replaceState({}, document.title, nextUrl || '/');
    };

    if (oauthErrorCode || oauthErrorDescription) {
      setAuthError(
        formatSupabaseAuthError(
          oauthErrorDescription || oauthErrorCode || 'Google OAuth sign-in failed.',
          oauthErrorCode || 'oauth_error'
        )
      );
      cleanOAuthParamsFromUrl();
    }

    if (!supabaseClient) return;

    let active = true;
    let inFlightToken: string | null = null;
    setAuthRestoring(hasOAuthCallbackParams);

    const syncAccessToken = async (accessToken: string) => {
      if (!accessToken || getAuthToken() === accessToken) return;
      if (inFlightToken === accessToken) return;
      inFlightToken = accessToken;
      try {
        const res = await api.exchangeSupabaseToken(accessToken);
        if (!active) return;
        setAuthToken(res.token);
        setUser(res.user);
        setAuthError(null);
      } catch (err) {
        if (!active) return;
        const apiErr = err instanceof ApiError ? err : null;
        const msg = err instanceof Error ? err.message : 'Unable to verify your Supabase session.';
        setAuthError(formatSupabaseAuthError(msg, apiErr?.code));
        // Only clear Supabase session when token is invalid/suspended—preserve session on transient network errors
        if (apiErr?.code !== 'network_error') {
          setAuthToken(null);
          setUser(null);
          await supabaseClient?.auth.signOut().catch(() => undefined);
        }
      } finally {
        if (inFlightToken === accessToken) {
          inFlightToken = null;
        }
      }
    };

    const restoreSession = async () => {
      try {
        let { data, error } = await supabaseClient!.auth.getSession();
        if (!active) return;

        // If PKCE ?code= was returned and detectSessionInUrl did not exchange it yet, exchange once explicitly
        if (!error && !data.session && authCode && handledOAuthCodeRef.current !== authCode) {
          handledOAuthCodeRef.current = authCode;
          const exchanged = await supabaseClient!.auth.exchangeCodeForSession(authCode);
          if (!active) return;
          data = exchanged.data;
          error = exchanged.error;
        }

        if (error) {
          setAuthError(
            formatSupabaseAuthError(
              error.message,
              error.code || (hasOAuthCallbackParams ? 'oauth_error' : undefined)
            )
          );
          return;
        }

        const accessToken = data.session?.access_token;
        if (accessToken) {
          await syncAccessToken(accessToken);
        } else if (hasOAuthCallbackParams && !oauthErrorCode && !oauthErrorDescription) {
          setAuthError(
            formatSupabaseAuthError(
              'OAuth callback completed without an active Supabase session.',
              'missing_session'
            )
          );
        }
      } catch (err) {
        if (active) {
          setAuthError(
            formatSupabaseAuthError(
              err instanceof Error ? err.message : 'Failed to restore session.'
            )
          );
        }
      } finally {
        if (hasOAuthCallbackParams) {
          cleanOAuthParamsFromUrl();
        }
        if (active) {
          setAuthRestoring(false);
        }
      }
    };

    void restoreSession();

    const { data: sub } = supabaseClient.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        setAuthToken(null);
        setUser(null);
        return;
      }
      if (session?.access_token) {
        void syncAccessToken(session.access_token).finally(() => {
          if (hasOAuthCallbackParams) {
            cleanOAuthParamsFromUrl();
          }
          if (active) setAuthRestoring(false);
        });
      }
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const refreshWorkspaceData = useCallback(async () => {
    setLoadingWorkspace(true);
    try {
      const [mRes, rRes, iRes, nRes] = await Promise.all([
        api.listMeetings(),
        api.listRecordings(),
        api.listMyInvitations(),
        api.listNotifications().catch(() => ({ notifications: [] })),
      ]);
      setMeetings(mRes.meetings);
      setInvitations(iRes.invitations);
      setNotifications(nRes.notifications);
      setRecordings((prev) => {
        const localBlobById = new Map(
          prev.filter((r) => r.localBlobUrl).map((r) => [r.id, r.localBlobUrl])
        );
        return rRes.recordings.map((rec) => ({
          ...rec,
          localBlobUrl: localBlobById.get(rec.id),
        }));
      });
    } catch {
      // Non-fatal
    } finally {
      setLoadingWorkspace(false);
    }
  }, []);

  const handleOpenPreJoin = useCallback(async (code: string, passcode?: string) => {
    setBannerError(null);
    const res = await api.getMeeting(code);
    if (passcode) {
      await api.verifyMeeting(code, passcode);
    }
    setPreJoinTarget({ meeting: res.meeting, passcode });
  }, []);

  useEffect(() => {
    if (!user) return;
    void refreshWorkspaceData();

    const params = new URLSearchParams(window.location.search);
    const joinCode = params.get('join');
    if (joinCode) {
      void handleOpenPreJoin(joinCode).catch((err) => {
        setBannerError(err instanceof Error ? err.message : 'Meeting not found');
      });
    }
  }, [user?.id, refreshWorkspaceData, handleOpenPreJoin]);

  const handleToggleTheme = () => {
    setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // Ignore
    }
    if (supabaseClient) {
      await supabaseClient.auth.signOut().catch(() => undefined);
    }
    setAuthToken(null);
    setUser(null);
    setActiveSession(null);
    setPreJoinTarget(null);
    setCreateMeetingPrompt(null);
  };

  const handleCreateInstantMeeting = async (options: {
    title: string;
    passcode?: string;
    waitingRoomEnabled: boolean;
    startScreenShare: boolean;
    scaleMode: MeetingScaleMode;
  }) => {
    if (!user) return;
    setBannerError(null);
    const res = await api.createMeeting({
      title: options.title,
      passcode: options.passcode,
      waitingRoomEnabled: options.waitingRoomEnabled,
      scaleMode: options.scaleMode,
      audioFirstMode: options.scaleMode === 'large',
      status: 'live',
    });
    await refreshWorkspaceData();
    setCreateMeetingPrompt(null);
    setPreJoinTarget({
      meeting: res.meeting,
      passcode: options.passcode,
      startScreenShare: options.startScreenShare,
    });
    addToast('Meeting room created', `ID ${res.meeting.meetingCode}`, 'success');
  };

  const handleRespondInvitation = async (
    inv: MeetingInvitation,
    status: 'accepted' | 'declined'
  ) => {
    try {
      await api.respondToInvitation(inv.id, status);
      setInvitations((prev) =>
        prev.map((item) => (item.id === inv.id ? { ...item, status } : item))
      );
      if (status === 'accepted') {
        await handleOpenPreJoin(inv.meetingCode);
      } else {
        addToast('Invitation declined', inv.meetingTitle, 'info');
      }
    } catch (err) {
      addToast(
        'Invitation action failed',
        err instanceof Error ? err.message : undefined,
        'error'
      );
    }
  };

  const handleStartPersonalMeeting = async () => {
    try {
      const res = await api.startPersonalMeeting();
      await refreshWorkspaceData();
      setPreJoinTarget({ meeting: res.meeting });
    } catch (err) {
      addToast(
        'Could not start Personal Room',
        err instanceof Error ? err.message : undefined,
        'error'
      );
    }
  };

  const handleMarkNotificationRead = (id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    void api.markNotificationRead(id).catch(() => undefined);
  };

  const handleMarkAllNotificationsRead = () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    void api.markAllNotificationsRead().catch(() => undefined);
  };

  const handleSelectNotification = (note: AppNotification) => {
    if (note.type === 'recording') {
      setActiveTab('history');
      return;
    }
    if (note.meetingCode) {
      void handleOpenPreJoin(note.meetingCode).catch((err) => {
        addToast('Meeting unavailable', err instanceof Error ? err.message : undefined, 'error');
      });
    }
  };

  const handleConfirmPreJoin = async (opts: {
    isMuted: boolean;
    isCameraOff: boolean;
    virtualBg: VirtualBgId;
    passcode?: string;
    selectedAudioDeviceId?: string;
    selectedVideoDeviceId?: string;
    selectedSpeakerDeviceId?: string;
  }) => {
    if (!preJoinTarget) return;
    setBannerError(null);
    await api.verifyMeeting(preJoinTarget.meeting.meetingCode, opts.passcode);
    setActiveSession({
      meeting: preJoinTarget.meeting,
      isMuted: opts.isMuted,
      isCameraOff: opts.isCameraOff,
      virtualBg: opts.virtualBg,
      passcode: opts.passcode,
      initialScreenShare: preJoinTarget.startScreenShare,
      selectedAudioDeviceId: opts.selectedAudioDeviceId,
      selectedVideoDeviceId: opts.selectedVideoDeviceId,
      selectedSpeakerDeviceId: opts.selectedSpeakerDeviceId,
    });
    setPreJoinTarget(null);
  };

  return (
    <ErrorBoundary fallbackTitle="MeetPro Workspace Error">
    <MotionConfig reducedMotion="user">
      <ToastStack toasts={toasts} onDismiss={dismissToast} />

      {!user ? (
        <AuthScreen
          theme={theme}
          onToggleTheme={handleToggleTheme}
          configStatus={configStatus}
          oauthLoading={authRestoring}
          externalError={authError}
          onClearExternalError={() => setAuthError(null)}
          onAuthenticated={(u) => {
            setUser(u);
            setAuthError(null);
            addToast('Signed in', `Welcome back, ${u.fullName}.`, 'success');
          }}
        />
      ) : (
        <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
          <Sidebar
            activeTab={activeTab}
            onSelectTab={setActiveTab}
            user={user}
            collapsed={sidebarCollapsed}
            onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
            onLogout={() => void handleLogout()}
          />

          <div className="flex-1 flex flex-col min-w-0 pb-16 md:pb-0">
            <TopBar
              activeTab={activeTab}
              onSelectTab={setActiveTab}
              theme={theme}
              onToggleTheme={handleToggleTheme}
              user={user}
              notifications={notifications}
              onMarkNotificationRead={handleMarkNotificationRead}
              onMarkAllNotificationsRead={handleMarkAllNotificationsRead}
              onSelectNotification={handleSelectNotification}
              onOpenCreateMeeting={() => setCreateMeetingPrompt({ startScreenShare: false })}
            />

            {bannerError && (
              <div className="mx-6 mt-4 p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{bannerError}</span>
                </div>
                <button type="button" onClick={() => setBannerError(null)}>
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            <main className="flex-1 overflow-y-auto">
              <AnimatePresence mode="wait">
                <motion.div
                  key={activeTab}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                >
                  {activeTab === 'home' && (
                    <DashboardHome
                      user={user}
                      meetings={meetings}
                      invitations={invitations}
                      loadingMeetings={loadingWorkspace}
                      configStatus={configStatus}
                      onOpenCreateMeeting={(withShare = false) =>
                        setCreateMeetingPrompt({ startScreenShare: withShare })
                      }
                      onStartPersonalMeeting={handleStartPersonalMeeting}
                      onJoinMeeting={handleOpenPreJoin}
                      onRespondInvitation={handleRespondInvitation}
                      onNavigateTab={setActiveTab}
                      onNotify={addToast}
                    />
                  )}

                  {activeTab === 'schedule' && (
                    <ScheduleView
                      user={user}
                      meetings={meetings}
                      onMeetingsChanged={() => void refreshWorkspaceData()}
                      onStartMeeting={async (code, pass) => {
                        try {
                          await handleOpenPreJoin(code, pass);
                        } catch (err) {
                          addToast(
                            'Unable to open meeting',
                            err instanceof Error ? err.message : undefined,
                            'error'
                          );
                        }
                      }}
                      onNotify={addToast}
                    />
                  )}

                  {activeTab === 'history' && (
                    <HistoryView
                      meetings={meetings}
                      recordings={recordings}
                      loading={loadingWorkspace}
                      onRejoinMeeting={async (code) => {
                        try {
                          await handleOpenPreJoin(code);
                        } catch (err) {
                          addToast(
                            'Unable to join meeting',
                            err instanceof Error ? err.message : undefined,
                            'error'
                          );
                        }
                      }}
                      onNotify={addToast}
                    />
                  )}

                  {activeTab === 'profile' && (
                    <ProfileView
                      user={user}
                      theme={theme}
                      onToggleTheme={handleToggleTheme}
                      onUserUpdated={(updated) => setUser(updated)}
                      onNotify={addToast}
                    />
                  )}

                  {activeTab === 'admin' && user.role === 'admin' && (
                    <AdminDashboard onNotify={addToast} />
                  )}
                </motion.div>
              </AnimatePresence>
            </main>
          </div>

          {/* Mobile Bottom Navigation */}
          <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 h-14 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-around px-2">
            {[
              { id: 'home' as const, icon: Home, label: 'Home' },
              { id: 'schedule' as const, icon: Calendar, label: 'Schedule' },
              { id: 'history' as const, icon: Clock, label: 'History' },
              { id: 'profile' as const, icon: UserCircle, label: 'Profile' },
              ...(user.role === 'admin'
                ? [{ id: 'admin' as const, icon: ShieldCheck, label: 'Admin' }]
                : []),
            ].map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex flex-col items-center gap-0.5 px-2 py-1 text-[10px] font-medium transition-colors ${
                    active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <AnimatePresence>
            {createMeetingPrompt && (
              <CreateMeetingModal
                defaultTitle={`${user.fullName}'s Instant Meeting`}
                initialScreenShare={createMeetingPrompt.startScreenShare}
                onCancel={() => setCreateMeetingPrompt(null)}
                onCreate={handleCreateInstantMeeting}
              />
            )}
          </AnimatePresence>

          <AnimatePresence>
            {preJoinTarget && (
              <PreJoinModal
                meeting={preJoinTarget.meeting}
                initialPasscode={preJoinTarget.passcode}
                onCancel={() => setPreJoinTarget(null)}
                onJoinConfirmed={handleConfirmPreJoin}
              />
            )}
          </AnimatePresence>

          {activeSession && (
            <ErrorBoundary fallbackTitle="Meeting Room Error">
              <MeetingRoom
                meeting={activeSession.meeting}
                user={user}
                initialMuted={activeSession.isMuted}
                initialCameraOff={activeSession.isCameraOff}
                initialVirtualBg={activeSession.virtualBg}
                initialScreenShare={activeSession.initialScreenShare}
                selectedAudioDeviceId={activeSession.selectedAudioDeviceId}
                selectedVideoDeviceId={activeSession.selectedVideoDeviceId}
                selectedSpeakerDeviceId={activeSession.selectedSpeakerDeviceId}
                livekitEgressConfigured={Boolean(configStatus?.livekitEgressConfigured)}
                passcode={activeSession.passcode}
                onLeave={() => {
                  setActiveSession(null);
                  void refreshWorkspaceData();
                }}
                onRecordingSaved={(rec) => {
                  setRecordings((prev) => [rec, ...prev.filter((r) => r.id !== rec.id)]);
                }}
                onNotify={addToast}
              />
            </ErrorBoundary>
          )}
        </div>
      )}
    </MotionConfig>
    </ErrorBoundary>
  );
}

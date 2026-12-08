import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowRight,
  Briefcase,
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  Moon,
  Sun,
  User,
  Video,
} from 'lucide-react';
import { ApiError, api, setAuthToken } from '../lib/api';
import {
  formatSupabaseAuthError,
  isSupabaseClientConfigured,
  resendVerificationSupabase,
  sendPasswordResetSupabase,
  signInWithEmailSupabase,
  signInWithGoogleSupabase,
  signUpWithEmailSupabase,
  updatePasswordSupabase,
} from '../lib/supabase';
import type { SystemConfigStatus, ThemeMode, UserProfile } from '../types';

interface AuthScreenProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  configStatus: SystemConfigStatus | null;
  oauthLoading?: boolean;
  externalError?: string | null;
  onClearExternalError?: () => void;
  onAuthenticated: (user: UserProfile) => void;
}

export function AuthScreen({
  theme,
  onToggleTheme,
  configStatus,
  oauthLoading = false,
  externalError = null,
  onClearExternalError,
  onAuthenticated,
}: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'signup' | 'forgot' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState<string | null>(null);

  useEffect(() => {
    if (externalError) {
      setError(externalError);
    }
  }, [externalError]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('auth') === 'recovery') {
      setMode('reset');
      setInfoNotice('Enter your new password below to complete recovery.');
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoNotice(null);

    if (mode === 'forgot') {
      if (!email.trim().includes('@')) {
        setError('Please enter a valid email address.');
        return;
      }
      setLoading(true);
      try {
        if (isSupabaseClientConfigured) {
          const res = await sendPasswordResetSupabase(email.trim());
          if (res.error) throw new Error(res.error);
          setInfoNotice(
            'Password reset link sent to your email. Follow the link to choose a new password.'
          );
        } else {
          const res = await api.forgotPassword(email.trim());
          if (res.resetToken) {
            setResetToken(res.resetToken);
            setMode('reset');
            setInfoNotice(
              'Local recovery token issued. Enter your new password below to reset access.'
            );
          } else {
            setInfoNotice(
              'If an account exists for that email, a reset instruction has been generated.'
            );
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to request password reset');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (mode === 'reset') {
      if (newPassword.length < 6) {
        setError('New password must be at least 6 characters.');
        return;
      }
      setLoading(true);
      try {
        if (isSupabaseClientConfigured && !resetToken) {
          const res = await updatePasswordSupabase(newPassword);
          if (res.error) throw new Error(res.error);
        } else {
          await api.resetPassword(resetToken.trim(), newPassword);
        }
        setPassword('');
        setNewPassword('');
        setResetToken('');
        setMode('login');
        setInfoNotice('Password updated. Sign in with your new password.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to update password');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!email.trim().includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (mode === 'signup' && !fullName.trim()) {
      setError('Please enter your full name.');
      return;
    }

    setLoading(true);
    try {
      if (isSupabaseClientConfigured) {
        if (mode === 'signup') {
          const sbRes = await signUpWithEmailSupabase({
            email: email.trim(),
            password,
            fullName: fullName.trim(),
            jobTitle: jobTitle.trim() || undefined,
          });
          if (sbRes.error) throw new Error(sbRes.error);
          if (sbRes.needsVerification) {
            setPendingVerificationEmail(email.trim());
            setInfoNotice(
              `Verification email sent to ${email.trim()}. Confirm your inbox before signing in.`
            );
            setMode('login');
            setLoading(false);
            return;
          }
          if (sbRes.accessToken) {
            const exchanged = await api.exchangeSupabaseToken(sbRes.accessToken);
            setAuthToken(exchanged.token);
            onAuthenticated(exchanged.user);
            return;
          }
        } else {
          const sbRes = await signInWithEmailSupabase({ email: email.trim(), password });
          if (sbRes.error) throw new Error(sbRes.error);
          if (sbRes.accessToken) {
            const exchanged = await api.exchangeSupabaseToken(sbRes.accessToken);
            setAuthToken(exchanged.token);
            onAuthenticated(exchanged.user);
            return;
          }
        }
      }

      const result =
        mode === 'login'
          ? await api.login({ email, password })
          : await api.signup({ email, password, fullName, jobTitle });
      setAuthToken(result.token);
      onAuthenticated(result.user);
    } catch (err) {
      const apiErr = err instanceof ApiError ? err : null;
      setError(
        formatSupabaseAuthError(
          err instanceof Error ? err.message : 'Authentication failed',
          apiErr?.code
        )
      );
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    if (!pendingVerificationEmail) return;
    setLoading(true);
    setError(null);
    const res = await resendVerificationSupabase(pendingVerificationEmail);
    setLoading(false);
    if (res.error) {
      setError(res.error);
    } else {
      setInfoNotice(`Verification email resent to ${pendingVerificationEmail}.`);
    }
  };

  const handleGoogleClick = async () => {
    setError(null);
    setInfoNotice(null);
    onClearExternalError?.();
    setGoogleLoading(true);
    try {
      const res = await signInWithGoogleSupabase();
      if (res.error) {
        setError(formatSupabaseAuthError(res.error));
        setGoogleLoading(false);
      }
    } catch (err) {
      setError(
        formatSupabaseAuthError(
          err instanceof Error ? err.message : 'Unable to start Google authentication.'
        )
      );
      setGoogleLoading(false);
    }
  };

  const headingTitle =
    mode === 'login'
      ? 'Sign in to MeetPro'
      : mode === 'signup'
        ? 'Create your account'
        : mode === 'forgot'
          ? 'Reset your password'
          : 'Choose a new password';

  const headingSubtitle =
    mode === 'login'
      ? 'Use your Gmail or workspace credentials to continue.'
      : mode === 'signup'
        ? 'Set up your MeetPro profile in seconds.'
        : mode === 'forgot'
          ? 'Enter your email address to receive password recovery instructions.'
          : 'Set a strong password of at least 6 characters.';

  return (
    <div className="min-h-screen relative overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 flex flex-col">
      {/* Subtle animated ambient gradient mesh */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="animate-gradient-drift absolute -top-1/3 -left-1/4 w-[80vw] h-[80vw] max-w-[900px] max-h-[900px] rounded-full bg-radial from-blue-500/10 via-sky-400/5 to-transparent dark:from-blue-600/15 dark:via-indigo-500/5 dark:to-transparent blur-3xl" />
        <div className="animate-gradient-drift absolute -bottom-1/3 -right-1/4 w-[70vw] h-[70vw] max-w-[800px] max-h-[800px] rounded-full bg-radial from-sky-500/10 via-blue-400/5 to-transparent dark:from-sky-500/10 dark:via-blue-600/5 dark:to-transparent blur-3xl" />
      </div>

      <header className="relative z-10 flex items-center justify-between gap-8 px-6 lg:px-10 py-4 border-b border-slate-200/80 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/85 backdrop-blur-md">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <span className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shadow-xs">
            <Video className="w-4 h-4" />
          </span>
          <span className="text-lg font-display font-bold tracking-tight">MeetPro</span>
        </div>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-400">
          <span className="whitespace-nowrap shrink-0">HD Conferencing</span>
          <span className="whitespace-nowrap shrink-0">Breakout Rooms</span>
          <span className="whitespace-nowrap shrink-0">Live Whiteboard</span>
          <span className="whitespace-nowrap shrink-0">1,000+ SFU Ready</span>
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Toggle color theme"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors active:scale-95"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      <main className="relative z-10 flex-1 grid lg:grid-cols-12 items-stretch">
        {/* Left editorial showcase */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
          className="lg:col-span-7 flex flex-col justify-between p-8 lg:p-16 border-b lg:border-b-0 lg:border-r border-slate-200/80 dark:border-slate-800/80 bg-white/70 dark:bg-slate-900/65 backdrop-blur-sm"
        >
          <div className="max-w-xl">
            <p className="text-xs font-semibold text-blue-600 dark:text-blue-400 mb-3">
              Enterprise Video Collaboration
            </p>
            <h1 className="text-3xl lg:text-5xl font-display font-bold tracking-tight text-slate-900 dark:text-white leading-[1.12] [text-wrap:balance] mb-5">
              High-definition meetings built for focused teams.
            </h1>
            <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed mb-10">
              Host password-protected rooms with waiting room moderation, stage speaker/audience
              roles, collaborative whiteboards, live captions, polls, AI summaries, and breakout
              sessions in one unified workspace.
            </p>

            <div className="grid sm:grid-cols-2 gap-6 pt-6 border-t border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">
                  LiveKit SFU &amp; Large Mode
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  Server-signed 15-minute LiveKit tokens with simulcast, adaptive streaming, and
                  selective video subscriptions for large town halls.
                </p>
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">
                  Host &amp; Admin Governance
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  Co-host delegation, waiting room admit/deny, mute-all controls, CSV usage exports,
                  and workspace moderation.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-12 pt-6 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-500 dark:text-slate-400">
            <span>
              Supabase Auth:{' '}
              <strong className="font-medium text-slate-700 dark:text-slate-200">
                {configStatus?.supabaseConfigured ? 'Connected' : 'Local Workspace Mode'}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              LiveKit SFU:{' '}
              <strong className="font-medium text-slate-700 dark:text-slate-200">
                {configStatus?.livekitConfigured ? 'Connected' : 'WebRTC Mesh Ready'}
              </strong>
            </span>
          </div>
        </motion.section>

        {/* Right authentication form */}
        <section className="lg:col-span-5 flex items-center justify-center p-6 lg:p-12">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.32, delay: 0.05, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-7 shadow-sm"
          >
            <div className="mb-6">
              <AnimatePresence mode="wait">
                <motion.div
                  key={mode}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.14 }}
                >
                  <h2 className="text-xl font-display font-bold text-slate-900 dark:text-white">
                    {headingTitle}
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                    {headingSubtitle}
                  </p>
                </motion.div>
              </AnimatePresence>
            </div>

            {(mode === 'login' || mode === 'signup') && (
              <>
                <div className="relative grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg mb-5">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError(null);
                      setInfoNotice(null);
                    }}
                    className={`relative z-10 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                      mode === 'login'
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {mode === 'login' && (
                      <motion.span
                        layoutId="auth-mode-pill"
                        transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                        className="absolute inset-0 bg-white dark:bg-slate-900 rounded-md shadow-xs -z-10"
                      />
                    )}
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('signup');
                      setError(null);
                      setInfoNotice(null);
                    }}
                    className={`relative z-10 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                      mode === 'signup'
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {mode === 'signup' && (
                      <motion.span
                        layoutId="auth-mode-pill"
                        transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                        className="absolute inset-0 bg-white dark:bg-slate-900 rounded-md shadow-xs -z-10"
                      />
                    )}
                    Create Account
                  </button>
                </div>

                {/* Continue with Google (Supabase OAuth) */}
                <button
                  type="button"
                  onClick={handleGoogleClick}
                  disabled={loading || googleLoading || oauthLoading}
                  className="w-full flex items-center justify-center gap-2.5 py-2.5 px-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/70 disabled:opacity-60 text-sm font-medium text-slate-800 dark:text-slate-100 transition-all active:scale-[0.99] mb-3"
                >
                  {googleLoading || oauthLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-blue-600 dark:text-blue-400 shrink-0" />
                      <span>
                        {oauthLoading
                          ? 'Completing Google sign-in...'
                          : 'Redirecting to Google...'}
                      </span>
                    </>
                  ) : (
                    <>
                      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          fill="#4285F4"
                          d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                        />
                        <path
                          fill="#34A853"
                          d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                        />
                        <path
                          fill="#EA4335"
                          d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                        />
                      </svg>
                      <span>Continue with Google</span>
                    </>
                  )}
                </button>

                {typeof window !== 'undefined' && window.self !== window.top && (
                  <p className="mb-4 text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-lg px-3 py-2 leading-relaxed">
                    Google Sign-In blocks embedded iframes (403 / X-Frame-Options).{' '}
                    <a
                      href={window.location.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold underline hover:no-underline"
                    >
                      Open MeetPro in a new tab
                    </a>{' '}
                    to test Google OAuth directly.
                  </p>
                )}

                <div className="relative flex items-center justify-center my-4">
                  <div className="border-t border-slate-200 dark:border-slate-800 w-full" />
                  <span className="px-3 text-xs text-slate-400 bg-white dark:bg-slate-900 whitespace-nowrap">
                    or with email
                  </span>
                  <div className="border-t border-slate-200 dark:border-slate-800 w-full" />
                </div>
              </>
            )}

            <AnimatePresence>
              {error && (
                <motion.div
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.16 }}
                  className="mb-4 p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </motion.div>
              )}
              {infoNotice && (
                <motion.div
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.16 }}
                  className="mb-4 p-3 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-700 dark:text-emerald-300 space-y-2"
                >
                  <div className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{infoNotice}</span>
                  </div>
                  {pendingVerificationEmail && isSupabaseClientConfigured && (
                    <button
                      type="button"
                      onClick={() => void handleResendVerification()}
                      className="text-xs font-semibold underline hover:no-underline"
                    >
                      Resend verification email
                    </button>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'signup' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Full Name
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Elena Rostova"
                        className="w-full pl-9 pr-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500 transition-shadow"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Job Title (optional)
                    </label>
                    <div className="relative">
                      <Briefcase className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={jobTitle}
                        onChange={(e) => setJobTitle(e.target.value)}
                        placeholder="Engineering Lead"
                        className="w-full pl-9 pr-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500 transition-shadow"
                      />
                    </div>
                  </div>
                </>
              )}

              {(mode === 'login' || mode === 'signup' || mode === 'forgot') && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Email or Gmail Address
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@gmail.com"
                      className="w-full pl-9 pr-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500 transition-shadow"
                    />
                  </div>
                </div>
              )}

              {(mode === 'login' || mode === 'signup') && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Password
                    </label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => {
                          setMode('forgot');
                          setError(null);
                          setInfoNotice(null);
                        }}
                        className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="At least 6 characters"
                      className="w-full pl-9 pr-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500 transition-shadow"
                    />
                  </div>
                </div>
              )}

              {mode === 'reset' && (
                <>
                  {!isSupabaseClientConfigured && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Recovery Token
                      </label>
                      <div className="relative">
                        <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          required
                          value={resetToken}
                          onChange={(e) => setResetToken(e.target.value)}
                          className="w-full pl-9 pr-3 py-2.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                        />
                      </div>
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      New Password
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="At least 6 characters"
                        className="w-full pl-9 pr-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>
                </>
              )}

              <button
                type="submit"
                disabled={loading || googleLoading || oauthLoading}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold transition-all active:scale-[0.99]"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Processing...</span>
                  </>
                ) : (
                  <>
                    <span>
                      {mode === 'login'
                        ? 'Sign In'
                        : mode === 'signup'
                          ? 'Create Account'
                          : mode === 'forgot'
                            ? 'Send Reset Link'
                            : 'Update Password'}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>

              {(mode === 'forgot' || mode === 'reset') && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                  }}
                  className="w-full py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                >
                  Back to Sign In
                </button>
              )}
            </form>
          </motion.div>
        </section>
      </main>

    </div>
  );
}

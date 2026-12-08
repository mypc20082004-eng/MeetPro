import { useState } from 'react';
import { Check, CheckCircle2, Loader2, MailCheck, Moon, Sun, Upload } from 'lucide-react';
import { api } from '../lib/api';
import { isSupabaseClientConfigured, resendVerificationSupabase } from '../lib/supabase';
import { PRESET_AVATARS, type ThemeMode, type UserProfile } from '../types';

interface ProfileViewProps {
  user: UserProfile;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onUserUpdated: (user: UserProfile) => void;
  onNotify: (title: string, description?: string, variant?: 'success' | 'error' | 'info') => void;
}

export function ProfileView({
  user,
  theme,
  onToggleTheme,
  onUserUpdated,
  onNotify,
}: ProfileViewProps) {
  const [fullName, setFullName] = useState(user.fullName);
  const [jobTitle, setJobTitle] = useState(user.jobTitle);
  const [avatarUrl, setAvatarUrl] = useState(user.avatarUrl);
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1024 * 1024) {
      setError('Please choose an image smaller than 1 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAvatarUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!fullName.trim()) {
      setError('Display name cannot be empty.');
      return;
    }
    setSaving(true);
    try {
      const res = await api.updateProfile({
        fullName: fullName.trim(),
        jobTitle: jobTitle.trim(),
        avatarUrl,
      });
      onUserUpdated(res.user);
      setSavedNotice(true);
      onNotify('Profile updated', 'Your display name and avatar are saved.', 'success');
      setTimeout(() => setSavedNotice(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save profile');
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyEmail = async () => {
    setVerifying(true);
    setError(null);
    try {
      if (isSupabaseClientConfigured) {
        const res = await resendVerificationSupabase(user.email);
        if (res.error) throw new Error(res.error);
        onNotify('Verification email sent', `Check ${user.email} to confirm.`, 'info');
      } else {
        const res = await api.verifyEmail();
        onUserUpdated(res.user);
        onNotify('Email verified', `${user.email} is now marked verified.`, 'success');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification request failed');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="p-6 lg:p-10 max-w-3xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl font-display font-bold text-slate-900 dark:text-white">
          Profile &amp; Settings
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Customize how your name, avatar, and appearance settings work across meetings.
        </p>
      </div>

      <form
        onSubmit={handleSave}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6"
      >
        <div className="flex flex-col sm:flex-row sm:items-center gap-6 pb-6 border-b border-slate-200 dark:border-slate-800">
          <img
            src={avatarUrl}
            alt={fullName}
            referrerPolicy="no-referrer"
            className="w-20 h-20 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0 bg-slate-100 dark:bg-slate-800"
          />
          <div className="space-y-3">
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Choose a studio preset or upload a custom photo
            </p>
            <div className="flex flex-wrap items-center gap-3">
              {PRESET_AVATARS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setAvatarUrl(preset)}
                  className={`relative w-11 h-11 rounded-full overflow-hidden border-2 transition-all active:scale-95 ${
                    avatarUrl === preset
                      ? 'border-blue-600 scale-105'
                      : 'border-slate-200 dark:border-slate-700 hover:border-slate-400'
                  }`}
                >
                  <img
                    src={preset}
                    alt="Avatar preset"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </button>
              ))}

              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-colors">
                <Upload className="w-3.5 h-3.5" />
                <span>Upload Photo</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>
            </div>
          </div>
        </div>

        {error && (
          <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 p-3 rounded-lg">
            {error}
          </p>
        )}

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Display Name
            </label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Job Title / Role
            </label>
            <input
              type="text"
              value={jobTitle}
              onChange={(e) => setJobTitle(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-4 text-xs text-slate-500 dark:text-slate-400">
          <div>
            <span className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Email Address
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono">{user.email}</span>
              {user.emailVerified ? (
                <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                </span>
              ) : (
                <button
                  type="button"
                  disabled={verifying}
                  onClick={() => void handleVerifyEmail()}
                  className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 font-semibold hover:underline"
                >
                  <MailCheck className="w-3.5 h-3.5" />
                  <span>{isSupabaseClientConfigured ? 'Resend Verification' : 'Verify Email'}</span>
                </button>
              )}
            </div>
          </div>
          <div>
            <span className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Workspace Role
            </span>
            <span className="capitalize">{user.role}</span>
          </div>
        </div>

        <div className="flex items-center justify-end gap-3 pt-2">
          {savedNotice && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
              <Check className="w-3.5 h-3.5" />
              Profile saved
            </span>
          )}
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold transition-all active:scale-[0.98]"
          >
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{saving ? 'Saving...' : 'Save Changes'}</span>
          </button>
        </div>
      </form>

      {/* Appearance Settings */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Interface Appearance
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Switch between crisp light mode and low-glare dark mode across MeetPro.
          </p>
        </div>
        <button
          type="button"
          onClick={onToggleTheme}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors active:scale-[0.98]"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          <span>{theme === 'dark' ? 'Switch to Light' : 'Switch to Dark'}</span>
        </button>
      </div>
    </div>
  );
}

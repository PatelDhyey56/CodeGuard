import { FormEvent, useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, Sparkles, UserCheck, UserPlus } from 'lucide-react';
import { api, setAuthToken } from '../api/client';
import { AuthUser } from '../types';
import { CodeGuardLogo } from './AppIcons';
import { StatusBanner } from './StatusBanner';

interface AuthViewProps {
  onAuthenticated: (user: AuthUser) => void;
}

export function AuthView({ onAuthenticated }: AuthViewProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      if (mode === 'login') {
        const normalizedIdentifier = identifier.trim().replace(/^@+/, '');
        if (!normalizedIdentifier) {
          throw new Error('Enter your username or 10-character User ID.');
        }
        const res = await api.login({ identifier: normalizedIdentifier, password });
        if (!setAuthToken(res.token)) {
          throw new Error('Sign-in succeeded, but your browser blocked session storage. Enable cookies/site storage and try again.');
        }
        onAuthenticated(res.user);
      } else {
        const normalizedUsername = username.trim().replace(/^@+/, '').toLowerCase();
        const res = await api.registerProfile({
          username: normalizedUsername,
          displayName: displayName || username,
          password,
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-200 flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 rounded-2xl border border-slate-800 bg-slate-900/95 shadow-2xl overflow-hidden cg-card">
        {/* Left Feature Panel */}
        <div className="lg:col-span-5 bg-gradient-to-br from-slate-900 via-slate-900 to-indigo-950/60 p-6 sm:p-8 border-b lg:border-b-0 lg:border-r border-slate-800 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <CodeGuardLogo size="md" variant="full" subtitle="Production Risk & Code Guard" />

            <p className="text-sm text-slate-300 leading-relaxed">
              Sign in to manage your connected GitHub, GitLab, and private local code checks.
            </p>

            <div className="space-y-3 pt-2">
              <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-indigo-300">
                  <Sparkles className="w-3.5 h-3.5" />
                  Unique 10-Character User ID
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Creating your profile automatically generates a unique 10-character User ID
                  so teammates can share remote repositories directly with your account.
                </p>
              </div>

              <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                  <Lock className="w-3.5 h-3.5" />
                  Local Files Stay 100% Private
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Uploaded folders and local file workspaces belong strictly to you and can never be
                  shared with any other user.
                </p>
              </div>
            </div>
          </div>

          <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
            <KeyRound className="w-3.5 h-3.5 text-slate-400" />
            Protected by scrypt password hashing & revocable session tokens
          </div>
        </div>

        {/* Right Auth Form */}
        <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-center">
          <div className="inline-flex p-1 rounded-xl bg-slate-950 border border-slate-800 mb-6 self-start">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setErrorMsg(null);
              }}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
                mode === 'login'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <UserCheck className="w-3.5 h-3.5" />
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setErrorMsg(null);
              }}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
                mode === 'register'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              Create Profile
            </button>
          </div>

          <h2 className="text-xl font-bold text-slate-100 mb-1">
            {mode === 'login' ? 'Welcome back' : 'Create your user profile'}
          </h2>
          <p className="text-xs text-slate-400 mb-5">
            {mode === 'login'
              ? 'Sign in with your username or your 10-character User ID.'
              : 'Your unique 10-character User ID will be generated automatically upon signup.'}
          </p>

          <StatusBanner
            type="err"
            message={errorMsg}
            onDismiss={() => setErrorMsg(null)}
            className="mb-4"
          />

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'login' ? (
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Username or 10-Character User ID
                </label>
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="e.g. rohan_dev or A7K9M2Q4R8"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
                />
              </div>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Full Name / Display Name
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={60}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. Priya Sharma"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Username
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={32}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="e.g. priya_sharma (letters, numbers, ., _, -)"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={mode === 'register' ? 6 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={
                    mode === 'register' ? 'Minimum 6 characters' : 'Enter your password'
                  }
                  className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-100"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold transition-colors disabled:opacity-50"
            >
              {submitting
                ? mode === 'login'
                  ? 'Signing in...'
                  : 'Creating profile...'
                : mode === 'login'
                  ? 'Sign In to Workspace'
                  : 'Create Profile & Generate 10-Char ID'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

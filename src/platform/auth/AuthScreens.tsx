import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Eye,
  EyeOff,
  KeyRound,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useAuthBoundary } from './authContext';
import { useSupabaseMetadata } from '@/platform/supabase';
import { Button, Skeleton, StatusBadge, SurfaceCard } from '@/shared/ui';

export function AuthLoadingScreen() {
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <SurfaceCard
        variant="glass"
        role="status"
        aria-live="polite"
        className="w-full max-w-md space-y-5 p-8 text-center"
      >
        <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-primary/10 text-brand-primary">
          <ShieldCheck className="h-6 w-6" strokeWidth={1.75} aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <h1 className="text-base font-semibold text-text-primary">Verifying Staff Identity</h1>
          <p className="text-xs text-text-secondary">Validating session and allowlist status...</p>
        </div>
        <div className="space-y-2.5 rounded-2xl border border-[#EFECE6] bg-[#FAF8F5] p-3.5 text-left">
          <Skeleton rounded="full" className="h-3 w-2/3" />
          <Skeleton rounded="full" className="h-2.5 w-full" />
          <Skeleton rounded="full" className="h-2.5 w-4/5" />
        </div>
      </SurfaceCard>
    </main>
  );
}

export function SignInScreen() {
  const { signInWithGoogle, signInWithPassword, signInAsTestMo } = useAuthBoundary();
  const metadata = useSupabaseMetadata();

  const [showTempLogin, setShowTempLogin] = useState(false);
  const [tempEmail, setTempEmail] = useState('');
  const [tempPassword, setTempPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [tempBusy, setTempBusy] = useState(false);
  const [tempError, setTempError] = useState<string | null>(null);

  const handleSignIn = async () => {
    await signInWithGoogle();
  };

  const handleTestMoSignIn = async () => {
    if (signInAsTestMo) {
      await signInAsTestMo();
    }
  };

  const handleTempLogin = async (e: FormEvent) => {
    e.preventDefault();
    if (!signInWithPassword || tempBusy) return;
    setTempError(null);
    setTempBusy(true);
    try {
      const res = await signInWithPassword(tempEmail, tempPassword);
      if (!res.ok) {
        setTempError(res.error ?? 'Invalid temporary email or password.');
      }
    } finally {
      setTempBusy(false);
    }
  };

  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <SurfaceCard variant="glass" className="w-full max-w-md space-y-6 p-8">
        <div className="space-y-3 text-center">
          <img
            src={`${import.meta.env.BASE_URL}ed-crest.png`}
            alt="Emergency Department HSAAS UPM"
            className="mx-auto h-16 w-16 rounded-full object-cover shadow-sm"
          />
          <div className="space-y-1">
            <h1 className="text-xl font-bold tracking-tight text-text-primary">ED Roster</h1>
            <p className="text-xs text-text-secondary">Emergency Department · HSAAS UPM</p>
          </div>
          {!metadata.isProduction ? (
            <div className="flex justify-center pt-1">
              <StatusBadge
                label={`Environment: ${metadata.appEnv.toUpperCase()} (${metadata.projectRef})`}
                tone="warning"
                icon={ShieldAlert}
              />
            </div>
          ) : null}
        </div>

        <div className="space-y-4 rounded-xl border border-border-subtle bg-surface-muted/50 p-4 text-xs leading-relaxed text-text-secondary">
          <p className="font-semibold text-text-primary">Approved Identity Access Only</p>
          <p>
            Access is strictly gated by the Emergency Department allowlist and Postgres Row Level
            Security. Sign in with your UPM Google account, or use an administrator-issued temporary
            login while waiting for your UPM email.
          </p>
        </div>

        <div className="space-y-3">
          <Button
            type="button"
            variant="primary"
            onClick={handleSignIn}
            className="w-full justify-center gap-2.5 py-3 text-sm font-semibold shadow-sm"
          >
            <LogIn className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
            <span>Sign in with Google</span>
          </Button>

          <div className="rounded-xl border border-border-subtle bg-surface-muted/30 p-3">
            <button
              type="button"
              onClick={() => {
                setShowTempLogin((prev) => !prev);
                setTempError(null);
              }}
              aria-expanded={showTempLogin}
              className="flex w-full items-center justify-between gap-2 text-left text-xs font-semibold text-text-primary hover:text-brand-primary transition-colors"
            >
              <span className="inline-flex items-center gap-2">
                <KeyRound className="h-3.5 w-3.5 shrink-0 text-brand-primary" aria-hidden="true" />
                <span>Waiting for UPM email? Sign in with Temporary Login</span>
              </span>
              <span className="text-[10px] font-bold text-text-muted">
                {showTempLogin ? 'Hide' : 'Open'}
              </span>
            </button>

            {showTempLogin ? (
              <form
                onSubmit={handleTempLogin}
                className="mt-3 space-y-2.5 border-t border-border-subtle pt-3"
              >
                <div>
                  <label
                    htmlFor="temp-login-email"
                    className="mb-1 block text-[11px] font-semibold text-text-secondary"
                  >
                    Temporary Email
                  </label>
                  <input
                    id="temp-login-email"
                    type="email"
                    required
                    value={tempEmail}
                    onChange={(e) => setTempEmail(e.target.value)}
                    placeholder="name@gmail.com or mo-code@temp.edroster.local"
                    autoComplete="username"
                    className="w-full rounded-lg border border-border-subtle bg-white px-3 py-2 text-xs text-text-primary focus:border-brand-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="temp-login-password"
                    className="mb-1 block text-[11px] font-semibold text-text-secondary"
                  >
                    Temporary Password
                  </label>
                  <div className="relative">
                    <input
                      id="temp-login-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={tempPassword}
                      onChange={(e) => setTempPassword(e.target.value)}
                      placeholder="ED-XXXX-XXXX"
                      autoComplete="current-password"
                      className="w-full rounded-lg border border-border-subtle bg-white px-3 py-2 pr-9 font-mono text-xs text-text-primary focus:border-brand-primary focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute inset-y-0 right-2 flex items-center text-text-muted hover:text-text-primary"
                    >
                      {showPassword ? (
                        <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>
                <Button
                  type="submit"
                  variant="secondary"
                  disabled={tempBusy || !tempEmail.trim() || !tempPassword.trim()}
                  className="w-full justify-center py-2 text-xs font-semibold"
                >
                  <span>{tempBusy ? 'Signing In...' : 'Sign In with Temporary Login'}</span>
                </Button>
                <p className="text-[10.5px] leading-relaxed text-text-muted">
                  Use the temporary email and password issued by your Roster Administrator. You will
                  stay signed in on this browser until your UPM email is ready.
                </p>

                {tempError ? (
                  <p
                    role="alert"
                    className="rounded-lg border border-danger/30 bg-danger-soft/30 px-2.5 py-2 text-[11px] font-medium text-danger"
                  >
                    {tempError}
                  </p>
                ) : null}
              </form>
            ) : null}
          </div>
          {!metadata.isProduction && signInAsTestMo ? (
            <div className="space-y-2 border-t border-border-subtle pt-3">
              <Button
                type="button"
                variant="secondary"
                onClick={handleTestMoSignIn}
                className="w-full justify-center gap-2 py-2.5 text-xs font-extrabold text-[#0F766E] border-[#99F6E4] bg-[#F0FDFA] hover:bg-[#CCFBF1]"
              >
                <span>🩺 Try as Test Normal MO (Dr. Siti · MO-02)</span>
              </Button>
              <p className="text-center text-[10.5px] text-text-muted">
                Staging Test Account: <span className="font-mono">siti@hsaas.upm.edu.my</span>
              </p>
            </div>
          ) : null}
          <p className="text-center text-[11px] text-text-muted">
            Uses Google OAuth via Supabase Auth PKCE flow.
          </p>
        </div>
      </SurfaceCard>
    </main>
  );
}

export function UnapprovedScreen() {
  const { unapprovedEmail, unapprovedReason, signOut } = useAuthBoundary();

  const reasonMessage = (() => {
    switch (unapprovedReason) {
      case 'suspended':
        return 'This account is currently suspended from active workforce rosters.';
      case 'revoked':
        return 'Access permissions for this account have been revoked by the roster administrator.';
      case 'unconfirmed_email':
        return 'Your email address is unconfirmed.';
      default:
        return 'This account is not on the Emergency Department approved allowlist.';
    }
  })();

  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <SurfaceCard
        variant="solid"
        role="alert"
        className="w-full max-w-lg space-y-6 border border-danger/30 p-8"
      >
        <div className="flex items-start gap-3 text-danger">
          <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <div className="space-y-1">
            <h1 className="text-lg font-bold text-text-primary">Access Not Approved</h1>
            <p className="text-xs text-text-secondary">Emergency Department Security Boundary</p>
          </div>
        </div>

        <div className="space-y-3 rounded-xl border border-danger/20 bg-danger-soft/30 p-4 text-xs leading-relaxed text-text-secondary">
          <p>
            Signed in as:{' '}
            <strong className="font-mono font-semibold text-text-primary">
              {unapprovedEmail ?? 'Unknown user'}
            </strong>
          </p>
          <p className="font-medium text-danger">{reasonMessage}</p>
          <p>
            Under Postgres Row Level Security, non-allowlisted accounts are granted zero application
            read or write access. If you are an active MO or ED staff member, contact your Roster
            Administrator to be added to the allowlist.
          </p>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="secondary"
            onClick={signOut}
            className="w-full justify-center gap-2 sm:w-auto"
          >
            <LogOut className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>Sign Out / Switch Account</span>
          </Button>
        </div>
      </SurfaceCard>
    </main>
  );
}

export function AuthErrorScreen() {
  const { errorMessage, retryBootstrap, signOut } = useAuthBoundary();

  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <SurfaceCard
        variant="solid"
        role="alert"
        className="w-full max-w-lg space-y-6 border border-warning/30 p-8"
      >
        <div className="flex items-start gap-3 text-warning">
          <AlertCircle className="mt-0.5 h-6 w-6 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <div className="space-y-1">
            <h1 className="text-lg font-bold text-text-primary">Session Verification Issue</h1>
            <p className="text-xs text-text-secondary">Authentication &amp; Bootstrap Check</p>
          </div>
        </div>

        <p className="text-xs leading-relaxed text-text-secondary">
          {errorMessage ??
            'Could not complete allowlist session bootstrap. Please check your connection and retry.'}
        </p>

        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="secondary"
            onClick={signOut}
            className="w-full justify-center sm:w-auto"
          >
            <LogOut className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>Sign Out</span>
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={retryBootstrap}
            className="w-full justify-center sm:w-auto"
          >
            <RefreshCw className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>Retry Connection</span>
          </Button>
        </div>
      </SurfaceCard>
    </main>
  );
}

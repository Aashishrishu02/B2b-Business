import { useState, type FormEvent } from 'react';
import { ArrowLeft, KeyRound, ShieldCheck } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { authApi } from '../../api/auth.api';
import { platformTokenStorage, tenantTokenStorage } from '../../api/client';
import { extractApiError } from '../../api/errors';
import { AuthLayout } from '../../components/layout/AuthLayout';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { useAuth } from '../../contexts/auth-context';
import { usePlatformAuth } from '../../contexts/platform-auth-context';

export function TeamLoginPage() {
  const { refreshWorkspace } = useAuth();
  const { refreshSession: refreshPlatformSession } = usePlatformAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const fromPath = (location.state as { from?: { pathname?: string } } | null)
    ?.from?.pathname;

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const result = await authApi.teamLogin({
        email: email.trim(),
        password,
      });

      if (result.accountType === 'PLATFORM_ADMIN') {
        tenantTokenStorage.clearTokens();
        platformTokenStorage.setTokens(result.tokens);
        await refreshPlatformSession();
        if (result.admin?.mustChangePassword) {
          navigate('/force-change-password', { replace: true });
          return;
        }
      } else {
        platformTokenStorage.clearTokens();
        tenantTokenStorage.setTokens(result.tokens);
        await refreshWorkspace();
        if (result.user?.mustChangePassword) {
          navigate('/force-change-password', { replace: true });
          return;
        }
      }

      navigate(fromPath && fromPath.startsWith('/') ? fromPath : '/dashboard', {
        replace: true,
      });
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Team Sign In"
      subtitle="Sign in with the internal employee credentials provisioned by your Super Admin."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}

        <Input
          id="team-email"
          type="email"
          label="Work email"
          placeholder="employee@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          required
        />

        <Input
          id="team-password"
          type="password"
          label="Password"
          placeholder="Enter your password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          required
        />

        <Button
          type="submit"
          className="w-full"
          isLoading={submitting}
          disabled={!email.trim() || !password}
        >
          <KeyRound className="h-4 w-4" />
          Sign in to workspace
        </Button>

        <div className="flex items-center justify-between border-t border-border-subtle pt-4 text-xs text-muted">
          <Link
            to="/"
            className="inline-flex items-center gap-1 font-medium text-ink-secondary hover:text-ink"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Home</span>
          </Link>
          <span className="inline-flex items-center gap-1 text-[11px] text-muted">
            <ShieldCheck className="h-3.5 w-3.5 text-primary-ink" />
            <span>Access governed by Super Admin</span>
          </span>
        </div>
      </form>
    </AuthLayout>
  );
}

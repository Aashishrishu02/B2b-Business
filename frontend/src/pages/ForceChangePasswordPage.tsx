import { useState, type FormEvent } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { extractApiError } from '../api/errors';
import { platformApiService } from '../api/platform.api';
import { usersApi } from '../api/users.api';
import { AuthLayout } from '../components/layout/AuthLayout';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { useAuth } from '../contexts/auth-context';
import { usePlatformAuth } from '../contexts/platform-auth-context';

export function ForceChangePasswordPage({
  mode,
}: {
  mode: 'tenant' | 'platform';
}) {
  const navigate = useNavigate();
  const { user, login: tenantLogin, logout: tenantLogout } = useAuth();
  const {
    admin,
    login: platformLogin,
    logout: platformLogout,
  } = usePlatformAuth();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accountEmail = mode === 'platform' ? admin?.email : user?.email;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (newPassword.length < 10) {
      setError('New password must be at least 10 characters long.');
      return;
    }
    if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/.test(newPassword)) {
      setError('New password must contain uppercase, lowercase letters, and a number.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    if (!accountEmail) {
      setError('Active session email could not be determined.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'platform') {
        await platformApiService.changePassword({
          currentPassword,
          newPassword,
        });
        await platformLogin({ email: accountEmail, password: newPassword });
        navigate('/platform-admin/dashboard', { replace: true });
      } else {
        await usersApi.changePassword({
          currentPassword,
          newPassword,
        });
        await tenantLogin({ email: accountEmail, password: newPassword });
        navigate('/dashboard', { replace: true });
      }
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    if (mode === 'platform') {
      await platformLogout();
      navigate('/platform-admin/login', { replace: true });
    } else {
      await tenantLogout();
      navigate('/login', { replace: true });
    }
  };

  return (
    <AuthLayout
      isPlatform={mode === 'platform'}
      title="Set Permanent Password"
      subtitle="Your account was provisioned with a temporary password. You must choose a new permanent password before accessing the workspace."
    >
      <div className="mb-4 flex items-center gap-2.5 rounded-lg border border-[#D1FAE5] bg-[#ECFDF5] px-3 py-2.5 text-xs text-[#065F46]">
        <ShieldCheck className="h-4 w-4 shrink-0 text-[#5E6AD2]" />
        <span className="truncate">
          Signed in as <strong>{accountEmail}</strong>
        </span>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}

        <Input
          id="force-current-password"
          type="password"
          label="Temporary password"
          placeholder="Enter your temporary password"
          autoComplete="current-password"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
          required
        />

        <Input
          id="force-new-password"
          type="password"
          label="New permanent password"
          placeholder="Minimum 10 characters, uppercase, lowercase & numbers"
          autoComplete="new-password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          required
        />

        <Input
          id="force-confirm-password"
          type="password"
          label="Confirm new password"
          placeholder="Re-enter new password"
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          required
        />

        <Button
          type="submit"
          className="w-full"
          size="lg"
          isLoading={submitting}
        >
          <KeyRound className="h-4 w-4" />
          Update Password & Continue
        </Button>

        <div className="text-center">
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="text-xs font-medium text-[#6B7280] hover:text-[#17181C]"
          >
            Sign out instead
          </button>
        </div>
      </form>
    </AuthLayout>
  );
}

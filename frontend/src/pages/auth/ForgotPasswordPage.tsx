import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { authApi } from '../../api/auth.api';
import { extractApiError } from '../../api/errors';
import { AuthLayout } from '../../components/layout/AuthLayout';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';

export function ForgotPasswordPage() {
  const [searchParams] = useSearchParams();
  const initialToken = searchParams.get('token') ?? '';

  const [mode, setMode] = useState<'request' | 'confirm'>(
    initialToken ? 'confirm' : 'request',
  );
  const [email, setEmail] = useState('');
  const [token, setToken] = useState(initialToken);
  const [newPassword, setNewPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unavailableMsg, setUnavailableMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleRequestSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setUnavailableMsg(null);
    setSuccessMsg(null);
    setSubmitting(true);

    try {
      const res = await authApi.requestPasswordReset(email.trim());
      setSuccessMsg(res.message);
    } catch (err) {
      const apiErr = extractApiError(err);
      if (apiErr.isServiceUnavailable) {
        setUnavailableMsg(apiErr.message);
      } else {
        setError(apiErr.message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setUnavailableMsg(null);
    setSuccessMsg(null);

    if (newPassword.length < 10 || newPassword.length > 128) {
      setError('New password must be between 10 and 128 characters.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await authApi.confirmPasswordReset({
        token: token.trim(),
        newPassword,
      });
      setSuccessMsg(res.message);
      setToken('');
      setNewPassword('');
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Password recovery"
      subtitle="Request a password reset link or confirm a reset with an existing token."
    >
      <div className="mb-5 grid grid-cols-2 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-1 text-xs font-medium">
        <button
          type="button"
          onClick={() => {
            setMode('request');
            setError(null);
            setSuccessMsg(null);
            setUnavailableMsg(null);
          }}
          className={
            mode === 'request'
              ? 'rounded-md bg-white py-1.5 text-[#17181C] shadow-2xs'
              : 'py-1.5 text-[#6B7280]'
          }
        >
          Request reset
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('confirm');
            setError(null);
            setSuccessMsg(null);
            setUnavailableMsg(null);
          }}
          className={
            mode === 'confirm'
              ? 'rounded-md bg-white py-1.5 text-[#17181C] shadow-2xs'
              : 'py-1.5 text-[#6B7280]'
          }
        >
          Confirm token
        </button>
      </div>

      {error && (
        <Alert tone="error" className="mb-4">
          {error}
        </Alert>
      )}
      {unavailableMsg && (
        <Alert
          tone="warning"
          title="Email delivery provider unavailable (503)"
          className="mb-4"
        >
          {unavailableMsg}
        </Alert>
      )}
      {successMsg && (
        <Alert tone="success" className="mb-4">
          {successMsg}
        </Alert>
      )}

      {mode === 'request' ? (
        <form onSubmit={handleRequestSubmit} className="space-y-4">
          <Input
            id="reset-email"
            type="email"
            label="Account email"
            placeholder="you@company.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <Button type="submit" className="w-full" isLoading={submitting}>
            Send reset link
          </Button>
        </form>
      ) : (
        <form onSubmit={handleConfirmSubmit} className="space-y-4">
          <Input
            id="reset-token"
            type="text"
            label="Reset token"
            placeholder="Paste reset token"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            required
          />
          <Input
            id="reset-new-password"
            type="password"
            label="New password"
            placeholder="Minimum 10 characters"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            required
            minLength={10}
            maxLength={128}
          />
          <Button type="submit" className="w-full" isLoading={submitting}>
            Update password
          </Button>
        </form>
      )}

      <p className="mt-5 text-center text-xs text-[#6B7280]">
        Remembered your password?{' '}
        <Link
          to="/login"
          className="font-medium text-[#5E6AD2] hover:text-[#505BC0] hover:underline"
        >
          Back to sign in
        </Link>
      </p>
    </AuthLayout>
  );
}

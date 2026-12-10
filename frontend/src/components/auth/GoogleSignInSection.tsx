import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { authApi } from '../../api/auth.api';
import { extractApiError } from '../../api/errors';
import { useAuth } from '../../contexts/auth-context';
import { ContinueWithGoogleButton } from '../google/ContinueWithGoogleButton';

export function GoogleSignInSection({
  returnPath,
  redirectAfterAuth = '/dashboard',
  onError,
}: {
  returnPath: '/login' | '/register';
  redirectAfterAuth?: string;
  onError: (message: string | null) => void;
}) {
  const { loginWithGoogleCode } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [configured, setConfigured] = useState<boolean>(true);
  const [loading, setLoading] = useState(false);
  const consumedCodeRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    authApi
      .getGoogleAuthStatus()
      .then((res) => {
        if (active) setConfigured(res.configured);
      })
      .catch(() => {
        // Keep button available so user receives clear server error if clicked
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const authError = searchParams.get('google_auth_error');
    if (authError) {
      onError(authError);
      const next = new URLSearchParams(searchParams);
      next.delete('google_auth_error');
      setSearchParams(next, { replace: true });
      return;
    }

    const code = searchParams.get('google_auth_code');
    if (!code || consumedCodeRef.current === code) {
      return;
    }

    consumedCodeRef.current = code;
    let cancelled = false;

    const exchange = async () => {
      setLoading(true);
      onError(null);
      try {
        await loginWithGoogleCode(code);
        if (!cancelled) {
          navigate(redirectAfterAuth, { replace: true });
        }
      } catch (err) {
        if (!cancelled) {
          onError(extractApiError(err).message);
          const next = new URLSearchParams(searchParams);
          next.delete('google_auth_code');
          setSearchParams(next, { replace: true });
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void exchange();
    return () => {
      cancelled = true;
    };
  }, [
    searchParams,
    setSearchParams,
    loginWithGoogleCode,
    navigate,
    redirectAfterAuth,
    onError,
  ]);

  const handleGoogleClick = async () => {
    onError(null);
    setLoading(true);
    try {
      const { authorizationUrl } = await authApi.getGoogleAuthUrl(returnPath);
      window.location.href = authorizationUrl;
    } catch (err) {
      onError(extractApiError(err).message);
      setLoading(false);
    }
  };

  if (!configured) {
    return null;
  }

  return (
    <div className="space-y-4">
      <div className="relative flex items-center py-1">
        <div className="flex-grow border-t border-[#E5E7EB]" />
        <span className="mx-3 shrink text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
          or
        </span>
        <div className="flex-grow border-t border-[#E5E7EB]" />
      </div>

      <ContinueWithGoogleButton
        variant="secondary"
        className="w-full justify-center"
        isLoading={loading}
        onClick={() => void handleGoogleClick()}
      />
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { authApi } from '../../api/auth.api';
import { extractApiError } from '../../api/errors';
import { useAuth } from '../../contexts/auth-context';
import { Button } from '../ui/Button';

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
        <div className="flex-grow border-t border-[#E6E4DE]" />
        <span className="mx-3 shrink text-[11px] font-medium uppercase tracking-wider text-[#646973]">
          or
        </span>
        <div className="flex-grow border-t border-[#E6E4DE]" />
      </div>

      <Button
        type="button"
        variant="outline"
        className="w-full justify-center gap-2.5 bg-white font-medium text-[#17191E]"
        isLoading={loading}
        onClick={() => void handleGoogleClick()}
      >
        <svg
          aria-hidden="true"
          className="h-4 w-4 shrink-0"
          viewBox="0 0 24 24"
        >
          <path
            fill="#4285F4"
            d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
          />
          <path
            fill="#34A853"
            d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.09.73-2.48 1.16-4.22 1.16-3.24 0-5.99-2.19-6.97-5.13H1.03v3.14C3.04 21.14 7.21 24 12 24Z"
          />
          <path
            fill="#FBBC05"
            d="M5.03 14.02A7.18 7.18 0 0 1 4.65 12c0-.7.13-1.38.38-2.02V6.84H1.03A11.98 11.98 0 0 0 0 12c0 1.94.46 3.77 1.03 5.16l4-3.14Z"
          />
          <path
            fill="#EA4335"
            d="M12 4.85c1.8 0 3.41.62 4.68 1.84l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.04 2.86 1.03 6.84l4 3.14c.98-2.94 3.73-5.13 6.97-5.13Z"
          />
        </svg>
        <span>Continue with Google</span>
      </Button>
    </div>
  );
}

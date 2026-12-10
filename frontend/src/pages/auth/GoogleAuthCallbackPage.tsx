import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ShieldAlert } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { extractApiError } from '../../api/errors';
import { AuthLayout } from '../../components/layout/AuthLayout';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { LoadingState } from '../../components/ui/LoadingState';
import { usePlatformAuth } from '../../contexts/platform-auth-context';

export function GoogleAuthCallbackPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { completeGoogleLogin } = usePlatformAuth();
  const handledRef = useRef(false);

  const codeParam = searchParams.get('platform_google_code');
  const errorParam = searchParams.get('google_auth_error');

  const [error, setError] = useState<string | null>(errorParam);

  useEffect(() => {
    if (errorParam || !codeParam || handledRef.current) return;
    handledRef.current = true;

    void completeGoogleLogin(codeParam)
      .then(({ returnPath }) => {
        navigate(returnPath || '/dashboard', { replace: true });
      })
      .catch((err) => {
        setError(extractApiError(err).message);
      });
  }, [codeParam, errorParam, completeGoogleLogin, navigate]);

  if (!error && codeParam) {
    return (
      <LoadingState
        fullScreen
        label="Verifying Super Admin identity and queuing GBP sync..."
      />
    );
  }

  return (
    <AuthLayout
      title="Google Sign-In failed"
      subtitle="Only explicitly authorized Super Admin Google accounts can access the platform."
      isPlatform
    >
      <div className="space-y-4">
        <Alert tone="error" title="Authorization rejected">
          {error ?? 'Missing Google authorization code. Please try again.'}
        </Alert>

        <div className="flex items-center gap-2 rounded-[8px] border border-[#E5E7EB] bg-[#FAFBFC] p-3 text-xs text-[#6B7280]">
          <ShieldAlert className="h-4 w-4 shrink-0 text-[#DC2626]" />
          <span>
            Internal employees should sign in using their assigned email and
            password via Team Sign In.
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Link to="/">
            <Button variant="primary" size="sm">
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Home
            </Button>
          </Link>
          <Link to="/team-login">
            <Button variant="secondary" size="sm">
              Team Sign In
            </Button>
          </Link>
        </div>
      </div>
    </AuthLayout>
  );
}

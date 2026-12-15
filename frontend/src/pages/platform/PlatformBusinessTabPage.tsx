import { useEffect } from 'react';
import { Building2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { usePlatformAuth } from '../../contexts/platform-auth-context';
import { PlatformBusinessDetailPage } from './PlatformBusinessDetailPage';

export function PlatformBusinessTabPage({
  tab,
}: {
  tab:
    | 'locations'
    | 'reviews'
    | 'posts'
    | 'media'
    | 'analytics'
    | 'settings';
}) {
  const { businesses, activeBusinessId, selectBusiness } = usePlatformAuth();

  const resolvedId = activeBusinessId ?? businesses[0]?.id ?? null;

  useEffect(() => {
    if (!activeBusinessId && resolvedId) {
      selectBusiness(resolvedId);
    }
  }, [activeBusinessId, resolvedId, selectBusiness]);

  if (!resolvedId) {
    return (
      <EmptyState
        icon={Building2}
        title="No businesses discovered yet"
        description="Connect a Google account or add a business to manage locations, reviews, posts, media, and analytics."
        action={
          <Link to="/google-accounts">
            <Button size="sm">Manage Google Accounts</Button>
          </Link>
        }
      />
    );
  }

  return <PlatformBusinessDetailPage forcedBusinessId={resolvedId} forcedTab={tab} />;
}

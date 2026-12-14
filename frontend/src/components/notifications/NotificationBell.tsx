import {useEffect,useRef,useState} from 'react';
import {Bell} from 'lucide-react';
import {Link,useNavigate} from 'react-router-dom';
import {useNotificationApi,type NotificationItem} from '../../hooks/useNotifications';

interface BellState {
  scope: string;
  items: NotificationItem[];
  count: number;
  error: string;
  refreshWarning: string;
  loading: boolean;
  denied: boolean;
}

const INITIAL_BELL_STATE: BellState = {
  scope: '',
  items: [],
  count: 0,
  error: '',
  refreshWarning: '',
  loading: true,
  denied: false,
};

const BASE_POLL_MS = 20_000;
const MAX_BACKOFF_MS = 120_000;

export function NotificationBell() {
  const {identity,get,open} = useNotificationApi();
  const navigate = useNavigate();
  const [expanded,setExpanded] = useState(false);
  const [panelTop,setPanelTop] = useState<number>(64);
  const bellButtonRef = useRef<HTMLButtonElement>(null);
  const [state,setState] = useState<BellState>(INITIAL_BELL_STATE);
  const lastScopeRef = useRef<string>(identity);

  useEffect(() => {
    if (!identity) return;

    let live = true;
    let inFlight = false;
    let failureCount = 0;
    let timerId: number | null = null;
    let abortController: AbortController | null = null;

    const scheduleNext = (delayMs: number) => {
      if (!live) return;
      if (timerId !== null) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        void poll();
      }, delayMs);
    };

    const poll = async () => {
      if (!live || !identity || inFlight) return;
      if (document.hidden) {
        scheduleNext(BASE_POLL_MS);
        return;
      }

      inFlight = true;
      abortController?.abort();
      const controller = new AbortController();
      abortController = controller;

      try {
        const d = await get('', {limit: 5}, controller.signal);
        if (!live || controller.signal.aborted) return;
        failureCount = 0;
        lastScopeRef.current = identity;
        setState({
          scope: identity,
          items: d.items,
          count: d.unreadCount,
          error: '',
          refreshWarning: '',
          loading: false,
          denied: false,
        });
        scheduleNext(BASE_POLL_MS);
      } catch (e: unknown) {
        if (!live || controller.signal.aborted) return;
        const status = (e as {response?: {status?: number}} | null)?.response?.status;
        if (status === 403 || status === 401) {
          setState({
            scope: identity,
            items: [],
            count: 0,
            error: 'Notifications unavailable',
            refreshWarning: '',
            loading: false,
            denied: true,
          });
          return;
        }
        failureCount += 1;
        const nextDelay = Math.min(
          MAX_BACKOFF_MS,
          BASE_POLL_MS * Math.pow(2, Math.min(failureCount - 1, 3)),
        );
        setState((prev) => {
          const sameScope = prev.scope === identity;
          const hasAuthorizedCache = sameScope && prev.items.length > 0;
          if (hasAuthorizedCache) {
            return {
              ...prev,
              loading: false,
              denied: false,
              error: '',
              refreshWarning:
                status && status >= 500
                  ? 'Live refresh hit a temporary server error — showing last synced notifications.'
                  : 'Live refresh temporarily unavailable — showing last synced notifications.',
            };
          }
          return {
            scope: identity,
            items: [],
            count: 0,
            error:
              status && status >= 500
                ? 'Notifications could not be loaded (server error). Retrying automatically.'
                : 'Notifications could not be loaded',
            refreshWarning: '',
            loading: false,
            denied: false,
          };
        });
        scheduleNext(nextDelay);
      } finally {
        inFlight = false;
      }
    };

    void poll();

    const handleVisibility = () => {
      if (!document.hidden && live && !inFlight) {
        void poll();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      live = false;
      if (timerId !== null) window.clearTimeout(timerId);
      abortController?.abort();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [identity,get]);

  const sameScope = state.scope === identity;
  const items = sameScope ? state.items : [];
  const count = sameScope ? state.count : 0;
  const error = sameScope ? state.error : '';
  const refreshWarning = sameScope ? state.refreshWarning : '';
  const loading = Boolean(identity) && (!sameScope || state.loading);
  const denied = sameScope ? state.denied : false;

  if (!identity || denied) return null;

  return (
    <div className="relative">
      <button
        ref={bellButtonRef}
        type="button"
        className="relative rounded-lg border border-gray-200 bg-white p-2 text-gray-600 hover:bg-gray-50"
        aria-label={`Notifications, ${count} unread`}
        aria-expanded={expanded}
        onClick={() => {
          if (!expanded && bellButtonRef.current) {
            setPanelTop(Math.round(bellButtonRef.current.getBoundingClientRect().bottom + 8));
          }
          setExpanded((v) => !v);
        }}
      >
        <Bell size={18} />
        {count > 0 && (
          <span className="absolute -right-1 -top-1 rounded-full bg-indigo-600 px-1 text-[10px] text-white">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>
      {expanded && (
        <>
          <button
            className="fixed inset-0 z-40 cursor-default"
            aria-label="Close notifications"
            onClick={() => setExpanded(false)}
          />
          <section
            aria-label="Recent notifications"
            style={{ '--bell-top': `${panelTop}px` } as React.CSSProperties}
            className="fixed inset-x-4 top-[var(--bell-top)] z-50 max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[350px]"
          >
            <div className="border-b p-4 font-semibold">Notifications</div>
            {refreshWarning && (
              <p role="status" className="border-b bg-amber-50 px-4 py-2 text-xs text-amber-800">
                {refreshWarning}
              </p>
            )}
            {loading ? (
              <p className="p-4 text-sm">Loading notifications…</p>
            ) : error ? (
              <p role="alert" className="p-4 text-sm text-red-600">
                {error}
              </p>
            ) : !items.length ? (
              <p className="p-4 text-sm text-gray-500">You&apos;re all caught up.</p>
            ) : (
              items.map((n) => (
                <button
                  key={n.id}
                  className="block w-full border-b p-4 text-left text-sm hover:bg-gray-50"
                  onClick={() =>
                    void open(n.id)
                      .then((url) => {
                        setExpanded(false);
                        navigate(url);
                      })
                      .catch(() =>
                        setState((prev) => ({
                          ...prev,
                          error: 'This resource is no longer available.',
                        })),
                      )
                  }
                >
                  <span className={!n.readAt ? 'font-semibold' : ''}>
                    {!n.readAt && '• '}
                    {n.title}
                  </span>
                  <small className="mt-1 block text-gray-500">
                    {new Date(n.createdAt).toLocaleString()}
                  </small>
                </button>
              ))
            )}
            <Link
              to="/notifications"
              onClick={() => setExpanded(false)}
              className="block p-3 text-center text-sm font-medium text-indigo-600"
            >
              View all notifications
            </Link>
          </section>
        </>
      )}
    </div>
  );
}

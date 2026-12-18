import { useEffect, useRef, useState } from 'react';
import { Bell } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useNotificationApi, type NotificationItem } from '../../hooks/useNotifications';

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
  const { identity, get, open } = useNotificationApi();
  const navigate = useNavigate();
  const [expanded, setExpanded] = useState(false);
  const [panelTop, setPanelTop] = useState<number>(64);
  const bellButtonRef = useRef<HTMLButtonElement>(null);
  const [state, setState] = useState<BellState>(INITIAL_BELL_STATE);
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
        const d = await get('', { limit: 5 }, controller.signal);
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
        const status = (e as { response?: { status?: number } } | null)?.response?.status;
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
  }, [identity, get]);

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
        className="ui-press relative inline-flex h-8 w-8 items-center justify-center rounded-[7px] border border-border bg-surface text-ink-secondary hover:bg-surface-muted hover:text-ink cursor-pointer"
        aria-label={`Notifications, ${count} unread`}
        aria-expanded={expanded}
        onClick={() => {
          if (!expanded && bellButtonRef.current) {
            setPanelTop(Math.round(bellButtonRef.current.getBoundingClientRect().bottom + 8));
          }
          setExpanded((v) => !v);
        }}
      >
        <Bell className="h-4 w-4" />
        {count > 0 && (
          <span className="absolute -right-1 -top-1 rounded-full bg-primary px-1 text-[10px] font-semibold leading-4 text-white tabular-nums">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>
      {expanded && (
        <>
          <button
            type="button"
            className="fixed inset-0 z-40 cursor-default"
            aria-label="Close notifications"
            onClick={() => setExpanded(false)}
          />
          <section
            aria-label="Recent notifications"
            style={{ '--bell-top': `${panelTop}px` } as React.CSSProperties}
            className="ui-pop fixed inset-x-4 top-[var(--bell-top)] z-50 max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-[10px] border border-border bg-surface-elevated text-ink shadow-[var(--shadow-lg)] sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[350px]"
          >
            <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3 text-xs font-semibold text-ink">
              <span>Notifications</span>
              {count > 0 && (
                <span className="rounded-full bg-primary-tint px-2 py-0.5 text-[10px] font-semibold text-primary-ink tabular-nums">
                  {count} unread
                </span>
              )}
            </div>
            {refreshWarning && (
              <p role="status" className="border-b border-warning-border bg-warning-bg px-4 py-2 text-xs text-warning-ink">
                {refreshWarning}
              </p>
            )}
            {loading ? (
              <p className="p-4 text-xs text-muted">Loading notifications…</p>
            ) : error ? (
              <p role="alert" className="p-4 text-xs text-danger-ink">
                {error}
              </p>
            ) : !items.length ? (
              <p className="p-4 text-xs text-muted">You&apos;re all caught up.</p>
            ) : (
              <div className="divide-y divide-border-subtle">
                {items.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    className="block w-full px-4 py-3 text-left text-xs transition-colors hover:bg-surface-subtle cursor-pointer"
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
                    <span className={!n.readAt ? 'font-semibold text-ink' : 'text-ink-secondary'}>
                      {!n.readAt && <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-primary align-middle" />}
                      {n.title}
                    </span>
                    <small className="mt-1 block text-[11px] text-muted">
                      {new Date(n.createdAt).toLocaleString()}
                    </small>
                  </button>
                ))}
              </div>
            )}
            <Link
              to="/notifications"
              onClick={() => setExpanded(false)}
              className="block border-t border-border-subtle px-4 py-2.5 text-center text-xs font-medium text-primary-ink hover:bg-surface-subtle"
            >
              View all notifications
            </Link>
          </section>
        </>
      )}
    </div>
  );
}

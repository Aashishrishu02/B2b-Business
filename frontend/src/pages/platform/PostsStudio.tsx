import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { platformApi, tenantApi } from '../../api/client';
import { extractApiError } from '../../api/errors';
import { useAsyncQuery } from '../../hooks/useAsyncQuery';
import { useStudioLocation, type StudioProps } from '../../hooks/useBusinessLocations';
import { useUnsavedChanges, confirmDiscardChanges } from '../../hooks/useUnsavedChanges';
import { LoadingState } from '../../components/ui/LoadingState';
import { replyPublishingApi } from '../../api/reply-publishing.api';
import { PlatformAuthContext } from '../../contexts/platform-auth-context';
import { useToast } from '../../components/ui/toast-context';
import { uploadStudioMedia } from '../../api/media.api';
import { compressImageToLimit, inspectImageFile, inspectMediaFile } from '../../lib/image-upload';
import { optimizeImageUrl } from '../../lib/image-url';
import {
  buildSwrKey,
  getCachedImageUrl,
  invalidateSwrPrefix,
  isSwrFresh,
  readSwrCache,
  setCachedImageUrl,
  subscribeSwrInvalidation,
  writeSwrCache,
} from '../../lib/query-cache';
import './posts-studio.css';

interface StudioHistoryEntry {
  action?: string;
  at: string;
  status?: string;
  message?: string;
}

interface StudioDraft {
  type: string;
  caption: string;
  language: string;
  tone: string;
  objective: string;
  cta: string;
  ctaUrl: string;
  title: string;
  startsAt: string;
  endsAt: string;
  coupon: string;
  terms: string;
  redemptionUrl: string;
  instructions: string;
  image: string;
  assetId: string | null;
  scheduledAt?: string;
  timezone?: string;
  ai?: unknown;
  [key: string]: string | null | undefined | unknown;
}

interface StudioPost {
  id: string;
  topicType?: string;
  state: string;
  summary?: string;
  searchUrl?: string | null;
  demoPublished?: boolean;
  scheduledAt?: string | null;
  googlePostName?: string | null;
  googleCreatedAt?: string | null;
  createdAt: string;
  studioData?: {
    timezone?: string;
    assetId?: string | null;
    publishStatus?: string;
    lastPublishError?: string | null;
    lastErrorCategory?: string | null;
    remoteVerifiedAt?: string | null;
    publishedAt?: string | null;
    history?: StudioHistoryEntry[];
    [key: string]: unknown;
  };
}

interface StudioPublishingGateStatus {
  emergencyStop?: { active?: boolean; reason?: string | null };
  posts?: { effectiveEnabled?: boolean; envEnabled?: boolean; configEnabled?: boolean };
  media?: { effectiveEnabled?: boolean };
  scheduledPosts?: { effectiveEnabled?: boolean };
}

interface StudioAsset {
  id: string;
  filename?: string;
  title?: string;
  mimeType?: string;
  googleUrl?: string | null;
  description?: string | null;
  category?: string | null;
  metadata?: {
    publicUrl?: string | null;
    googleUrl?: string | null;
    publishStatus?: string | null;
    storageProvider?: string | null;
  } | null;
}

interface StudioAutoConfig {
  enabled: boolean;
  mode: string;
  postsPerWeek: number;
  days: string[];
  time: string;
  timezone: string;
  categories: string[];
  language: string;
  tone: string;
  generateImages: boolean;
  instructions: string;
  nextGenerationAt?: string | null;
  lastGenerationAt?: string | null;
  history?: StudioHistoryEntry[];
  [key: string]: string | number | boolean | string[] | StudioHistoryEntry[] | null | undefined;
}

type StudioBrandConfig = Record<string, string | undefined>;

function extractErrMsg(err: unknown): string {
  const apiErr = extractApiError(err);
  if (apiErr.isForbidden && !apiErr.message) {
    return 'You do not have permission to perform this action on this location.';
  }
  return apiErr.message || 'Request failed';
}

function unwrapRes<T>(r: { data: { data: T } }): T {
  return r.data.data;
}

const TIMEZONES = [
  'Asia/Kolkata',
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Asia/Dubai',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
];

function validateDraftClient(d: StudioDraft): Record<string, string> {
  const errs: Record<string, string> = {};
  const caption = (d.caption || '').trim();
  if (!caption) errs.caption = 'Post description is required.';
  else if ((d.caption || '').length > 1500) errs.caption = 'Post description cannot exceed 1,500 characters.';

  if (d.cta && !['NONE', 'CALL'].includes(d.cta)) {
    const raw = (d.ctaUrl || '').trim();
    if (!raw) {
      errs.ctaUrl = `A valid http(s) URL is required for ${d.cta.replaceAll('_', ' ')}.`;
    } else {
      try {
        const parsed = new URL(raw);
        if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('protocol');
      } catch {
        errs.ctaUrl = 'Enter a valid URL starting with http:// or https://.';
      }
    }
  }

  if (d.type !== 'UPDATE') {
    if (!(d.title || '').trim()) errs.title = `${d.type === 'OFFER' ? 'Offer' : 'Event'} title is required.`;
    if (!d.startsAt) errs.startsAt = 'Start date and time is required.';
    if (!d.endsAt) errs.endsAt = 'End date and time is required.';
    if (d.startsAt && d.endsAt && Date.parse(d.endsAt) <= Date.parse(d.startsAt)) {
      errs.endsAt = 'End date and time must be after the start date and time.';
    }
  }

  if (d.type === 'OFFER' && (d.redemptionUrl || '').trim()) {
    try {
      const parsed = new URL((d.redemptionUrl || '').trim());
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('protocol');
    } catch {
      errs.redemptionUrl = 'Enter a valid redemption URL starting with http:// or https://.';
    }
  }

  return errs;
}

function serializeDraftFingerprint(d: StudioDraft): string {
  return JSON.stringify({
    type: d.type,
    caption: d.caption,
    language: d.language,
    tone: d.tone,
    objective: d.objective,
    cta: d.cta,
    ctaUrl: d.ctaUrl,
    title: d.title,
    startsAt: d.startsAt,
    endsAt: d.endsAt,
    coupon: d.coupon,
    terms: d.terms,
    redemptionUrl: d.redemptionUrl,
    instructions: d.instructions,
    assetId: d.assetId,
    scheduledAt: d.scheduledAt || '',
    timezone: d.timezone || '',
  });
}

const objectives = [
  'Business promotion',
  'Product promotion',
  'Service promotion',
  'Festival greeting',
  'Special offer',
  'Business announcement',
  'Event promotion',
  'Educational content',
  'Customer engagement',
  'Custom prompt',
];

const blank: StudioDraft = {
  type: 'UPDATE',
  caption: '',
  language: 'English',
  tone: 'Professional',
  objective: objectives[0],
  cta: 'NONE',
  ctaUrl: '',
  title: '',
  startsAt: '',
  endsAt: '',
  coupon: '',
  terms: '',
  redemptionUrl: '',
  instructions: '',
  image: '',
  assetId: null,
};

function pickEditableDraft(post: StudioPost): StudioDraft {
  const s = (post.studioData ?? {}) as Record<string, unknown>;
  const rawType = String(s.type || post.topicType || 'UPDATE').toUpperCase();
  const aiRaw =
    s.ai && typeof s.ai === 'object' && !Array.isArray(s.ai)
      ? (s.ai as Record<string, unknown>)
      : undefined;
  return {
    type: rawType === 'STANDARD' ? 'UPDATE' : rawType,
    caption: post.summary || (typeof s.caption === 'string' ? s.caption : ''),
    language: typeof s.language === 'string' ? s.language : 'English',
    tone: typeof s.tone === 'string' ? s.tone : 'Professional',
    objective: typeof s.objective === 'string' ? s.objective : objectives[0],
    cta: typeof s.cta === 'string' ? s.cta : 'NONE',
    ctaUrl: typeof s.ctaUrl === 'string' ? s.ctaUrl : '',
    title: typeof s.title === 'string' ? s.title : '',
    startsAt: typeof s.startsAt === 'string' ? s.startsAt : '',
    endsAt: typeof s.endsAt === 'string' ? s.endsAt : '',
    coupon: typeof s.coupon === 'string' ? s.coupon : typeof s.couponCode === 'string' ? s.couponCode : '',
    terms: typeof s.terms === 'string' ? s.terms : typeof s.termsConditions === 'string' ? s.termsConditions : '',
    redemptionUrl:
      typeof s.redemptionUrl === 'string'
        ? s.redemptionUrl
        : typeof s.redeemOnlineUrl === 'string'
          ? s.redeemOnlineUrl
          : '',
    instructions: typeof s.instructions === 'string' ? s.instructions : '',
    image: typeof s.image === 'string' ? s.image : '',
    assetId: typeof s.assetId === 'string' && s.assetId ? s.assetId : null,
    ...(typeof s.timezone === 'string' && s.timezone ? { timezone: s.timezone } : {}),
    ...(aiRaw
      ? {
          ai: {
            ...(typeof aiRaw.caption === 'string' ? { caption: aiRaw.caption } : {}),
            ...(Array.isArray(aiRaw.alternatives) ? { alternatives: aiRaw.alternatives } : {}),
            ...(Array.isArray(aiRaw.ctaSuggestions) ? { ctaSuggestions: aiRaw.ctaSuggestions } : {}),
          },
        }
      : {}),
  };
}

function toAutoSettingsPayload(auto: StudioAutoConfig) {
  return {
    enabled: Boolean(auto.enabled),
    mode: auto.mode,
    postsPerWeek: Number(auto.postsPerWeek),
    days: Array.isArray(auto.days) ? auto.days : [],
    time: auto.time,
    timezone: auto.timezone,
    categories: Array.isArray(auto.categories) ? auto.categories : [],
    language: auto.language,
    tone: auto.tone,
    generateImages: Boolean(auto.generateImages),
    instructions: auto.instructions ?? '',
  };
}

const BRAND_FIELDS: Array<[string, string]> = [
  ['description', 'Brand description'],
  ['timezone', 'Timezone'],
  ['logo', 'Logo URL'],
  ['primaryColor', 'Primary color'],
  ['secondaryColor', 'Secondary color'],
  ['services', 'Services'],
  ['products', 'Products'],
  ['targetAudience', 'Target audience'],
  ['language', 'Default language'],
  ['tone', 'Brand tone'],
  ['website', 'Website URL'],
  ['contact', 'Contact info'],
  ['instructions', 'Brand instructions'],
];

const AUTO_FIELDS: Array<[string, string, string?]> = [
  ['postsPerWeek', 'Posts per week', 'number'],
  ['time', 'Posting time', 'time'],
  ['timezone', 'Timezone'],
  ['language', 'Language'],
  ['tone', 'Tone'],
  ['instructions', 'Custom instructions'],
];

const STATUS_OPTIONS: Array<[string, string]> = [
  ['ALL', 'All statuses'],
  ['LIVE', 'Google Live'],
  ['DRAFT', 'Draft'],
  ['PENDING_APPROVAL', 'Pending Approval'],
  ['APPROVED', 'Approved'],
  ['SCHEDULED', 'Scheduled'],
  ['PUBLISHING', 'Publishing'],
  ['PUBLISHED', 'Workspace Published'],
  ['FAILED', 'Failed'],
  ['CANCELLED', 'Cancelled'],
];

const PAGE_SIZE = 24;

function isImportedGooglePost(post: StudioPost): boolean {
  return Boolean(post.googlePostName && !String(post.googlePostName).startsWith('local-draft/'));
}

function toLocalDateKey(iso: string | Date): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function PostsStudio(props: StudioProps & { mediaOnly?: boolean }) {
  const location = useStudioLocation(props);
  return <PostsWorkspace key={location.loc} {...location} mediaOnly={props.mediaOnly ?? false} />;
}

function PostsWorkspace({
  businessId, tenant, loc, setLoc, locations, locationsLoading, locationError, mediaOnly,
}: ReturnType<typeof useStudioLocation> & { mediaOnly: boolean }) {
  const navigate = useNavigate();
  const toast = useToast();
  const platformAdmin = useContext(PlatformAuthContext)?.admin;
  const isSuperAdmin = !tenant && platformAdmin?.role === 'SUPER_ADMIN';
  const [permissions, setPermissions] = useState<string[]>([]);
  const can = useCallback((key: string) => Array.isArray(permissions) && permissions.includes(key), [permissions]);
  const api = tenant ? tenantApi : platformApi;

  const [initialStudioBundle] = useState(() => {
    const studioCache = loc
      ? readSwrCache<{
          posts: StudioPost[];
          brand: StudioBrandConfig;
          auto?: StudioAutoConfig;
          assets: StudioAsset[];
          synced: StudioAsset[];
        }>(buildSwrKey('studio-data', [businessId, loc, tenant]))
      : null;
    return studioCache?.data;
  });

  const [synced, setSynced] = useState<StudioAsset[]>([]);
  const [posts, setPosts] = useState<StudioPost[]>(() => initialStudioBundle?.posts ?? []);
  const [assets, setAssets] = useState<StudioAsset[]>([]);
  const [draft, setDraft] = useState<StudioDraft>(blank);
  const [editing, setEditing] = useState('');
  const [editingLive, setEditingLive] = useState(false);
  const [confirmLiveEdit, setConfirmLiveEdit] = useState(false);
  const [editor, setEditor] = useState(false);
  const [confirmPublishId, setConfirmPublishId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [tab, setTab] = useState(mediaOnly ? 'Media' : 'Posts');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [busy, setBusy] = useState('');
  const [aiBusy, setAiBusy] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [busyPostId, setBusyPostId] = useState<string | null>(null);
  const [gateUpdating, setGateUpdating] = useState(false);
  const [moreMenuId, setMoreMenuId] = useState<string | null>(null);
  const [scheduleOpenId, setScheduleOpenId] = useState<string | null>(null);
  const [confirmEditorPublish, setConfirmEditorPublish] = useState(false);
  const [assetThumbUrls, setAssetThumbUrls] = useState<Record<string, string>>({});
  const editorRef = useRef<HTMLDivElement | null>(null);
  const pendingPostIdsRef = useRef(new Set<string>());
  const pendingGlobalRef = useRef(false);
  const [draftBaseline, setDraftBaseline] = useState<string>('');
  const [previewDevice, setPreviewDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [scheduleTimezone, setScheduleTimezone] = useState<string>('Asia/Kolkata');
  const draftDirty = Boolean(
    editor &&
      draftBaseline &&
      serializeDraftFingerprint(draft) !== draftBaseline,
  );
  useUnsavedChanges(
    draftDirty,
    'You have unsaved post changes in the studio editor. Discard and leave?',
  );
  const [loadingStudio, setLoadingStudio] = useState(!initialStudioBundle);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [brand, setBrand] = useState<StudioBrandConfig>(() => initialStudioBundle?.brand ?? {});
  const [auto, setAuto] = useState<StudioAutoConfig>({
    enabled: false,
    mode: 'APPROVAL',
    postsPerWeek: 3,
    days: ['Monday', 'Wednesday', 'Friday'],
    time: '10:00',
    timezone: 'Asia/Kolkata',
    categories: ['Business promotion'],
    language: 'English',
    tone: 'Professional',
    generateImages: false,
    instructions: '',
  });
  const [alternatives, setAlternatives] = useState<string[]>([]);
  const [progress, setProgress] = useState(0);
  const [history, setHistory] = useState<StudioPost | null>(null);
  const [imagePrompt, setImagePrompt] = useState('');
  const [calMonth, setCalMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedDate, setSelectedDate] = useState(() => toLocalDateKey(new Date()));
  const [scheduleInputs, setScheduleInputs] = useState<Record<string, string>>({});

  const [prevEditorOpen, setPrevEditorOpen] = useState(editor);
  if (editor !== prevEditorOpen) {
    setPrevEditorOpen(editor);
    setDraftBaseline(editor ? serializeDraftFingerprint(draft) : '');
    setFieldErrors({});
  }
  const editorOpen = useRef(editor);
  useEffect(() => {
    editorOpen.current = editor;
  }, [editor]);
  const imageScope = buildSwrKey('studio-images', [businessId, loc, tenant]);
  const base = `${tenant ? '' : '/platform'}/studio/${businessId}/${loc}`;

  const gate = useAsyncQuery(
    async () => unwrapRes<StudioPublishingGateStatus>(await api.get(`${base}/publishing/status`)),
    [base, editor],
    { enabled: Boolean(loc), live: true },
  );
  const gateStatus = gate.data;

  const studioDataKey = useMemo(
    () => (loc ? buildSwrKey('studio-data', [businessId, loc, tenant]) : null),
    [businessId, loc, tenant],
  );

  const syncStudioPostsCache = useCallback(
    (nextPosts: StudioPost[], nextAssets?: StudioAsset[]) => {
      if (!studioDataKey) return;
      const existing = readSwrCache<{
        posts: StudioPost[];
        brand: StudioBrandConfig;
        auto?: StudioAutoConfig;
        assets: StudioAsset[];
        synced: StudioAsset[];
      }>(studioDataKey)?.data;
      if (!existing) return;
      writeSwrCache(studioDataKey, {
        ...existing,
        posts: nextPosts,
        assets: nextAssets ?? existing.assets,
      });
    },
    [studioDataKey],
  );

  const loadPosts = useCallback(async () => {
    if (!loc) return;
    const r = await api.get(base);
    const list = unwrapRes<StudioPost[]>(r) || [];
    setPosts(list);
    syncStudioPostsCache(list);
  }, [api, base, loc, syncStudioPostsCache]);

  const selectAsset = useCallback(
    async (a: StudioAsset) => {
      const externalUrl = a.metadata?.publicUrl || a.metadata?.googleUrl;
      if (externalUrl) {
        setDraft((d) => ({
          ...d,
          assetId: a.id,
          image: externalUrl,
        }));
        return;
      }
      const cached = getCachedImageUrl(imageScope, a.id);
      if (cached) {
        setAssetThumbUrls((prev) => ({ ...prev, [a.id]: cached }));
        setDraft((d) => ({
          ...d,
          assetId: a.id,
          image: cached,
        }));
        return;
      }
      setError('');
      try {
        const r = await api.get(`${base}/assets/${a.id}/file`, {
          responseType: 'blob',
        });
        const objUrl = URL.createObjectURL(r.data);
        setCachedImageUrl(imageScope, a.id, objUrl);
        setAssetThumbUrls((prev) => ({ ...prev, [a.id]: objUrl }));
        setDraft((d) => ({
          ...d,
          assetId: a.id,
          image: objUrl,
        }));
      } catch (e: unknown) {
        const msg = extractErrMsg(e);
        setError(msg);
        toast.error(msg);
      }
    },
    [api, base, imageScope, toast],
  );

  useEffect(() => {
    if (!editor || !assets.length) return;
    let active = true;
    const missing = assets
      .slice(0, 12)
      .filter((a) => !(a.metadata?.publicUrl || a.metadata?.googleUrl) && !getCachedImageUrl(imageScope, a.id));
    if (!missing.length) return;
    void Promise.all(
      missing.map(async (a) => {
        try {
          const r = await api.get(`${base}/assets/${a.id}/file`, { responseType: 'blob' });
          const url = URL.createObjectURL(r.data);
          setCachedImageUrl(imageScope, a.id, url);
          if (active) {
            setAssetThumbUrls((prev) => ({ ...prev, [a.id]: url }));
          }
        } catch {
          // Ignore thumbnail fetch failures
        }
      }),
    );
    return () => {
      active = false;
    };
  }, [api, assets, base, editor, imageScope]);

  useEffect(() => {
    if (editor && editorRef.current) {
      editorRef.current.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
  }, [editor]);

  useEffect(() => {
    if (!loc) return;
    const studioDataKey = buildSwrKey('studio-data', [businessId, loc, tenant]);
    type CachedStudioData = {
      posts: StudioPost[];
      brand: StudioBrandConfig;
      auto?: StudioAutoConfig;
      assets: StudioAsset[];
      synced: StudioAsset[];
    };
    const cachedStudio = readSwrCache<CachedStudioData>(studioDataKey);
    let live = true;
    let canViewMedia = false;

    async function loadStudioScope() {
      if (cachedStudio) {
        setLoadingStudio(false);
        setPosts(cachedStudio.data.posts);
        setBrand(cachedStudio.data.brand);
        if (cachedStudio.data.auto) setAuto(cachedStudio.data.auto);

        setError('');
      } else {
        setLoadingStudio(true);
        setPosts([]);
        setPermissions([]);
        setError('');
      }
      try {
        const keysRes = await api.get(`${base}/permissions`);
        if (!live) return;
        const keys = unwrapRes<string[]>(keysRes);
        canViewMedia = keys.includes('media.view');
        setPermissions(keys);

        const chosen = JSON.parse(
          localStorage.getItem('studio-selected-media') || 'null',
        ) as { assetId?: string; businessId?: string; locationId?: string } | null;

        let postList: StudioPost[];
        let brandObj: StudioBrandConfig;
        let autoObj: StudioAutoConfig | undefined;
        let assetList: StudioAsset[];
        let syncedList: StudioAsset[];

        if (cachedStudio && isSwrFresh(cachedStudio)) {
          ({ posts: postList, brand: brandObj, auto: autoObj, assets: assetList, synced: syncedList } =
            cachedStudio.data);
        } else {
          const [p, b, a, m] = await Promise.all([
            api.get(base),
            api.get(`${base}/settings/brand`),
            api.get(`${base}/settings/auto`),
            keys.includes('media.view')
              ? api.get(`${base}/assets/list`)
              : Promise.resolve({ data: { data: { assets: [], synced: [] } } }),
          ]);
          if (!live) return;
          postList = unwrapRes<StudioPost[]>(p) || [];
          brandObj = unwrapRes<{ data?: StudioBrandConfig } | null>(b)?.data || {};
          autoObj = unwrapRes<{ data?: StudioAutoConfig } | null>(a)?.data;
          const mediaPayload = unwrapRes<{ assets?: StudioAsset[]; synced?: StudioAsset[] } | null>(m);
          assetList = mediaPayload?.assets || [];
          syncedList = mediaPayload?.synced || [];
          writeSwrCache(studioDataKey, {
            posts: postList,
            brand: brandObj,
            auto: autoObj,
            assets: assetList,
            synced: syncedList,
          });
        }

        setPosts(postList);
        setBrand(brandObj);
        if (autoObj) setAuto(autoObj);
        setAssets(canViewMedia ? assetList : []);
        setSynced(canViewMedia ? syncedList : []);
        if (canViewMedia && chosen && chosen.businessId === businessId && chosen.locationId === loc) {
          localStorage.removeItem('studio-selected-media');
          const asset = assetList.find((x) => x.id === chosen.assetId);
          if (asset) {
            setDraft({ ...blank, assetId: asset.id });
            setEditing('');
            setEditor(true);
            void selectAsset(asset);
          }
        }
      } catch (e: unknown) {
        if (live && !cachedStudio) setError(extractErrMsg(e));
      } finally {
        if (live) setLoadingStudio(false);
      }
    }

    void loadStudioScope();

    const timer = setInterval(() => {
      if (document.hidden || editorOpen.current) return;
      void loadPosts().catch(() => {});
    }, 30000);

    const unsubscribe = subscribeSwrInvalidation((fragment) => {
      if (!live || (fragment !== 'studio-data' && fragment !== '')) return;
      void Promise.all([
        api.get(base).then((r) => unwrapRes<StudioPost[]>(r) || []),
        canViewMedia
          ? api.get(`${base}/assets/list`).then((r) => unwrapRes<{ assets?: StudioAsset[]; synced?: StudioAsset[] } | null>(r))
          : Promise.resolve(null),
      ])
        .then(([nextPosts, mediaPayload]) => {
          if (!live) return;
          setPosts(nextPosts);
          if (mediaPayload) {
            setAssets(mediaPayload.assets || []);
            setSynced(mediaPayload.synced || []);
          }
        })
        .catch(() => undefined);
    });

    return () => {
      live = false;
      unsubscribe();
      clearInterval(timer);
    };
  }, [api, base, businessId, loc, tenant, loadPosts, selectAsset]);


  async function run(label: string, fn: () => Promise<unknown>, postId?: string) {
    if (postId) {
      if (pendingPostIdsRef.current.has(postId)) return;
      pendingPostIdsRef.current.add(postId);
      setBusyPostId(postId);
    } else {
      if (pendingGlobalRef.current) return;
      pendingGlobalRef.current = true;
      setBusy(label);
    }
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (e: unknown) {
      const msg = extractErrMsg(e);
      setError(msg);
      toast.error(msg);
    } finally {
      if (postId) {
        pendingPostIdsRef.current.delete(postId);
        setBusyPostId((cur) => (cur === postId ? null : cur));
      } else {
        pendingGlobalRef.current = false;
        setBusy('');
      }
    }
  }

  async function enablePostPublishingGate() {
    if (!isSuperAdmin) return;
    setGateUpdating(true);
    setError('');
    try {
      const controls = await replyPublishingApi.setControl('posts', true, 'Enabled manually from Posts Studio');
      await gate.reload();
      if (controls.gates.posts.effectiveEnabled && !controls.emergencyStop.active) {
        toast.success('Live Google post publishing enabled');
      } else {
        toast.info('Post publishing settings saved. Live publishing remains paused.');
      }
    } catch (e: unknown) {
      const msg = extractErrMsg(e);
      setError(msg);
      toast.error(msg);
    } finally {
      setGateUpdating(false);
    }
  }

  const update = (k: string, v: string | null | undefined) => setDraft((d) => ({ ...d, [k]: v }));

  async function save() {
    const errs = validateDraftClient(draft);
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) {
      throw new Error(Object.values(errs)[0]);
    }
    const cleanDraft = {
      ...draft,
      timezone: draft.timezone || auto.timezone || brand.timezone || scheduleTimezone || 'Asia/Kolkata',
      ...(draft.scheduledAt ? { scheduledAt: draft.scheduledAt } : {}),
    };
    const payload = editingLive ? { ...cleanDraft, confirmed: confirmLiveEdit } : cleanDraft;
    const r = editing
      ? await api.patch(`${base}/${editing}`, payload)
      : await api.post(base, cleanDraft);
    const saved = unwrapRes<StudioPost>(r);
    setEditing(saved.id);
    setDraftBaseline(serializeDraftFingerprint(draft));
    const msg = editingLive ? 'Live Google post updated & verified' : 'Draft saved';
    setNotice(msg);
    toast.success(msg);
    setPosts((prev) => {
      const exists = prev.some((x) => x.id === saved.id);
      const next = exists ? prev.map((x) => (x.id === saved.id ? saved : x)) : [saved, ...prev];
      syncStudioPostsCache(next);
      return next;
    });
    invalidateSwrPrefix('analytics');
    return saved.id;
  }

  async function action(id: string, a: string, scheduledOverride?: string, extra?: Record<string, unknown>) {
    const tz = (extra?.timezone as string | undefined) || draft.timezone || scheduleTimezone || auto.timezone || brand.timezone || 'Asia/Kolkata';
    const res = await api.post(`${base}/${id}/action`, {
      action: a,
      scheduledAt: scheduledOverride || scheduleInputs[id] || draft.scheduledAt,
      timezone: tz,
      ...(extra || {}),
    });
    const updatedPost = unwrapRes<StudioPost | null>(res);
    setConfirmPublishId(null);
    setConfirmEditorPublish(false);
    setScheduleOpenId(null);
    setMoreMenuId(null);
    if (a === 'duplicate') {
      if (!updatedPost?.id || updatedPost.id === id || updatedPost.state !== 'DRAFT') {
        throw new Error('The server did not confirm a new draft');
      }

      setPosts((prev) => {
        const next = [
          updatedPost,
          ...prev.filter((x) => x.id !== updatedPost.id),
        ];
        syncStudioPostsCache(next);
        return next;
      });

      setSearch('');
      setStatus('ALL');
      setTab('Posts');
      setDraft(pickEditableDraft(updatedPost));
      setEditing(updatedPost.id);
      setEditingLive(false);
      setConfirmLiveEdit(false);
      setConfirmEditorPublish(false);
      setAlternatives([]);
      setEditor(true);

      if (updatedPost.studioData?.assetId) {
        const asset = assets.find(
          (x) => x.id === updatedPost.studioData?.assetId
        );
        if (asset) void selectAsset(asset);
      }
    } else if (updatedPost && updatedPost.id) {
      setPosts((prev) => {
        const next = prev.map((x) => (x.id === updatedPost.id ? updatedPost : x));
        syncStudioPostsCache(next);
        return next;
      });
    } else {
      await loadPosts();
    }
    invalidateSwrPrefix('analytics');
    const msg =
      a === 'publish'
        ? 'Post published to Google Business Profile & remotely verified'
        : a === 'reconcile'
          ? 'Post reconciled against live Google Business Profile'
          : a === 'duplicate'
            ? 'Post duplicated to draft'
            : a === 'schedule'
              ? 'Post scheduled'
              : 'Post updated';
    setNotice(msg);
    toast.success(msg);
  }

  async function runAiAction(actionName: string, overrideDraft?: StudioDraft) {
    setAiBusy(actionName);
    setError('');
    try {
      const payload = overrideDraft || draft;
      const r = unwrapRes<{ caption?: string; ctaSuggestions?: string[]; alternatives?: string[] }>(
        await api.post(`${base}/ai/text`, {
          ...payload,
          action: actionName,
          idempotencyKey: crypto.randomUUID(),
        }),
      );
      const suggestedCta = r.ctaSuggestions?.find((c: string) =>
        ['BOOK', 'ORDER', 'SHOP', 'LEARN_MORE', 'SIGN_UP', 'CALL'].includes(c),
      );
      setDraft((d) => ({
        ...d,
        caption: r.caption || d.caption,
        ai: r,
        ...(suggestedCta ? { cta: suggestedCta } : {}),
      }));
      setAlternatives(r.alternatives || []);
      const msg = 'AI copy generated. Review and edit before publishing.';
      setNotice(msg);
      toast.success(msg);
    } catch (e: unknown) {
      const msg = extractErrMsg(e);
      setError(msg);
      toast.error(msg);
    } finally {
      setAiBusy('');
    }
  }

  async function upload(file?: File) {
    if (!file || !can('media.upload')) return;
    setUploadingImage(true);
    setProgress(5);
    setError('');
    try {
      const mediaCheck = await inspectMediaFile(file);
      if (mediaCheck.mediaFormat === 'VIDEO') {
        const msg =
          'Google Business Profile Local Posts API only supports a single PHOTO attachment (not video). Upload videos in Media Studio to publish them to your location gallery.';
        setError(msg);
        toast.warning(msg);
        return;
      }
      const check = await inspectImageFile(file);
      let uploadFile = file;
      if (!check.ok) {
        if (check.oversized && check.normalizedMime) {
          setProgress(12);
          uploadFile = await compressImageToLimit(file, check.normalizedMime);
        } else {
          const msg = check.error || 'Choose PNG, JPEG or WebP up to 5 MB';
          setError(msg);
          toast.error(msg);
          return;
        }
      }
      setProgress(15);
      const a = await uploadStudioMedia<StudioAsset>(api, `${base}/assets/upload`, {
          file: uploadFile,
          filename: uploadFile.name,
          onProgress: (pct) => setProgress(pct >= 90 ? 94 : Math.max(15, pct)),
        });
      const objUrl = URL.createObjectURL(uploadFile);
      setCachedImageUrl(imageScope, a.id, objUrl);
      setAssetThumbUrls((prev) => ({ ...prev, [a.id]: objUrl }));
      const previewUrl = a.metadata?.publicUrl || a.metadata?.googleUrl || objUrl;
      setAssets((v) => {
        const nextAssets = [a, ...v.filter((x) => x.id !== a.id)];
        syncStudioPostsCache(posts, nextAssets);
        return nextAssets;
      });
      invalidateSwrPrefix('media-library');
      invalidateSwrPrefix('analytics');
      update('assetId', a.id);
      update('image', previewUrl);
      setProgress(100);
      toast.success(`Uploaded ${file.name}`);
    } catch (e: unknown) {
      setProgress(0);
      const msg = extractErrMsg(e);
      setError(msg);
      toast.error(msg);
    } finally {
      setUploadingImage(false);
    }
  }

  const field = (label: string, key: string, type = 'text') => (
    <label key={key}>
      {label}
      <input
        type={type}
        value={String(draft[key] ?? '')}
        onChange={(e) => update(key, e.target.value)}
      />
    </label>
  );

  const stats = useMemo(() => {
    const counts = {
      DRAFT: 0,
      PENDING_APPROVAL: 0,
      SCHEDULED: 0,
      PUBLISHED: 0,
      FAILED: 0,
    };
    for (const p of posts) {
      if (p.demoPublished) continue;
      if (p.state === 'DRAFT') counts.DRAFT += 1;
      else if (p.state === 'PENDING_APPROVAL') counts.PENDING_APPROVAL += 1;
      else if (p.state === 'SCHEDULED') counts.SCHEDULED += 1;
      else if (p.state === 'PUBLISHED' || p.state === 'LIVE') counts.PUBLISHED += 1;
      else if (p.state === 'FAILED' || p.state === 'RECONCILIATION_REQUIRED') counts.FAILED += 1;
    }
    return counts;
  }, [posts]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return posts.filter((p) => {
      if (p.state === 'REMOTE_DELETED') return false;
      if (status !== 'ALL' && p.state !== status) return false;
      if (!q) return true;
      return `${p.summary || ''} ${p.topicType || ''} ${p.state || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [posts, search, status]);

  const tabPosts = useMemo(() => {
    if (tab === 'Approval queue') {
      return visible.filter((p) => p.state === 'PENDING_APPROVAL');
    }
    if (tab === 'History') {
      return visible.filter(
        (p) => (p.studioData?.history?.length || 0) > 0 || p.state !== 'DRAFT',
      );
    }
    if (tab === 'Calendar') {
      return visible
        .filter((p) => p.state === 'SCHEDULED' && p.scheduledAt)
        .sort((a, b) => Date.parse(a.scheduledAt || '') - Date.parse(b.scheduledAt || ''));
    }
    return visible;
  }, [visible, tab]);

  const calendarDays = useMemo(() => {
    const year = calMonth.getFullYear();
    const month = calMonth.getMonth();
    const first = new Date(year, month, 1);
    const startOffset = first.getDay();
    const gridStart = new Date(year, month, 1 - startOffset);
    const cells: Array<{ date: Date; key: string; inMonth: boolean }> = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      cells.push({
        date: d,
        key: toLocalDateKey(d),
        inMonth: d.getMonth() === month,
      });
    }
    return cells;
  }, [calMonth]);

  const calendarPostsByDay = useMemo(() => {
    const map: Record<string, StudioPost[]> = {};
    for (const p of posts) {
      if (p.state === 'REMOTE_DELETED') continue;
      const dateSource =
        p.state === 'SCHEDULED'
          ? p.scheduledAt
          : p.state === 'LIVE' || p.state === 'PUBLISHED'
            ? p.googleCreatedAt || p.studioData?.publishedAt || p.createdAt
            : p.createdAt;
      if (!dateSource) continue;
      const key = toLocalDateKey(dateSource);
      if (!key) continue;
      map[key] = map[key] || [];
      map[key].push(p);
    }
    return map;
  }, [posts]);

  const selectedDayPosts = calendarPostsByDay[selectedDate] || [];

  const renderPostCard = (p: StudioPost) => {
    const imported = isImportedGooglePost(p);
    const pillClass = p.demoPublished
      ? 'studio-pill studio-pill-sim'
      : p.state === 'LIVE' || p.state === 'PUBLISHED'
        ? 'studio-pill studio-pill-live'
        : 'studio-pill';
    const cardBusy = busyPostId === p.id;
    const canPublishState = isSuperAdmin
      ? ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SCHEDULED', 'FAILED'].includes(p.state)
      : ['APPROVED', 'SCHEDULED', 'FAILED'].includes(p.state);
    const publishGateDisabled =
      !can('posts.publish') ||
      !gateStatus?.posts?.effectiveEnabled ||
      Boolean(gateStatus?.emergencyStop?.active);
    const publishTooltip = !can('posts.publish')
      ? 'Missing permission to publish Google posts'
      : gateStatus?.emergencyStop?.active
        ? 'Emergency Stop active'
        : !gateStatus?.posts?.effectiveEnabled
          ? gateStatus?.posts?.envEnabled === false
            ? 'LIVE_GBP_PUBLISH_ENABLED is false in backend environment'
            : 'Live Google post publishing gate is paused — click Enable Live Post Publishing above'
          : 'Publish post to Google Business Profile';
    const canEditCard =
      ['DRAFT', 'FAILED'].includes(p.state) ||
      (isSuperAdmin && p.state === 'PENDING_APPROVAL');
    const canScheduleCard =
      can('posts.schedule') &&
      (isSuperAdmin
        ? ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SCHEDULED', 'FAILED'].includes(p.state)
        : ['APPROVED', 'SCHEDULED', 'FAILED'].includes(p.state));
    const canDeleteDraft =
      ['DRAFT', 'PENDING_APPROVAL', 'FAILED', 'CANCELLED'].includes(p.state || '') &&
      !p.googlePostName?.startsWith('accounts/');
    const canCancelCard = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SCHEDULED', 'FAILED'].includes(
      p.state,
    );

    return (
      <article className="studio-panel" key={p.id}>
        <div className="studio-toolbar">
          <small>
            {p.topicType || 'UPDATE'} · {imported ? 'Google' : 'Workspace'}
          </small>
          <span className={pillClass}>
            {p.demoPublished ? 'SIMULATED' : p.state?.replaceAll('_', ' ')}
          </span>
        </div>
        <p className="studio-copy">{p.summary}</p>
        {p.scheduledAt && (
          <p>
            Scheduled:{' '}
            {new Date(p.scheduledAt).toLocaleString('en-IN', {
              timeZone: p.studioData?.timezone || 'Asia/Kolkata',
            })}{' '}
            {p.studioData?.timezone || 'Asia/Kolkata'}
          </p>
        )}
        {imported && <small>Imported / Live on Google Business Profile</small>}
        {p.googlePostName && p.googlePostName.startsWith('accounts/') && (
          <small style={{ display: 'block' }}>
            Resource: {p.googlePostName}
            {p.searchUrl ? (
              <>
                {' · '}
                <a href={p.searchUrl} target="_blank" rel="noreferrer" style={{ color: 'var(--chart-brand)' }}>
                  View on Google ↗
                </a>
              </>
            ) : null}
          </small>
        )}
        {p.studioData?.lastPublishError && (
          <small style={{ display: 'block', color: 'var(--color-danger-ink)' }}>
            {p.studioData.lastErrorCategory ? `[${p.studioData.lastErrorCategory}] ` : ''}
            {p.studioData.lastPublishError}
          </small>
        )}
        {p.demoPublished && <small>Simulated record · not published to Google</small>}
        {tab === 'History' && Array.isArray(p.studioData?.history) && p.studioData.history.length > 0 && (
          <div style={{ marginTop: 8 }}>
            {p.studioData.history.slice(-3).map((h: StudioHistoryEntry, idx: number) => (
              <small key={idx} style={{ display: 'block' }}>
                {h.action} · {new Date(h.at).toLocaleString()}
              </small>
            ))}
          </div>
        )}
        <div className="studio-actions">
          {canPublishState && (
            confirmPublishId === p.id ? (
              <>
                <button
                  className="primary"
                  disabled={publishGateDisabled || cardBusy}
                  onClick={() =>
                    run(
                      'Publishing to Google',
                      () => action(p.id, 'publish', undefined, { confirmed: true }),
                      p.id,
                    )
                  }
                >
                  {cardBusy ? 'Publishing…' : 'Confirm Publish Now'}
                </button>
                <button disabled={cardBusy} onClick={() => setConfirmPublishId(null)}>
                  Cancel
                </button>
              </>
            ) : (
              <button
                className="primary"
                disabled={publishGateDisabled || cardBusy}
                title={publishTooltip}
                onClick={() => {
                  setMoreMenuId(null);
                  setConfirmPublishId(p.id);
                }}
              >
                {cardBusy ? 'Publishing…' : p.state === 'FAILED' ? 'Retry Publish' : 'Publish Now'}
              </button>
            )
          )}
          {canEditCard && (
            <button
              disabled={!can('posts.edit') || cardBusy}
              onClick={() => {
                setMoreMenuId(null);
                setDraft(pickEditableDraft(p));
                setEditing(p.id);
                setEditingLive(false);
                setConfirmLiveEdit(false);
                setConfirmEditorPublish(false);
                setEditor(true);
                if (p.studioData?.assetId) {
                  const targetAssetId = p.studioData.assetId;
                  const asset = assets.find((a) => a.id === targetAssetId);
                  if (asset) void selectAsset(asset);
                }
              }}
            >
              {p.state === 'FAILED' ? 'Edit & Retry' : 'Edit'}
            </button>
          )}
          {p.state === 'DRAFT' && !isSuperAdmin && (
            <button
              disabled={!can('posts.edit') || cardBusy}
              onClick={() => run('Submitting', () => action(p.id, 'submit'), p.id)}
            >
              Submit for Approval
            </button>
          )}
          {p.state === 'PENDING_APPROVAL' && !isSuperAdmin && (
            <>
              <button
                disabled={!can('posts.approve') || cardBusy}
                onClick={() => run('Approving', () => action(p.id, 'approve'), p.id)}
              >
                Approve
              </button>
              <button
                disabled={!can('posts.approve') || cardBusy}
                onClick={() => run('Rejecting', () => action(p.id, 'reject'), p.id)}
              >
                Reject
              </button>
            </>
          )}
          {['DRAFT', 'PENDING_APPROVAL'].includes(p.state) && !isSuperAdmin && (
            <button
              disabled
              title="Submit and approve this post before publishing"
            >
              Approval Required
            </button>
          )}
          {canScheduleCard && (
            <button
              disabled={cardBusy}
              onClick={() => {
                setMoreMenuId(null);
                setScheduleOpenId((cur) => (cur === p.id ? null : p.id));
              }}
            >
              {p.state === 'SCHEDULED' ? 'Reschedule' : 'Schedule'}
            </button>
          )}
          {p.state === 'RECONCILIATION_REQUIRED' && (
            <button
              className="primary"
              disabled={!can('posts.publish') || cardBusy}
              onClick={() => run('Reconciling with Google', () => action(p.id, 'reconcile'), p.id)}
            >
              {cardBusy ? 'Reconciling…' : 'Reconcile with Google'}
            </button>
          )}
          {p.state === 'LIVE' && p.googlePostName?.startsWith('accounts/') && (
            <button
              disabled={!can('posts.edit') || !gateStatus?.posts?.effectiveEnabled || cardBusy}
              onClick={() => {
                setMoreMenuId(null);
                setDraft(pickEditableDraft(p));
                setEditing(p.id);
                setEditingLive(true);
                setConfirmLiveEdit(false);
                setConfirmEditorPublish(false);
                setEditor(true);
              }}
            >
              Edit on Google
            </button>
          )}
          <div className="studio-menu-wrap">
            <button
              type="button"
              disabled={cardBusy}
              onClick={() => setMoreMenuId((cur) => (cur === p.id ? null : p.id))}
            >
              More ▾
            </button>
            {moreMenuId === p.id && (
              <div className="studio-menu" role="menu">
                <button
                  role="menuitem"
                  disabled={!can('posts.create') || cardBusy}
                  onClick={() => run('Duplicating', () => action(p.id, 'duplicate'), p.id)}
                >
                  Duplicate post
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuId(null);
                    setHistory(p);
                  }}
                >
                  Publishing history
                </button>
                {canCancelCard && (
                  <button
                    role="menuitem"
                    disabled={!can('posts.edit') || cardBusy}
                    onClick={() => run('Cancelling', () => action(p.id, 'cancel'), p.id)}
                  >
                    Cancel schedule / post
                  </button>
                )}
                {canDeleteDraft && (
                  <button
                    role="menuitem"
                    className="danger"
                    disabled={!can('posts.delete') || cardBusy}
                    onClick={() => {
                      setMoreMenuId(null);
                      setConfirmDeleteId(p.id);
                    }}
                  >
                    Delete draft
                  </button>
                )}
                {p.state === 'LIVE' && p.googlePostName?.startsWith('accounts/') && (
                  <button
                    role="menuitem"
                    className="danger"
                    disabled={!can('posts.delete') || !gateStatus?.posts?.effectiveEnabled || cardBusy}
                    onClick={() => {
                      setMoreMenuId(null);
                      setConfirmDeleteId(p.id);
                    }}
                  >
                    Delete from Google
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
        {confirmDeleteId === p.id && (
          <div className="studio-banner is-warn" style={{ marginTop: 10 }}>
            <span>
              {p.state === 'LIVE'
                ? 'Permanently delete this live post from Google Business Profile?'
                : 'Delete this unpublished post permanently?'}
            </span>
            <div className="studio-actions" style={{ marginTop: 0 }}>
              <button
                className="danger"
                disabled={cardBusy}
                onClick={() =>
                  run(
                    'Deleting post',
                    async () => {
                      const suffix = p.state === 'LIVE' ? '?confirmed=true' : '';
                      await api.delete(`${base}/${p.id}${suffix}`);
                      setConfirmDeleteId(null);
                      setPosts((prev) => {
                        const next = prev.filter((x) => x.id !== p.id);
                        syncStudioPostsCache(next);
                        return next;
                      });
                      invalidateSwrPrefix('analytics');
                      const msg =
                        p.state === 'LIVE'
                          ? 'Post deleted from Google Business Profile'
                          : 'Post deleted';
                      setNotice(msg);
                      toast.success(msg);
                    },
                    p.id,
                  )
                }
              >
                {cardBusy ? 'Deleting…' : 'Confirm Delete'}
              </button>
              <button disabled={cardBusy} onClick={() => setConfirmDeleteId(null)}>
                Keep
              </button>
            </div>
          </div>
        )}
        {scheduleOpenId === p.id && (
          <div className="studio-actions" style={{ marginTop: 10 }}>
            <input
              aria-label="Schedule time"
              type="datetime-local"
              value={scheduleInputs[p.id] || ''}
              onChange={(e) =>
                setScheduleInputs((prev) => ({ ...prev, [p.id]: e.target.value }))
              }
            />
            <select
              aria-label="Schedule timezone"
              value={scheduleTimezone}
              onChange={(e) => setScheduleTimezone(e.target.value)}
            >
              {TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>{tz}</option>
              ))}
            </select>
            <button
              className="primary"
              disabled={!can('posts.schedule') || !scheduleInputs[p.id] || cardBusy}
              onClick={() =>
                run('Scheduling', () => action(p.id, 'schedule', scheduleInputs[p.id], { timezone: scheduleTimezone }), p.id)
              }
            >
              {cardBusy ? 'Saving…' : 'Confirm Schedule'}
            </button>
            <button disabled={cardBusy} onClick={() => setScheduleOpenId(null)}>
              Close
            </button>
          </div>
        )}
      </article>
    );
  };

  return (
    <section className="studio">
      <header>
        <div>
          <small>CONTENT STUDIO</small>
          <h2>{mediaOnly ? 'Media library' : 'Google Posts'}</h2>
          <p>Create thoughtful content. Keep every location connected.</p>
        </div>
        <div className="studio-actions">
          <button
            disabled={!can('posts.create') || !loc}
            onClick={() => {
              setDraft(blank);
              setEditing('');
              setEditingLive(false);
              setConfirmLiveEdit(false);
              setAlternatives([]);
              setEditor(true);
            }}
          >
            ＋ Create Post
          </button>
          <button
            className="primary"
            disabled={!can('posts.create') || !can('posts.generate_ai') || !loc}
            onClick={() => {
              const fresh = { ...blank };
              setDraft(fresh);
              setEditing('');
              setEditingLive(false);
              setConfirmLiveEdit(false);
              setConfirmEditorPublish(false);
              setAlternatives([]);
              setEditor(true);
              setTab('Posts');
              void runAiAction('Generate complete post', fresh);
            }}
          >
            {aiBusy ? '✦ Generating Post…' : '✦ Generate Complete Post with AI'}
          </button>
        </div>
      </header>

      {!editor && <>
      <div className="studio-stats">
        <div>
          <span>DRAFT</span>
          <strong>{stats.DRAFT}</strong>
        </div>
        <div>
          <span>PENDING APPROVAL</span>
          <strong>{stats.PENDING_APPROVAL}</strong>
        </div>
        <div>
          <span>SCHEDULED</span>
          <strong>{stats.SCHEDULED}</strong>
        </div>
        <div>
          <span>PUBLISHED / LIVE</span>
          <strong>{stats.PUBLISHED}</strong>
        </div>
        <div>
          <span>FAILED</span>
          <strong>{stats.FAILED}</strong>
        </div>
      </div>

      <div className="studio-toolbar">
        <select
          aria-label="Location"
          value={loc}
          onChange={(e) => {
            if (!confirmDiscardChanges(draftDirty, 'You have unsaved post changes. Switch location and discard them?')) return;
            setLoc(e.target.value);
            setEditor(false);
          }}
        >
          <option value="">
            {locationsLoading ? 'Loading locations…' : 'Select location'}
          </option>
          {locations.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        {[
          'Posts',
          'Calendar',
          'Approval queue',
          'History',
          'Media',
          'Brand profile',
          'Auto-Post',
        ].map((t) => (
          <button
            disabled={
              (['Auto-Post', 'Brand profile'].includes(t) &&
                !can('posts.manage_auto')) ||
              (t === 'Media' && !can('media.view'))
            }
            key={t}
            className={tab === t ? 'selected' : ''}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </div>

      </>}

      {gate.error && <div role="alert" className="studio-error">{gate.error}</div>}
      {gateStatus?.emergencyStop?.active && (
        <div role="alert" className="studio-error">
          <strong>Global Emergency Stop active:</strong>{' '}
          {gateStatus.emergencyStop.reason || 'Live Google publishing is paused across all workspaces.'}
        </div>
      )}
      {!gateStatus?.emergencyStop?.active &&
        gateStatus?.posts &&
        !gateStatus.posts.effectiveEnabled && (
          <div role="status" className="studio-banner is-warn">
            <span>
              <strong>Live Google post publishing is paused</strong>
              {gateStatus.posts.envEnabled === false
                ? ' — set LIVE_GBP_PUBLISH_ENABLED=true on the backend server and restart to allow publishing.'
                : ' — enable manual post publishing to publish posts directly to Google Business Profile.'}
            </span>
            {isSuperAdmin && gateStatus.posts.envEnabled !== false && (
              <button
                type="button"
                className="primary"
                disabled={gateUpdating}
                onClick={() => void enablePostPublishingGate()}
              >
                {gateUpdating ? 'Enabling…' : 'Enable Live Post Publishing'}
              </button>
            )}
          </div>
        )}
      {error && (
        <div role="alert" className="studio-error">
          {String(error)}
        </div>
      )}
      {notice && (
        <div role="status" className="studio-banner">
          {notice}
        </div>
      )}
      {busy && (
        <p role="status">
          {busy}…
        </p>
      )}

      {!loc ? (
        <div className="studio-panel">
          {locationsLoading ? <LoadingState label="Loading business locations…" /> : (
            <p>{locationError || 'Select a business location to begin.'}</p>
          )}
        </div>
      ) : loadingStudio && !posts.length && !editor ? (
        <div className="studio-panel">
          <LoadingState label="Loading Content Studio for this location…" />
        </div>
      ) : (
        <>
          {!editor && <>
          {tab === 'Brand profile' ? (
            <div className="studio-panel">
              <h3>Business brand profile</h3>
              <p>Shared across posts, AI and the media library.</p>
              <div className="studio-fields">
                {BRAND_FIELDS.map(([k, label]) => (
                  <label key={k}>
                    {label}
                    <input
                      value={brand[k] || ''}
                      onChange={(e) => setBrand({ ...brand, [k]: e.target.value })}
                    />
                  </label>
                ))}
              </div>
              <button
                className="primary"
                disabled={!!busy || !can('posts.manage_auto')}
                onClick={() =>
                  run('Saving brand', async () => {
                    await api.post(`${base}/settings/brand`, brand);
                    setNotice('Brand saved');
                  })
                }
              >
                Save brand profile
              </button>
            </div>
          ) : tab === 'Auto-Post' ? (
            <div className="studio-panel">
              <h3>AI Auto-Post</h3>
              <p>
                Generation creates approval-required posts. Live automatic
                publishing is disabled.
              </p>
              <label className="studio-check">
                <input
                  type="checkbox"
                  checked={Boolean(auto.enabled)}
                  onChange={(e) => setAuto({ ...auto, enabled: e.target.checked })}
                />
                Enable generation
              </label>
              <div className="studio-fields">
                <label>
                  Mode
                  <select
                    value={auto.mode}
                    onChange={(e) => setAuto({ ...auto, mode: e.target.value })}
                  >
                    <option value="MANUAL">Manual</option>
                    <option value="APPROVAL">AI Generation with Approval</option>
                    <option value="AUTO_PILOT">
                      AI Auto-Pilot (approval required)
                    </option>
                  </select>
                </label>
                {AUTO_FIELDS.map(([k, label, inputType]) => (
                  <label key={k}>
                    {label}
                    <input
                      type={inputType || 'text'}
                      min={inputType === 'number' ? '1' : undefined}
                      max={inputType === 'number' ? '7' : undefined}
                      value={typeof auto[k] === 'boolean' || Array.isArray(auto[k]) ? '' : (auto[k] ?? '')}
                      onChange={(e) => setAuto({ ...auto, [k]: e.target.value })}
                    />
                  </label>
                ))}
                <label>
                  Preferred days
                  <input
                    value={(auto.days || []).join(', ')}
                    onChange={(e) =>
                      setAuto({
                        ...auto,
                        days: e.target.value.split(',').map((v) => v.trim()),
                      })
                    }
                  />
                </label>
                <label>
                  Content categories
                  <input
                    value={(auto.categories || []).join(', ')}
                    onChange={(e) =>
                      setAuto({ ...auto, categories: e.target.value.split(',') })
                    }
                  />
                </label>
              </div>
              <label className="studio-check">
                <input
                  type="checkbox"
                  checked={Boolean(auto.generateImages)}
                  onChange={(e) =>
                    setAuto({ ...auto, generateImages: e.target.checked })
                  }
                />
                Automatically generate images when a provider is available
              </label>
              <p>
                Next generation:{' '}
                {auto.nextGenerationAt
                  ? new Date(auto.nextGenerationAt).toLocaleString('en-IN', {
                      timeZone: auto.timezone || 'Asia/Kolkata',
                    })
                  : 'Not scheduled'}{' '}
                · Last generation:{' '}
                {auto.lastGenerationAt
                  ? new Date(auto.lastGenerationAt).toLocaleString()
                  : 'Never'}{' '}
                · {auto.timezone || 'Asia/Kolkata'}
              </p>
              {(auto.history || []).map((h: StudioHistoryEntry, i: number) => (
                <p key={i}>
                  {h.at} · {h.status} {h.message}
                </p>
              ))}
              <div className="studio-actions">
                <button
                  disabled={!can('posts.manage_auto')}
                  onClick={() =>
                    run('Saving settings', async () => {
                      await api.post(`${base}/settings/auto`, toAutoSettingsPayload(auto));
                      setNotice(
                        'Recurring generation enabled according to your local timezone.',
                      );
                    })
                  }
                >
                  Save settings
                </button>
                <button
                  className="primary"
                  disabled={
                    !!busy ||
                    !can('posts.manage_auto') ||
                    !can('posts.generate_ai') ||
                    !can('posts.create')
                  }
                  onClick={() =>
                    run('Generating approval post', async () => {
                      await api.post(`${base}/ai/now`);
                      await loadPosts();
                      const a = unwrapRes<{ data: StudioAutoConfig }>(await api.get(`${base}/settings/auto`));
                      setAuto(a.data);
                      setNotice('Generation finished. See generation history.');
                    })
                  }
                >
                  Generate Now
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="studio-toolbar">
                <input
                  placeholder="Search posts"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <select
                  aria-label="Filter by status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                >
                  {STATUS_OPTIONS.map(([val, label]) => (
                    <option key={val} value={val}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              {tab === 'Media' ? (
                <div className="studio-panel">
                  <h3>Upload and reuse images</h3>
                  <input
                    disabled={!can('media.upload')}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,.jpg,.jpeg,.png,.webp"
                    onChange={(e) => upload(e.target.files?.[0])}
                  />
                  <div className="studio-actions">
                    {assets.map((a) => (
                      <button key={a.id} onClick={() => void selectAsset(a)}>
                        {a.filename}
                      </button>
                    ))}
                    {synced
                      .filter((a) => a.googleUrl)
                      .map((a) => (
                        <button
                          key={a.id}
                          onClick={() => {
                            update('image', a.googleUrl);
                            update('assetId', null);
                          }}
                        >
                          Google media · {a.description || a.category || 'Image'}
                        </button>
                      ))}
                  </div>
                  {draft.image && (
                    <img className="studio-image" alt="Selected media" src={draft.image} />
                  )}
                </div>
              ) : tab === 'Calendar' ? (
                <div className="studio-panel">
                  <div className="studio-cal-head">
                    <h3>
                      {calMonth.toLocaleString('en-US', {
                        month: 'long',
                        year: 'numeric',
                      })}
                    </h3>
                    <div className="studio-actions" style={{ margin: 0 }}>
                      <button
                        onClick={() =>
                          setCalMonth(
                            (m) => new Date(m.getFullYear(), m.getMonth() - 1, 1),
                          )
                        }
                      >
                        ← Prev
                      </button>
                      <button
                        onClick={() => {
                          const now = new Date();
                          setCalMonth(new Date(now.getFullYear(), now.getMonth(), 1));
                          setSelectedDate(toLocalDateKey(now));
                        }}
                      >
                        Today
                      </button>
                      <button
                        onClick={() =>
                          setCalMonth(
                            (m) => new Date(m.getFullYear(), m.getMonth() + 1, 1),
                          )
                        }
                      >
                        Next →
                      </button>
                    </div>
                  </div>

                  <div className="studio-cal-legend" aria-label="Calendar status legend">
                    <span className="studio-cal-legend-item"><span className="studio-cal-dot" /> Scheduled</span>
                    <span className="studio-cal-legend-item"><span className="studio-cal-dot is-live" /> Published</span>
                    <span className="studio-cal-legend-item"><span className="studio-cal-dot is-draft" /> Draft / Review</span>
                    <span className="studio-cal-legend-item"><span className="studio-cal-dot is-failed" /> Failed</span>
                  </div>

                  <div className="studio-cal-grid">
                    {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                      <div key={d} className="studio-cal-dow">
                        {d}
                      </div>
                    ))}
                    {calendarDays.map((cell) => {
                      const dayPosts = calendarPostsByDay[cell.key] || [];
                      return (
                        <button
                          type="button"
                          key={cell.key}
                          onClick={() => setSelectedDate(cell.key)}
                          className={`studio-cal-cell${cell.inMonth ? '' : ' is-muted'}${
                            selectedDate === cell.key ? ' is-selected' : ''
                          }`}
                        >
                          <span className="studio-cal-day">
                            {cell.date.getDate()}
                          </span>
                          {dayPosts.slice(0, 2).map((p) => {
                            const chipState =
                              p.state === 'LIVE' || p.state === 'PUBLISHED'
                                ? 'is-live'
                                : p.state === 'FAILED' || p.state === 'RECONCILIATION_REQUIRED'
                                  ? 'is-failed'
                                  : p.state === 'SCHEDULED'
                                    ? ''
                                    : 'is-draft';
                            return (
                              <span
                                key={p.id}
                                className={`studio-cal-chip ${chipState}`.trim()}
                                title={`${p.state}: ${p.summary || p.topicType || 'Post'}`}
                              >
                                {p.summary || p.topicType}
                              </span>
                            );
                          })}
                          {dayPosts.length > 2 && (
                            <small>+{dayPosts.length - 2} more</small>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <div style={{ marginTop: 16 }}>
                    <h3>
                      Posts on {selectedDate} ({selectedDayPosts.length})
                    </h3>
                    {selectedDayPosts.length > 0 ? (
                      <div className="studio-grid">
                        {selectedDayPosts.map(renderPostCard)}
                      </div>
                    ) : (
                      <p>
                        No posts on {selectedDate}. Total scheduled: {stats.SCHEDULED} · Published: {stats.PUBLISHED} · Drafts: {stats.DRAFT} · Failed: {stats.FAILED}.
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  <div className="studio-grid">
                    {tabPosts.slice(0, visibleCount).map(renderPostCard)}
                    {!tabPosts.length && (
                      <div className="studio-panel">
                        <h3>
                          {tab === 'Approval queue'
                            ? 'No posts pending approval'
                            : tab === 'History'
                              ? 'No post history yet'
                              : 'Your next story starts here'}
                        </h3>
                        <p>
                          {tab === 'Approval queue'
                            ? 'Drafts submitted for approval or generated by Auto-Post will appear here.'
                            : tab === 'History'
                              ? 'Post creation, approvals, schedules, and Google imports will appear here.'
                              : 'Create a post with your own content and images. AI assistance is optional.'}
                        </p>
                      </div>
                    )}
                  </div>
                  {tabPosts.length > visibleCount && (
                    <div className="studio-actions">
                      <button onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}>
                        Show more ({tabPosts.length - visibleCount} remaining)
                      </button>
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {history && (
            <div
              className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4"
              onClick={() => setHistory(null)}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Publishing history"
                className="studio-panel w-full max-w-xl max-h-[85dvh] overflow-y-auto rounded-xl bg-surface p-5 shadow-2xl"
                onClick={(event) => event.stopPropagation()}
              >
              <button onClick={() => setHistory(null)}>Close history</button>
              <h3>Post activity</h3>
              {(history.studioData?.history || []).length ? (
                (history.studioData?.history || []).map((h: StudioHistoryEntry, i: number) => (
                  <p key={i}>
                    {h.action} · {new Date(h.at).toLocaleString()}
                  </p>
                ))
              ) : (
                <p>
                  {isImportedGooglePost(history)
                    ? `Imported from Google (${history.state}) · ${
                        history.googleCreatedAt
                          ? new Date(history.googleCreatedAt).toLocaleString()
                          : new Date(history.createdAt).toLocaleString()
                      }`
                    : 'No activity entries recorded yet.'}
                </p>
              )}
            </div>
            </div>
          )}

          </>}

          {editor && (
            <div className="studio-editor" ref={editorRef}>
              <div className="studio-panel">
                <div className="studio-toolbar">
                  <h3>{editing ? (editingLive ? 'Edit live Google post' : 'Edit post') : 'Create a post'}</h3>
                  <button
                    disabled={!!busy}
                    onClick={() => {
                      if (!confirmDiscardChanges(draftDirty, 'You have unsaved post changes in the studio editor. Discard and leave?')) return;
                      setEditor(false);
                      setConfirmEditorPublish(false);
                    }}
                  >
                    ← Back to Posts
                  </button>
                </div>
                <div className="studio-fields">
                  <label>
                    Post type
                    <select
                      value={draft.type}
                      onChange={(e) => update('type', e.target.value)}
                    >
                      {['UPDATE', 'OFFER', 'EVENT'].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Campaign objective
                    <select
                      value={draft.objective}
                      onChange={(e) => update('objective', e.target.value)}
                    >
                      {objectives.map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Language
                    <select
                      value={draft.language}
                      onChange={(e) => update('language', e.target.value)}
                    >
                      {['English', 'Hindi', 'Hinglish'].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                  {field('Brand tone', 'tone')}
                </div>
                {field('Custom instructions', 'instructions')}
                <div className="studio-actions">
                  {[
                    'Generate caption',
                    'Generate complete post',
                    'Rewrite content',
                    'Shorten content',
                    'Change tone',
                    'Generate alternatives',
                    'Suggest CTA',
                  ].map((a) => (
                    <button
                      key={a}
                      disabled={!!aiBusy || !can('posts.generate_ai')}
                      onClick={() => void runAiAction(a)}
                    >
                      {aiBusy === a ? '✦ Working…' : `✦ ${a}`}
                    </button>
                  ))}
                </div>
                <label>
                  Post content
                  <textarea
                    rows={7}
                    maxLength={1500}
                    value={draft.caption}
                    onChange={(e) => {
                      update('caption', e.target.value);
                      if (fieldErrors.caption) setFieldErrors((p) => ({ ...p, caption: '' }));
                    }}
                  />
                  <div className={`studio-char-counter${(draft.caption || '').length >= 1500 ? ' is-limit' : (draft.caption || '').length >= 1350 ? ' is-warn' : ''}`}>
                    <span>{fieldErrors.caption ? <span className="studio-field-error">{fieldErrors.caption}</span> : '1–1,500 chars supported by Google Business Profile'}</span>
                    <span>{(draft.caption || '').length}/1500</span>
                  </div>
                </label>
                {alternatives.map((a, i) => (
                  <button key={i} onClick={() => update('caption', a)}>
                    {a}
                  </button>
                ))}
                {draft.type !== 'UPDATE' && (
                  <div className="studio-fields">
                    <div>
                      {field('Title', 'title')}
                      {fieldErrors.title && <span className="studio-field-error">{fieldErrors.title}</span>}
                    </div>
                    <div>
                      {field('Starts', 'startsAt', 'datetime-local')}
                      {fieldErrors.startsAt && <span className="studio-field-error">{fieldErrors.startsAt}</span>}
                    </div>
                    <div>
                      {field('Ends', 'endsAt', 'datetime-local')}
                      {fieldErrors.endsAt && <span className="studio-field-error">{fieldErrors.endsAt}</span>}
                    </div>
                    {draft.type === 'OFFER' && (
                      <>
                        {field('Coupon code (optional)', 'coupon')}
                        {field('Offer terms', 'terms')}
                        <div>
                          {field('Redemption URL', 'redemptionUrl')}
                          {fieldErrors.redemptionUrl && <span className="studio-field-error">{fieldErrors.redemptionUrl}</span>}
                        </div>
                      </>
                    )}
                  </div>
                )}
                <div className="studio-fields">
                  <label>
                    Call to action
                    <select
                      value={draft.cta}
                      onChange={(e) => {
                        update('cta', e.target.value);
                        if (fieldErrors.ctaUrl) setFieldErrors((p) => ({ ...p, ctaUrl: '' }));
                      }}
                    >
                      {[
                        'NONE',
                        'BOOK',
                        'ORDER',
                        'SHOP',
                        'LEARN_MORE',
                        'SIGN_UP',
                        'CALL',
                      ].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                  <div>
                    {field('CTA URL', 'ctaUrl')}
                    {fieldErrors.ctaUrl && <span className="studio-field-error">{fieldErrors.ctaUrl}</span>}
                  </div>
                </div>
                <h3>Post media</h3>
                <div className="studio-note">
                  Google Business Profile Local Posts API (v4) supports <strong>1 photo</strong> per post (JPEG, PNG, or WebP up to 5 MB). Video attachments are <strong>not supported</strong> in localPosts API — upload videos in Media Studio to publish them to your location gallery.
                </div>
                <div
                  className={`studio-drop ${dragOver ? 'is-drag' : ''}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (!dragOver) setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    void upload(e.dataTransfer.files[0]);
                  }}
                >
                  <div>
                    {uploadingImage
                      ? `Uploading image (${progress}%)…`
                      : 'Drop an image here or browse · PNG, JPEG, WebP up to 5 MB'}
                  </div>
                  <input
                    disabled={!can('media.upload') || uploadingImage}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,.jpg,.jpeg,.png,.webp"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.currentTarget.value = '';
                      void upload(f);
                    }}
                  />
                  {uploadingImage && (
                    <div className="studio-progress">
                      <span style={{ width: `${progress}%` }} />
                    </div>
                  )}
                </div>
                {(assets.length > 0 || synced.some((a) => a.googleUrl)) && (
                  <div className="studio-media-picker">
                    {assets.slice(0, 12).map((a) => {
                      const thumbSrc =
                        a.metadata?.publicUrl || a.metadata?.googleUrl || assetThumbUrls[a.id];
                      const selected = draft.assetId === a.id;
                      const isVideo = Boolean(a.mimeType?.startsWith('video/'));
                      return (
                        <button
                          type="button"
                          key={a.id}
                          disabled={isVideo}
                          className={`studio-thumb-btn ${selected ? 'is-selected' : ''} ${isVideo ? 'is-disabled' : ''}`}
                          onClick={() => {
                            if (!isVideo) void selectAsset(a);
                          }}
                          title={isVideo ? 'Video assets cannot be attached to Google Local Posts via API' : a.filename}
                        >
                          {isVideo ? (
                            <span className="studio-video-chip">VIDEO · N/A</span>
                          ) : thumbSrc ? (
                            <img loading="lazy" decoding="async" src={optimizeImageUrl(thumbSrc, 240)} alt={a.filename} />
                          ) : (
                            <span>Asset</span>
                          )}
                          <small>{a.filename}</small>
                        </button>
                      );
                    })}
                    {synced
                      .filter((a) => a.googleUrl)
                      .slice(0, 6)
                      .map((a) => (
                        <button
                          type="button"
                          key={a.id}
                          className={`studio-thumb-btn ${draft.image === a.googleUrl ? 'is-selected' : ''}`}
                          onClick={() => {
                            update('image', a.googleUrl);
                            update('assetId', null);
                          }}
                          title={a.description || a.category || 'Google Media'}
                        >
                          {a.googleUrl && (
                            <img loading="lazy" decoding="async" src={optimizeImageUrl(a.googleUrl, 240)} alt={a.description || 'Google Media'} />
                          )}
                          <small>Google · {a.category || 'Media'}</small>
                        </button>
                      ))}
                  </div>
                )}
                <div className="studio-actions" style={{ marginTop: 10 }}>
                  <button
                    type="button"
                    onClick={() => {
                      if (tenant) {
                        navigate('/media');
                      } else {
                        setEditor(false);
                        setTab('Media');
                      }
                    }}
                  >
                    Open Media Library
                  </button>
                  {draft.image && (
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((d) => ({ ...d, image: '', assetId: null }))
                      }
                    >
                      Remove image
                    </button>
                  )}
                </div>
                <details>
                  <summary>AI image guidance · optional</summary>
                  <textarea
                    placeholder="Describe a promotional creative, festival banner, product or service graphic"
                    value={imagePrompt}
                    onChange={(e) => setImagePrompt(e.target.value)}
                  />
                  <select aria-label="Image format">
                    <option>Square</option>
                    <option>Landscape</option>
                  </select>
                  <button
                    disabled={!!busy || !can('posts.generate_images')}
                    onClick={() =>
                      run('Checking image provider', async () => {
                        const r = unwrapRes<{ message?: string }>(
                          await api.post(`${base}/ai/images`, {
                            prompt: imagePrompt,
                            brand,
                          }),
                        );
                        setNotice(r.message || '');
                        if (r.message) toast.info(r.message);
                      })
                    }
                  >
                    Generate / Regenerate image
                  </button>
                </details>
                <p>
                  {gateStatus?.emergencyStop?.active
                    ? 'Global Emergency Stop is active. Live Google publishing is paused.'
                    : gateStatus?.posts?.effectiveEnabled
                      ? isSuperAdmin
                        ? 'Direct Google publishing is active. Super Admins can publish immediately with remote Google verification.'
                        : 'Live Google publishing is enabled. Team posts follow Draft -> Submit -> Approve -> Publish.'
                      : 'Live Google post publishing gate is paused. Enable it above or save drafts/schedules anytime.'}
                </p>
                {editingLive && (
                  <label className="studio-check">
                    <input
                      type="checkbox"
                      checked={confirmLiveEdit}
                      onChange={(e) => setConfirmLiveEdit(e.target.checked)}
                    />
                    Confirm updating this live post on Google Business Profile
                  </label>
                )}
                <div className="studio-actions">
                  <button
                    type="button"
                    disabled={!!busy || !can(editing ? 'posts.edit' : 'posts.create') || (editingLive && !confirmLiveEdit)}
                    onClick={() => run(editingLive ? 'Updating live Google post' : 'Saving draft', save)}
                  >
                    {editingLive ? 'Save & Update on Google' : 'Save Draft'}
                  </button>
                  {isSuperAdmin && !editingLive ? (
                    <>
                      {confirmEditorPublish ? (
                        <>
                          <button
                            type="button"
                            className="primary"
                            disabled={
                              !!busy ||
                              !can('posts.publish') ||
                              !gateStatus?.posts?.effectiveEnabled ||
                              Boolean(gateStatus?.emergencyStop?.active)
                            }
                            onClick={() =>
                              run('Publishing to Google', async () => {
                                const id = await save();
                                await action(id, 'publish', undefined, { confirmed: true });
                                setEditor(false);
                              })
                            }
                          >
                            {busy === 'Publishing to Google' ? 'Publishing…' : 'Confirm Publish Now'}
                          </button>
                          <button
                            type="button"
                            disabled={!!busy}
                            onClick={() => setConfirmEditorPublish(false)}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="primary"
                          disabled={
                            !!busy ||
                            !can('posts.publish') ||
                            !gateStatus?.posts?.effectiveEnabled ||
                            Boolean(gateStatus?.emergencyStop?.active)
                          }
                          title={
                            gateStatus?.emergencyStop?.active
                              ? 'Emergency Stop active'
                              : !gateStatus?.posts?.effectiveEnabled
                                ? 'Enable live post publishing to publish directly to Google'
                                : 'Publish this post directly to Google Business Profile'
                          }
                          onClick={() => setConfirmEditorPublish(true)}
                        >
                          Publish Now
                        </button>
                      )}
                      <label>
                        Schedule time
                        <input
                          type="datetime-local"
                          value={draft.scheduledAt || ''}
                          onChange={(e) => update('scheduledAt', e.target.value)}
                        />
                      </label>
                      <label>
                        Timezone
                        <select
                          aria-label="Timezone"
                          value={draft.timezone || scheduleTimezone}
                          onChange={(e) => {
                            update('timezone', e.target.value);
                            setScheduleTimezone(e.target.value);
                          }}
                        >
                          {TIMEZONES.map((tz) => (
                            <option key={tz} value={tz}>{tz}</option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        disabled={
                          !!busy ||
                          !can('posts.schedule') ||
                          !gateStatus?.scheduledPosts?.effectiveEnabled ||
                          !draft.scheduledAt
                        }
                        onClick={() =>
                          run('Scheduling', async () => {
                            const id = await save();
                            await action(id, 'schedule', draft.scheduledAt);
                            setEditor(false);
                          })
                        }
                      >
                        Schedule
                      </button>
                    </>
                  ) : !isSuperAdmin && (
                    <button
                      type="button"
                      disabled={
                        !!busy ||
                        !can('posts.edit') ||
                        !can(editing ? 'posts.edit' : 'posts.create')
                      }
                      onClick={() =>
                        run('Submitting', async () => {
                          const id = await save();
                          await action(id, 'submit');
                          setEditor(false);
                        })
                      }
                    >
                      Submit for approval
                    </button>
                  )}
                </div>
              </div>
              <aside className="studio-panel studio-preview">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
                  <small>LIVE GBP PREVIEW</small>
                  <div className="studio-preview-toggle" role="group" aria-label="Preview viewport">
                    <button
                      type="button"
                      className={previewDevice === 'desktop' ? 'selected' : ''}
                      onClick={() => setPreviewDevice('desktop')}
                    >
                      Desktop
                    </button>
                    <button
                      type="button"
                      className={previewDevice === 'mobile' ? 'selected' : ''}
                      onClick={() => setPreviewDevice('mobile')}
                    >
                      Mobile
                    </button>
                  </div>
                </div>
                <div className={`studio-preview-card${previewDevice === 'mobile' ? ' is-mobile' : ''}`}>
                  <div className="studio-preview-header">
                    <span className="studio-preview-avatar" aria-hidden="true">
                      {(locations.find((l) => l.id === loc)?.name || 'B').slice(0, 1).toUpperCase()}
                    </span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <h3 style={{ margin: 0, fontSize: 13 }}>
                        {locations.find((l) => l.id === loc)?.name || 'Your business'}
                      </h3>
                      <small>
                        {draft.type} · {draft.scheduledAt ? `Scheduled (${draft.timezone || scheduleTimezone})` : 'Google Business Profile'}
                      </small>
                    </div>
                  </div>
                  {draft.image && (
                    <img className="studio-image" decoding="async" alt="Post preview" src={optimizeImageUrl(draft.image, 720)} />
                  )}
                  {draft.title && <h4>{draft.title}</h4>}
                  <p className="studio-copy">
                    {draft.caption
                      ? draft.caption.length > 300
                        ? `${draft.caption.slice(0, 300)}…`
                        : draft.caption
                      : 'Your post preview appears here.'}
                  </p>
                  {draft.startsAt && (
                    <p>
                      <small>{draft.startsAt} – {draft.endsAt || 'TBD'}</small>
                    </p>
                  )}
                  {draft.coupon && <p>Code: <strong>{draft.coupon}</strong></p>}
                  {draft.cta !== 'NONE' && (
                    <button type="button" className="primary" style={{ marginTop: 8, width: previewDevice === 'mobile' ? '100%' : undefined }}>
                      {draft.cta.replaceAll('_', ' ')}
                    </button>
                  )}
                </div>
              </aside>
            </div>
          )}
        </>
      )}
    </section>
  );
}

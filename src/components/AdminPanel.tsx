import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
  Copy,
  CreditCard,
  Database,
  DollarSign,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FileText,
  Globe,
  HardDrive,
  KeyRound,
  LifeBuoy,
  LineChart as LineChartIcon,
  Loader2,
  Lock,
  Menu,
  Moon,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ServerCog,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Sun,
  Terminal,
  Trash2,
  Users,
  Webhook,
  X,
  XCircle,
} from 'lucide-react';
import {
  collection,
  db,
  doc,
  getAuthToken,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from '../lib/db';
import { useAutoRefresh } from '../lib/useAutoRefresh';
import {
  PAYOZA_LOGO_URL,
  formatQuotaGbLabel,
  parseMaxUploadBytes,
  type StoragePlan,
} from '../lib/plans';
import { publishStoragePlans, useStoragePlans } from '../lib/useStoragePlans';
import {
  formatBytes,
  formatDate,
  type Language,
  type ThemeMode,
  type UpgradeRequest,
  type UserProfile,
} from '../lib/types';
import type { Translations } from '../lib/i18n';
import type { MonitoringDateFilterState } from './admin/monitoringTypes';
import { UsageOverviewView } from './admin/UsageOverviewView';
import { R2MonitoringView } from './admin/R2MonitoringView';
import { CustomerCostView } from './admin/CustomerCostView';
import { DriveMonitoringView, S3ApiMonitoringView } from './admin/DriveAndApiViews';
import { RevenueProfitView, TrafficChartsView } from './admin/ChartsAndRevenueViews';
import { AlertsView, InfrastructurePricingView } from './admin/AlertsAndPricingViews';
// Raw SDK sources, inlined at build time so the admin console can show / copy /
// download the exact files an external app (e.g. Build Studio) needs. Source of
// truth: the /sdk folder.
import teradriveSdkSource from '../../sdk/teradrive.ts?raw';
import mediaManagerSource from '../../sdk/TeraDriveMediaManager.tsx?raw';
import integrationGuideSource from '../../sdk/README.md?raw';

type AdminTab =
  | 'usage_overview'
  | 'r2'
  | 'customers'
  | 'drive'
  | 's3_api'
  | 'charts'
  | 'revenue'
  | 'alerts'
  | 'infra_pricing'
  | 'overview'
  | 'plans'
  | 'payments'
  | 'users'
  | 'files'
  | 'support'
  | 'settings'
  | 'audit'
  | 'sdk';

type SdkTab = 'teradrive' | 'media' | 'readme';

interface SdkFile {
  id: SdkTab;
  label: string;
  fileName: string;
  hint: string;
  content: string;
}

const SDK_FILES: SdkFile[] = [
  {
    id: 'teradrive',
    label: 'teradrive.ts',
    fileName: 'teradrive.ts',
    hint: 'Universal client — upload / list / delete / quota + server-side provisioning.',
    content: teradriveSdkSource,
  },
  {
    id: 'media',
    label: 'TeraDriveMediaManager.tsx',
    fileName: 'TeraDriveMediaManager.tsx',
    hint: 'Drop-in React media library (drag & drop, gallery, quota bar).',
    content: mediaManagerSource,
  },
  {
    id: 'readme',
    label: 'README.md',
    fileName: 'README.md',
    hint: 'Full integration guide (setup, endpoints, security, free plan).',
    content: integrationGuideSource,
  },
];

const GB_BYTES = 1024 * 1024 * 1024;

interface PlanDraft extends StoragePlan {
  quotaGbInput: string;
  monthlyUsdInput: string;
  yearlyUsdInput: string;
  customQuotaLabel: boolean;
}

function toPlanDrafts(list: StoragePlan[]): PlanDraft[] {
  return list.map((p) => {
    const gb = Number((p.quotaBytes / GB_BYTES).toFixed(2));
    const autoLabel = formatQuotaGbLabel(p.quotaBytes);
    return {
      ...p,
      enabled: p.enabled !== false,
      recommended: Boolean(p.recommended),
      quotaGbInput: String(gb),
      monthlyUsdInput: String(p.monthlyUsd),
      yearlyUsdInput: String(p.yearlyMonthlyUsd),
      customQuotaLabel: p.quotaLabelEn !== autoLabel,
    };
  });
}

interface R2Status {
  enabled: boolean;
  bucketName: string;
  accountIdMasked: string;
}

interface AdminOverviewData {
  storageBackend: 'r2' | 'local';
  r2: R2Status;
  passcodeConfigured: boolean;
  payozaConfigured: boolean;
  payozaWebhookSecretSet: boolean;
  payozaWebsiteId: string;
  payozaBaseUrl: string;
  stats: {
    totalFiles: number;
    r2Files: number;
    localFiles: number;
    apiFiles?: number;
    activeApiKeys?: number;
    totalBytes: number;
    activeFileShares: number;
    activeFolderShares: number;
    collaborators: number;
    payozaOrders: number;
    payozaPaidOrders: number;
  };
  recentAudit: AuditEntry[];
}

interface AdminFileItem {
  storageKey: string;
  originalName: string;
  ownerId: string;
  mimeType: string;
  category: string;
  sizeBytes: number;
  storageBackend?: 'r2' | 'local';
  createdAt: string;
}

interface PayozaOrderItem {
  orderId: string;
  uid: string;
  email: string;
  name: string;
  planId: string;
  billingCycle: 'monthly' | 'yearly';
  quotaBytes: number;
  amountBdt: number;
  amountUsd: number;
  currency: 'BDT' | 'USD';
  status: 'pending' | 'paid' | 'failed';
  transactionId?: string;
  webhookEvent?: string;
  createdAt: string;
  paidAt?: string;
}

interface PayozaSettingsPublic {
  webhookSecretSet: boolean;
  apiKeySet: boolean;
  websiteId: string;
  baseUrl: string;
  webhookUrl: string;
  instructionsEn: string;
}

interface AuditEntry {
  id: string;
  createdAt?: string;
  timestamp?: string;
  adminEmail: string;
  action: string;
  target: string;
  details: string;
}

interface SupportTicketItem {
  id: string;
  name: string;
  email: string;
  uid?: string;
  category: 'general' | 'billing' | 'api' | 'abuse' | 'bug';
  subject: string;
  message: string;
  status: 'open' | 'in_progress' | 'resolved';
  adminNote?: string;
  createdAt: string;
  updatedAt: string;
}

interface AdminPanelProps {
  adminEmail: string;
  passcodeRequired: boolean;
  adminSessionToken: string;
  onUnlocked: (token: string) => void;
  onLock: () => void;
  onExitAdmin?: () => void;
  lang: Language;
  t: Translations;
  theme?: ThemeMode;
  onToggleTheme?: () => void;
  onQuotaChanged?: () => void;
  onToast: (message: string) => void;
}

export function AdminPanel({
  adminEmail,
  passcodeRequired,
  adminSessionToken,
  onUnlocked,
  onLock,
  onExitAdmin,
  lang,
  t,
  theme,
  onToggleTheme,
  onQuotaChanged,
  onToast,
}: AdminPanelProps) {
  const isLocked = passcodeRequired && !adminSessionToken;
  const [tab, setTab] = useState<AdminTab>('usage_overview');
  const [analyticsExpanded, setAnalyticsExpanded] = useState(true);
  const [mobileAdminMenuOpen, setMobileAdminMenuOpen] = useState(false);
  const [openAlertsCount, setOpenAlertsCount] = useState(0);
  const [dateFilter, setDateFilter] = useState<MonitoringDateFilterState>(() => {
    const end = new Date().toISOString().slice(0, 10);
    const start = new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10);
    return { preset: '30d', start, end };
  });
  const { plans } = useStoragePlans();

  // Lock screen state
  const [passcodeInput, setPasscodeInput] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  // Server data
  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [serverFiles, setServerFiles] = useState<AdminFileItem[]>([]);
  const [fileSearch, setFileSearch] = useState('');
  const [deletingFileKey, setDeletingFileKey] = useState<string | null>(null);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditEntry[]>([]);
  const [loadingServer, setLoadingServer] = useState(false);

  // Payoza Webhooks & Environment Secrets form
  const [payozaMeta, setPayozaMeta] = useState<PayozaSettingsPublic>({
    webhookSecretSet: false,
    apiKeySet: false,
    websiteId: '',
    baseUrl: 'https://payoza.onrender.com',
    webhookUrl: '',
    instructionsEn: '',
  });
  const [secretInput, setSecretInput] = useState('');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showWebhookSecret, setShowWebhookSecret] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);
  const [copiedWebhookUrl, setCopiedWebhookUrl] = useState(false);
  // SDK & Integration Kit
  const [sdkTab, setSdkTab] = useState<SdkTab>('teradrive');
  const [copiedSdkId, setCopiedSdkId] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const settingsDirtyRef = useRef(false);
  const [payozaOrders, setPayozaOrders] = useState<PayozaOrderItem[]>([]);

  // Users & Quotas state
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [requests, setRequests] = useState<UpgradeRequest[]>([]);
  const [reqFilter, setReqFilter] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending');
  const [userSearch, setUserSearch] = useState('');
  const [customGbInputs, setCustomGbInputs] = useState<Record<string, string>>({});
  const [actionNotes, setActionNotes] = useState<Record<string, string>>({});
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [deletingUserId, setDeletingUserId] = useState<string | null>(null);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);

  // Plans & Pricing editor state
  const [draftPlans, setDraftPlans] = useState<PlanDraft[]>(() => toPlanDrafts(plans));
  const [plansDirty, setPlansDirty] = useState(false);
  const [savingPlans, setSavingPlans] = useState(false);
  const [plansError, setPlansError] = useState<string | null>(null);

  // Support tickets state
  const [supportTickets, setSupportTickets] = useState<SupportTicketItem[]>([]);
  const [supportNotes, setSupportNotes] = useState<Record<string, string>>({});
  const [updatingTicketId, setUpdatingTicketId] = useState<string | null>(null);

  const authHeaders = useCallback(async () => {
    const token = await getAuthToken();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
    if (adminSessionToken) {
      headers['x-admin-session'] = adminSessionToken;
    }
    return headers;
  }, [adminSessionToken]);

  const recordAudit = useCallback(
    async (action: string, target: string, details: string) => {
      try {
        const headers = await authHeaders();
        await fetch('/api/admin/audit', {
          method: 'POST',
          headers,
          body: JSON.stringify({ action, target, details }),
        });
      } catch {
        /* non-fatal */
      }
    },
    [authHeaders]
  );

  const loadOverview = useCallback(async () => {
    if (isLocked) return;
    setLoadingServer(true);
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/admin/overview', { headers });
      if (resp.status === 401 || resp.status === 403) {
        onLock();
        return;
      }
      if (resp.ok) {
        const data = (await resp.json()) as AdminOverviewData;
        setOverview(data);
      }
    } finally {
      setLoadingServer(false);
    }
  }, [authHeaders, isLocked, onLock]);

  const loadFiles = useCallback(
    async (q = '') => {
      if (isLocked) return;
      setLoadingServer(true);
      try {
        const headers = await authHeaders();
        const url = `/api/admin/files${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`;
        const resp = await fetch(url, { headers });
        if (resp.status === 401 || resp.status === 403) {
          onLock();
          return;
        }
        if (resp.ok) {
          const data = (await resp.json()) as { items: AdminFileItem[] };
          setServerFiles(data.items || []);
        }
      } finally {
        setLoadingServer(false);
      }
    },
    [authHeaders, isLocked, onLock]
  );

  const loadPayozaOrders = useCallback(async () => {
    if (isLocked) return;
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/admin/payoza-orders', { headers });
      if (resp.ok) {
        const data = (await resp.json()) as { items: PayozaOrderItem[] };
        setPayozaOrders(data.items || []);
      }
    } catch {
      /* ignore */
    }
  }, [authHeaders, isLocked]);

  const loadSettings = useCallback(async (force = false) => {
    if (isLocked) return;
    if (!force && settingsDirtyRef.current) return;
    setLoadingServer(true);
    setSettingsError(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/admin/settings', { headers });
      if (resp.status === 401 || resp.status === 403) {
        onLock();
        return;
      }
      if (resp.ok) {
        const data = (await resp.json()) as { payoza: PayozaSettingsPublic };
        if (!force && settingsDirtyRef.current) return;
        let websiteId = data.payoza.websiteId || '';
        let baseUrl = data.payoza.baseUrl || 'https://payoza.onrender.com';
        let instructionsEn = data.payoza.instructionsEn || '';

        if (!websiteId) {
          const fsSnap = await getDoc(doc(db, 'appSettings', 'payment')).catch(() => null);
          if (fsSnap && fsSnap.exists()) {
            const fsData = fsSnap.data() as {
              payozaWebsiteId?: string;
              payozaBaseUrl?: string;
              instructionsEn?: string;
            };
            if (fsData.payozaWebsiteId) websiteId = fsData.payozaWebsiteId;
            if (fsData.payozaBaseUrl) baseUrl = fsData.payozaBaseUrl;
            if (!instructionsEn && fsData.instructionsEn) instructionsEn = fsData.instructionsEn;
          }
        }

        setPayozaMeta({
          webhookSecretSet: Boolean(data.payoza.webhookSecretSet),
          apiKeySet: Boolean(data.payoza.apiKeySet),
          websiteId,
          baseUrl,
          webhookUrl: data.payoza.webhookUrl || '',
          instructionsEn,
        });
        setSecretInput('');
        setApiKeyInput('');
        settingsDirtyRef.current = false;
        setSettingsDirty(false);
      }
    } finally {
      setLoadingServer(false);
    }
  }, [authHeaders, isLocked, onLock]);

  const loadPlans = useCallback(async () => {
    if (isLocked) return;
    setLoadingServer(true);
    setPlansError(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/admin/plans', { headers });
      if (resp.status === 401 || resp.status === 403) {
        onLock();
        return;
      }
      if (resp.ok) {
        const data = (await resp.json()) as { plans?: StoragePlan[] };
        if (Array.isArray(data.plans) && data.plans.length > 0) {
          publishStoragePlans(data.plans);
          setDraftPlans(toPlanDrafts(data.plans));
          setPlansDirty(false);
        }
      }
    } finally {
      setLoadingServer(false);
    }
  }, [authHeaders, isLocked, onLock]);

  const loadAudit = useCallback(async () => {
    if (isLocked) return;
    setLoadingServer(true);
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/admin/audit', { headers });
      if (resp.status === 401 || resp.status === 403) {
        onLock();
        return;
      }
      if (resp.ok) {
        const data = (await resp.json()) as { items: AuditEntry[] };
        setAuditLogs(data.items || []);
      }
    } finally {
      setLoadingServer(false);
    }
  }, [authHeaders, isLocked, onLock]);

  const loadSupportTickets = useCallback(async () => {
    if (isLocked) return;
    setLoadingServer(true);
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/admin/support', { headers });
      if (resp.status === 401 || resp.status === 403) {
        onLock();
        return;
      }
      if (resp.ok) {
        const data = (await resp.json()) as { items?: SupportTicketItem[] };
        setSupportTickets(Array.isArray(data.items) ? data.items : []);
      }
    } finally {
      setLoadingServer(false);
    }
  }, [authHeaders, isLocked, onLock]);

  // Firestore realtime subscriptions strictly when unlocked
  useEffect(() => {
    if (isLocked) return;
    const unsubUsers = onSnapshot(
      query(collection(db, 'userProfiles'), limit(200)),
      (snap) => {
        setUsers(snap.docs.map((d) => d.data() as UserProfile));
      },
      () => setUsers([])
    );
    const unsubReqs = onSnapshot(
      query(collection(db, 'upgradeRequests'), limit(200)),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as UpgradeRequest)
          .sort((a, b) => {
            const ta = a.createdAt && typeof a.createdAt.toMillis === 'function' ? a.createdAt.toMillis() : 0;
            const tb = b.createdAt && typeof b.createdAt.toMillis === 'function' ? b.createdAt.toMillis() : 0;
            return tb - ta;
          });
        setRequests(list);
      },
      () => setRequests([])
    );
    return () => {
      unsubUsers();
      unsubReqs();
    };
  }, [isLocked]);

  // Probe open monitoring alert count once unlocked for the sidebar badge
  useEffect(() => {
    if (isLocked) return;
    let cancelled = false;
    void (async () => {
      try {
        const headers = await authHeaders();
        const resp = await fetch('/api/admin/monitoring/alerts?status=open', { headers });
        if (!resp.ok || cancelled) return;
        const json = (await resp.json()) as { counts?: { open?: number } };
        if (!cancelled && typeof json.counts?.open === 'number') {
          setOpenAlertsCount(json.counts.open);
        }
      } catch {
        // ignore badge probe errors
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authHeaders, isLocked]);

  useEffect(() => {
    if (isLocked) return;
    if (tab === 'overview') {
      void loadOverview();
      void loadSupportTickets();
    }
    if (tab === 'plans') void loadPlans();
    if (tab === 'payments') void loadPayozaOrders();
    if (tab === 'files') void loadFiles(fileSearch);
    if (tab === 'support') void loadSupportTickets();
    if (tab === 'settings') void loadSettings();
    if (tab === 'audit') void loadAudit();
  }, [
    fileSearch,
    isLocked,
    loadAudit,
    loadFiles,
    loadOverview,
    loadPayozaOrders,
    loadPlans,
    loadSettings,
    loadSupportTickets,
    tab,
  ]);

  // Keep server-backed tabs showing fresh data while they are open. Plans and
  // settings skip the refresh while there are unsaved edits.
  useAutoRefresh(() => {
    if (isLocked) return;
    if (tab === 'overview') {
      void loadOverview();
      void loadSupportTickets();
    } else if (tab === 'plans') {
      if (!plansDirty) void loadPlans();
    } else if (tab === 'payments') {
      void loadPayozaOrders();
    } else if (tab === 'files') {
      void loadFiles(fileSearch);
    } else if (tab === 'support') {
      void loadSupportTickets();
    } else if (tab === 'settings') {
      void loadSettings();
    } else if (tab === 'audit') {
      void loadAudit();
    }
  });

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcodeInput.trim()) return;
    setUnlocking(true);
    setUnlockError(null);
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/admin/unlock', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ passcode: passcodeInput }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        unlocked?: boolean;
        adminSessionToken?: string;
        error?: string;
      };
      if (!resp.ok || !data.adminSessionToken) {
        setUnlockError(t.adminUnlockError);
        return;
      }
      setPasscodeInput('');
      onUnlocked(data.adminSessionToken);
    } catch {
      setUnlockError(t.adminUnlockError);
    } finally {
      setUnlocking(false);
    }
  };

  const handleApproveRequest = async (req: UpgradeRequest) => {
    const plan = plans.find((p) => p.id === req.planId);
    if (!plan) return;
    setProcessingId(req.id);
    try {
      const adminNote = (actionNotes[req.id] || '').trim().slice(0, 500);
      await updateDoc(doc(db, 'userProfiles', req.ownerId), {
        quotaBytes: plan.quotaBytes,
        updatedAt: serverTimestamp(),
      });
      await fetch('/api/admin/user-quota', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({ uid: req.ownerId, quotaBytes: plan.quotaBytes }),
      }).catch(() => {});
      await updateDoc(doc(db, 'upgradeRequests', req.id), {
        status: 'approved',
        adminNote,
        reviewedBy: adminEmail,
        reviewedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await recordAudit(
        'request_approved',
        req.id,
        `Approved ${req.planId} (${formatBytes(plan.quotaBytes)}) for ${req.ownerEmail}`
      );
      onQuotaChanged?.();
      onToast(t.adminRequestApproved);
    } catch {
      onToast(t.toastErrorGeneric);
    } finally {
      setProcessingId(null);
    }
  };

  const handleRejectRequest = async (req: UpgradeRequest) => {
    setProcessingId(req.id);
    try {
      const adminNote = (actionNotes[req.id] || '').trim().slice(0, 500);
      await updateDoc(doc(db, 'upgradeRequests', req.id), {
        status: 'rejected',
        adminNote,
        reviewedBy: adminEmail,
        reviewedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await recordAudit(
        'request_rejected',
        req.id,
        `Rejected ${req.planId} for ${req.ownerEmail}${adminNote ? ` — ${adminNote}` : ''}`
      );
      onToast(t.adminRequestRejected);
    } catch {
      onToast(t.toastErrorGeneric);
    } finally {
      setProcessingId(null);
    }
  };

  const handleUpdateUserQuota = async (u: UserProfile, quotaBytes: number) => {
    const minBytes = 100 * 1024 * 1024;
    const maxBytes = 10 * 1024 * GB_BYTES;
    if (!Number.isFinite(quotaBytes) || quotaBytes < minBytes || quotaBytes > maxBytes) {
      onToast('Storage quota must be between 0.1 GB and 10,240 GB');
      return;
    }
    const roundedBytes = Math.floor(quotaBytes);
    setProcessingId(u.uid);
    try {
      await updateDoc(doc(db, 'userProfiles', u.uid), {
        quotaBytes: roundedBytes,
        updatedAt: serverTimestamp(),
      });
      await fetch('/api/admin/user-quota', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({ uid: u.uid, quotaBytes: roundedBytes }),
      }).catch(() => {});
      await recordAudit(
        'quota_updated',
        u.uid,
        `Set quota for ${u.email} to ${formatBytes(roundedBytes)}`
      );
      onQuotaChanged?.();
      onToast(t.adminQuotaUpdated);
    } catch {
      onToast(t.toastErrorGeneric);
    } finally {
      setProcessingId(null);
    }
  };

  const handleApplyCustomUserGb = async (u: UserProfile) => {
    const raw = (customGbInputs[u.uid] || '').trim();
    const gb = Number(raw);
    if (!raw || !Number.isFinite(gb) || gb < 0.1 || gb > 10240) {
      onToast('Enter a valid storage value between 0.1 GB and 10,240 GB');
      return;
    }
    await handleUpdateUserQuota(u, Math.round(gb * GB_BYTES));
    setCustomGbInputs((prev) => {
      const next = { ...prev };
      delete next[u.uid];
      return next;
    });
  };

  const updatePlanDraftField = (index: number, patch: Partial<PlanDraft>) => {
    setPlansDirty(true);
    setPlansError(null);
    setDraftPlans((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item))
    );
  };

  const handleAddPlanDraft = () => {
    if (draftPlans.length >= 12) {
      setPlansError('Maximum of 12 plans supported.');
      return;
    }
    const slug = `plan_${Date.now().toString(36).slice(-5)}`;
    const newPlan: PlanDraft = {
      id: slug,
      quotaBytes: 250 * GB_BYTES,
      quotaGbInput: '250',
      quotaLabelEn: '250 GB',
      nameEn: 'Plus',
      audienceEn: 'For growing workflows & teams',
      monthlyBdt: 299,
      yearlyMonthlyBdt: 239,
      monthlyUsd: 2.99,
      yearlyMonthlyUsd: 2.39,
      monthlyUsdInput: '2.99',
      yearlyUsdInput: '2.39',
      maxUploadBytes: 5 * GB_BYTES,
      maxUploadLabelEn: '5 GB',
      versionLimitEn: '30-day version history',
      sharingLabelEn: 'Passcode & expiry links',
      supportLabelEn: 'Email support',
      recommended: false,
      enabled: true,
      customQuotaLabel: false,
    };
    setPlansDirty(true);
    setPlansError(null);
    setDraftPlans((prev) => [...prev, newPlan]);
  };

  const handleDeletePlanDraft = (index: number) => {
    const target = draftPlans[index];
    if (!target || target.id === 'free') return;
    setPlansDirty(true);
    setPlansError(null);
    setDraftPlans((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSavePlans = async () => {
    setSavingPlans(true);
    setPlansError(null);
    try {
      const payloadPlans: StoragePlan[] = draftPlans.map((d) => {
        const gbNum = Number(d.quotaGbInput);
        const computedBytes = Math.round((Number.isFinite(gbNum) && gbNum > 0 ? gbNum : 1) * GB_BYTES);
        const isFree = d.id === 'free';
        const mUsd = isFree ? 0 : Math.max(0, Number(d.monthlyUsdInput) || 0);
        const yUsd = isFree ? 0 : Math.max(0, Number(d.yearlyUsdInput) || 0);
        return {
          id: d.id,
          quotaBytes: computedBytes,
          quotaLabelEn: d.quotaLabelEn.trim() || formatQuotaGbLabel(computedBytes),
          nameEn: d.nameEn.trim() || d.id,
          audienceEn: d.audienceEn.trim(),
          monthlyUsd: Number(mUsd.toFixed(2)),
          yearlyMonthlyUsd: Number(yUsd.toFixed(2)),
          monthlyBdt: Math.round(mUsd * 100),
          yearlyMonthlyBdt: Math.round(yUsd * 100),
          maxUploadBytes: parseMaxUploadBytes(
            d.maxUploadLabelEn,
            d.maxUploadBytes || 500 * 1024 * 1024
          ),
          maxUploadLabelEn: d.maxUploadLabelEn.trim() || '500 MB',
          versionLimitEn: d.versionLimitEn.trim() || 'Version history',
          sharingLabelEn: d.sharingLabelEn.trim() || 'Links & sharing',
          supportLabelEn: d.supportLabelEn.trim() || 'Standard support',
          recommended: Boolean(d.recommended),
          enabled: isFree ? true : d.enabled !== false,
        };
      });

      const headers = await authHeaders();
      const resp = await fetch('/api/admin/plans', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ plans: payloadPlans }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        plans?: StoragePlan[];
        error?: string;
      };
      if (!resp.ok || !Array.isArray(data.plans)) {
        setPlansError(data.error || t.toastErrorGeneric);
        return;
      }
      await setDoc(doc(db, 'publicConfig', 'pricing'), {
        plansJson: JSON.stringify(data.plans).slice(0, 64000),
        updatedBy: adminEmail.slice(0, 254),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
      publishStoragePlans(data.plans);
      setDraftPlans(toPlanDrafts(data.plans));
      setPlansDirty(false);
      onQuotaChanged?.();
      onToast('Storage quotas and pricing list saved');
    } catch {
      setPlansError(t.toastErrorGeneric);
    } finally {
      setSavingPlans(false);
    }
  };

  const handleResetPlans = async () => {
    setSavingPlans(true);
    setPlansError(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/admin/plans/reset', {
        method: 'POST',
        headers,
      });
      const data = (await resp.json().catch(() => ({}))) as {
        plans?: StoragePlan[];
        error?: string;
      };
      if (!resp.ok || !Array.isArray(data.plans)) {
        setPlansError(data.error || t.toastErrorGeneric);
        return;
      }
      await setDoc(doc(db, 'publicConfig', 'pricing'), {
        plansJson: JSON.stringify(data.plans).slice(0, 64000),
        updatedBy: adminEmail.slice(0, 254),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
      publishStoragePlans(data.plans);
      setDraftPlans(toPlanDrafts(data.plans));
      setPlansDirty(false);
      onQuotaChanged?.();
      onToast('Pricing list reset to defaults');
    } catch {
      setPlansError(t.toastErrorGeneric);
    } finally {
      setSavingPlans(false);
    }
  };

  const handleToggleSuspend = async (u: UserProfile) => {
    const nextSuspended = !u.isSuspended;
    setProcessingId(u.uid);
    try {
      await updateDoc(doc(db, 'userProfiles', u.uid), {
        isSuspended: nextSuspended,
        updatedAt: serverTimestamp(),
      });
      await recordAudit(
        nextSuspended ? 'user_suspended' : 'user_activated',
        u.uid,
        `${nextSuspended ? 'Suspended' : 'Activated'} ${u.email}`
      );
      onToast(t.adminStatusUpdated);
    } catch {
      onToast(t.toastErrorGeneric);
    } finally {
      setProcessingId(null);
    }
  };

  const handleDeleteUser = async (u: UserProfile) => {
    setDeletingUserId(u.uid);
    try {
      const headers = await authHeaders();
      const resp = await fetch(`/api/admin/users/${encodeURIComponent(u.uid)}/delete`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ email: u.email }),
      });
      if (resp.ok) {
        setUsers((prev) => prev.filter((x) => x.uid !== u.uid));
        setConfirmDeleteUserId(null);
        onToast(t.adminUserDeleted);
      } else {
        onToast(t.toastErrorGeneric);
      }
    } catch {
      onToast(t.toastErrorGeneric);
    } finally {
      setDeletingUserId(null);
    }
  };

  const handleDeleteFile = async (storageKey: string) => {
    setDeletingFileKey(storageKey);
    try {
      const headers = await authHeaders();
      const resp = await fetch(`/api/admin/files/${encodeURIComponent(storageKey)}`, {
        method: 'DELETE',
        headers,
      });
      if (resp.ok) {
        setServerFiles((prev) => prev.filter((f) => f.storageKey !== storageKey));
        setConfirmDeleteKey(null);
        onToast(t.adminFileDeleted);
      } else {
        onToast(t.toastErrorGeneric);
      }
    } catch {
      onToast(t.toastErrorGeneric);
    } finally {
      setDeletingFileKey(null);
    }
  };

  const handleSyncOrderQuota = async (order: PayozaOrderItem) => {
    setProcessingId(order.orderId);
    try {
      await updateDoc(doc(db, 'userProfiles', order.uid), {
        quotaBytes: order.quotaBytes,
        updatedAt: serverTimestamp(),
      });
      await recordAudit(
        'payoza_quota_synced',
        order.orderId,
        `Synced ${formatBytes(order.quotaBytes)} to ${order.email} profile`
      );
      onToast(t.adminSyncedToProfile);
    } catch {
      onToast(t.toastErrorGeneric);
    } finally {
      setProcessingId(null);
    }
  };

  const handleUpdateSupportTicket = async (
    ticket: SupportTicketItem,
    status: SupportTicketItem['status']
  ) => {
    setUpdatingTicketId(ticket.id);
    try {
      const headers = await authHeaders();
      const adminNote = (supportNotes[ticket.id] ?? ticket.adminNote ?? '').trim().slice(0, 500);
      const resp = await fetch(`/api/admin/support/${encodeURIComponent(ticket.id)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ status, adminNote }),
      });
      if (!resp.ok) {
        onToast(t.toastErrorGeneric);
        return;
      }
      const data = (await resp.json()) as { ticket?: SupportTicketItem };
      if (data.ticket) {
        setSupportTickets((prev) =>
          prev.map((item) => (item.id === ticket.id ? data.ticket! : item))
        );
      }
      onToast(`Support ticket marked as ${status.replace('_', ' ')}`);
    } catch {
      onToast(t.toastErrorGeneric);
    } finally {
      setUpdatingTicketId(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setSettingsError(null);
    try {
      const trimmedBaseRaw = payozaMeta.baseUrl.trim();
      const normalizedBaseUrl = !trimmedBaseRaw
        ? 'https://payoza.onrender.com'
        : /^https?:\/\//i.test(trimmedBaseRaw)
          ? trimmedBaseRaw
          : `https://${trimmedBaseRaw}`;

      const headers = await authHeaders();
      const bodyPayload: Record<string, unknown> = {
        payozaWebsiteId: payozaMeta.websiteId.trim(),
        payozaBaseUrl: normalizedBaseUrl,
        instructionsBn: '',
        instructionsEn: payozaMeta.instructionsEn.trim(),
      };
      if (secretInput.trim()) {
        bodyPayload.payozaWebhookSecret = secretInput.trim();
      }
      if (apiKeyInput.trim()) {
        bodyPayload.payozaApiKey = apiKeyInput.trim();
      }
      const resp = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify(bodyPayload),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        payoza?: PayozaSettingsPublic;
        error?: string;
      };
      if (!resp.ok || !data.payoza) {
        const errMsg = data.error || t.toastErrorGeneric;
        setSettingsError(errMsg);
        onToast(errMsg);
        return;
      }
      setPayozaMeta(data.payoza);
      setSecretInput('');
      setApiKeyInput('');
      settingsDirtyRef.current = false;
      setSettingsDirty(false);
      // Sync ONLY non-secret gateway identifiers to Firestore appSettings
      await setDoc(doc(db, 'appSettings', 'payment'), {
        payozaWebsiteId: data.payoza.websiteId.slice(0, 128),
        payozaBaseUrl: data.payoza.baseUrl.slice(0, 500),
        instructionsBn: '',
        instructionsEn: data.payoza.instructionsEn.slice(0, 600),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
      onToast(t.adminSettingsSaved);
      void loadOverview();
    } catch {
      setSettingsError(t.toastErrorGeneric);
      onToast(t.toastErrorGeneric);
    } finally {
      setSavingSettings(false);
    }
  };

  const resolvedWebhookDisplayUrl =
    payozaMeta.webhookUrl ||
    (typeof window !== 'undefined'
      ? `${window.location.origin}/api/payments/payoza/webhook`
      : '/api/payments/payoza/webhook');

  const handleCopyWebhookUrl = async () => {
    try {
      await navigator.clipboard.writeText(resolvedWebhookDisplayUrl);
      setCopiedWebhookUrl(true);
      onToast(t.toastLinkCopied);
      window.setTimeout(() => setCopiedWebhookUrl(false), 1800);
    } catch {
      onToast(t.toastErrorGeneric);
    }
  };

  const activeSdk = SDK_FILES.find((f) => f.id === sdkTab) || SDK_FILES[0];

  const handleCopySdk = async (file: SdkFile) => {
    try {
      await navigator.clipboard.writeText(file.content);
      setCopiedSdkId(file.id);
      onToast(t.toastLinkCopied);
      window.setTimeout(() => setCopiedSdkId((cur) => (cur === file.id ? null : cur)), 1800);
    } catch {
      onToast(t.toastErrorGeneric);
    }
  };

  const handleDownloadSdk = (file: SdkFile) => {
    try {
      const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onToast(`Downloaded ${file.fileName}`);
    } catch {
      onToast(t.toastErrorGeneric);
    }
  };

  const pendingCount = useMemo(
    () => requests.filter((r) => r.status === 'pending').length,
    [requests]
  );

  const filteredRequests = useMemo(() => {
    if (reqFilter === 'all') return requests;
    return requests.filter((r) => r.status === reqFilter);
  }, [reqFilter, requests]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.email.toLowerCase().includes(q) ||
        (u.displayName || '').toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q)
    );
  }, [userSearch, users]);

  const openSupportCount = useMemo(
    () => supportTickets.filter((tk) => tk.status !== 'resolved').length,
    [supportTickets]
  );

  const getPlanName = (planId: string) => {
    const found = plans.find((p) => p.id === planId);
    if (!found) return planId;
    return found.nameEn;
  };

  if (isLocked) {
    return (
      <div className="min-h-screen w-full flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B0F19] p-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-8 space-y-6 shadow-sm">
          <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <div className="text-center space-y-1.5">
            <h1 className="text-xl font-semibold text-slate-900 dark:text-white">
              {t.adminLockTitle}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {t.adminLockDesc}
            </p>
          </div>
          <form onSubmit={(e) => void handleUnlock(e)} className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.adminPasscodeLabel}
              </label>
              <input
                type="password"
                value={passcodeInput}
                onChange={(e) => {
                  setPasscodeInput(e.target.value);
                  setUnlockError(null);
                }}
                placeholder={t.adminPasscodePlaceholder}
                autoFocus
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>
            {unlockError && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{unlockError}</p>
            )}
            <button
              type="submit"
              disabled={unlocking || !passcodeInput.trim()}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-sm font-medium text-white cursor-pointer"
            >
              {unlocking ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
              <span>{t.adminUnlockBtn}</span>
            </button>
          </form>
          {onExitAdmin && (
            <button
              type="button"
              onClick={onExitAdmin}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Drive</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  const analyticsItems: { id: AdminTab; label: string; icon: typeof Activity }[] = [
    { id: 'usage_overview', label: 'Usage & Cost Monitoring', icon: BarChart3 },
    { id: 'r2', label: 'Cloudflare R2', icon: Cloud },
    { id: 'customers', label: 'Customer Cost', icon: Users },
    { id: 'drive', label: 'Cloud Drive', icon: HardDrive },
    { id: 's3_api', label: 'S3 API', icon: Terminal },
    { id: 'charts', label: 'Traffic & Charts', icon: LineChartIcon },
    { id: 'revenue', label: 'Revenue & Profit', icon: DollarSign },
  ];

  const opsItems: { id: AdminTab; label: string; icon: typeof Activity; badge?: number }[] = [
    { id: 'overview', label: 'System Status', icon: Activity },
    { id: 'plans', label: 'Plans & Pricing', icon: SlidersHorizontal },
    { id: 'payments', label: t.adminTabPayments, icon: CreditCard, badge: pendingCount > 0 ? pendingCount : undefined },
    { id: 'users', label: t.adminTabUsers, icon: Users },
    { id: 'files', label: t.adminTabFiles, icon: FileText },
    { id: 'support', label: 'Support', icon: LifeBuoy, badge: openSupportCount > 0 ? openSupportCount : undefined },
  ];

  const settingsItems: { id: AdminTab; label: string; icon: typeof Activity }[] = [
    { id: 'infra_pricing', label: 'Infrastructure Pricing', icon: ServerCog },
    { id: 'settings', label: 'Webhooks & Secrets', icon: Webhook },
    { id: 'sdk', label: 'SDK & Integration Kit', icon: FileCode2 },
    { id: 'audit', label: t.adminTabAudit, icon: ShieldCheck },
  ];

  const isAnalyticsActive = analyticsItems.some((item) => item.id === tab);

  const selectTab = (next: AdminTab) => {
    setTab(next);
    setMobileAdminMenuOpen(false);
  };

  const handleMonitoringAuthError = () => {
    if (passcodeRequired) onLock();
    else onExitAdmin?.();
  };

  const openSectionFromOverview = (section: string) => {
    if (
      section === 'r2' ||
      section === 'customers' ||
      section === 'drive' ||
      section === 's3_api' ||
      section === 'charts' ||
      section === 'revenue' ||
      section === 'alerts' ||
      section === 'infra_pricing'
    ) {
      selectTab(section);
    }
  };

  const isLegacyTab =
    tab === 'overview' ||
    tab === 'plans' ||
    tab === 'payments' ||
    tab === 'users' ||
    tab === 'files' ||
    tab === 'support' ||
    tab === 'settings' ||
    tab === 'audit';

  const currentTabTitle =
    [...analyticsItems, { id: 'alerts' as AdminTab, label: 'Alerts', icon: AlertTriangle }, ...opsItems, ...settingsItems].find(
      (i) => i.id === tab
    )?.label || t.adminTitle;

  return (
    <div className="h-screen w-full flex overflow-hidden bg-[#F8FAFC] dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100">
      {/* Mobile Sidebar Backdrop */}
      {mobileAdminMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/45 lg:hidden"
          onClick={() => setMobileAdminMenuOpen(false)}
        />
      )}

      {/* Dedicated Separate Admin Panel Sidebar */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-50 w-[264px] shrink-0 bg-white dark:bg-[#0D1321] border-r border-slate-200 dark:border-slate-800 flex flex-col transition-transform duration-200 ${
          mobileAdminMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Sidebar Header */}
        <div className="h-16 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-slate-900 dark:bg-blue-600 text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold tracking-tight text-slate-900 dark:text-white truncate">
                TeraDrive Admin
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Secure Console
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileAdminMenuOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Close admin sidebar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Groups */}
        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {/* Analytics Group (expandable) */}
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setAnalyticsExpanded((prev) => !prev)}
              className={`w-full flex items-center justify-between px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider rounded-md cursor-pointer ${
                isAnalyticsActive
                  ? 'text-blue-700 dark:text-blue-400'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <span>Analytics</span>
              {analyticsExpanded ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>
            {analyticsExpanded && (
              <div className="space-y-0.5 pl-1">
                {analyticsItems.map((item) => {
                  const Icon = item.icon;
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectTab(item.id)}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Alerts Item */}
          <div>
            <button
              type="button"
              onClick={() => selectTab('alerts')}
              className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                tab === 'alerts'
                  ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <AlertTriangle className={`w-4 h-4 shrink-0 ${openAlertsCount > 0 ? 'text-amber-500' : ''}`} />
                <span>Alerts</span>
              </span>
              {openAlertsCount > 0 && (
                <span className="text-[11px] font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                  {openAlertsCount}
                </span>
              )}
            </button>
          </div>

          {/* Operations Group */}
          <div className="space-y-1">
            <p className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Operations
            </p>
            <div className="space-y-0.5">
              {opsItems.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectTab(item.id)}
                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge !== undefined && (
                      <span className="text-[11px] font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Settings Group */}
          <div className="space-y-1">
            <p className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Settings
            </p>
            <div className="space-y-0.5">
              {settingsItems.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectTab(item.id)}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </nav>

        {/* Sidebar Footer */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0">
          <div className="px-2 py-1 text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {adminEmail}
          </div>
          <div className="flex items-center gap-1.5">
            {onExitAdmin && (
              <button
                type="button"
                onClick={onExitAdmin}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Drive</span>
              </button>
            )}
            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Toggle theme"
              >
                {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              </button>
            )}
          </div>
          {passcodeRequired && (
            <button
              type="button"
              onClick={onLock}
              className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{t.adminLockSession}</span>
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <header className="h-16 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileAdminMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Open admin menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-semibold tracking-tight text-slate-900 dark:text-white truncate">
                {currentTabTitle}
              </h1>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:block truncate">
                {isAnalyticsActive ? 'Analytics' : tab === 'alerts' ? 'Monitoring' : settingsItems.some((s) => s.id === tab) ? 'Settings' : 'Operations'} · Administrator Only
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isLegacyTab && (
              <button
                type="button"
                onClick={() => {
                  if (tab === 'overview') void loadOverview();
                  if (tab === 'plans') void loadPlans();
                  if (tab === 'payments') void loadPayozaOrders();
                  if (tab === 'files') void loadFiles(fileSearch);
                  if (tab === 'support') void loadSupportTickets();
                  if (tab === 'settings') void loadSettings(true);
                  if (tab === 'audit') void loadAudit();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingServer ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="max-w-7xl mx-auto space-y-6 pb-10">
            {/* ---- NEW ANALYTICS & MONITORING VIEWS ---- */}
            {tab === 'usage_overview' && (
              <UsageOverviewView
                authHeaders={authHeaders}
                dateFilter={dateFilter}
                onDateFilterChange={setDateFilter}
                onOpenSection={openSectionFromOverview}
                onAuthError={handleMonitoringAuthError}
              />
            )}
            {tab === 'r2' && (
              <R2MonitoringView
                authHeaders={authHeaders}
                dateFilter={dateFilter}
                onDateFilterChange={setDateFilter}
                onAuthError={handleMonitoringAuthError}
                onToast={onToast}
              />
            )}
            {tab === 'customers' && (
              <CustomerCostView
                authHeaders={authHeaders}
                dateFilter={dateFilter}
                onDateFilterChange={setDateFilter}
                onAuthError={handleMonitoringAuthError}
              />
            )}
            {tab === 'drive' && (
              <DriveMonitoringView
                authHeaders={authHeaders}
                dateFilter={dateFilter}
                onDateFilterChange={setDateFilter}
                onAuthError={handleMonitoringAuthError}
              />
            )}
            {tab === 's3_api' && (
              <S3ApiMonitoringView
                authHeaders={authHeaders}
                dateFilter={dateFilter}
                onDateFilterChange={setDateFilter}
                onAuthError={handleMonitoringAuthError}
              />
            )}
            {tab === 'charts' && (
              <TrafficChartsView
                authHeaders={authHeaders}
                dateFilter={dateFilter}
                onDateFilterChange={setDateFilter}
                onAuthError={handleMonitoringAuthError}
              />
            )}
            {tab === 'revenue' && (
              <RevenueProfitView
                authHeaders={authHeaders}
                dateFilter={dateFilter}
                onDateFilterChange={setDateFilter}
                onAuthError={handleMonitoringAuthError}
                onToast={onToast}
              />
            )}
            {tab === 'alerts' && (
              <AlertsView
                authHeaders={authHeaders}
                onAuthError={handleMonitoringAuthError}
                onAlertsCountChange={setOpenAlertsCount}
                onToast={onToast}
              />
            )}
            {tab === 'infra_pricing' && (
              <InfrastructurePricingView
                authHeaders={authHeaders}
                onAuthError={handleMonitoringAuthError}
                onToast={onToast}
              />
            )}

            {tab === 'sdk' && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <FileCode2 className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                        SDK &amp; Integration Kit
                      </h2>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Copy or download these files into your app so its users&apos; images, videos and
                      files are stored on TeraDrive. Source of truth: the <code>/sdk</code> folder.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCopySdk(activeSdk)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {copiedSdkId === activeSdk.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedSdkId === activeSdk.id ? t.copied : t.copyLink}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadSdk(activeSdk)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-xs font-semibold text-white cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download</span>
                    </button>
                  </div>
                </div>

                <div className="px-5 pt-3 flex flex-wrap gap-1.5">
                  {SDK_FILES.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setSdkTab(f.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                        sdkTab === f.id
                          ? 'bg-violet-50 dark:bg-violet-500/15 border-violet-300 dark:border-violet-700 text-violet-700 dark:text-violet-300'
                          : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <p className="px-5 pt-2 text-xs text-slate-500 dark:text-slate-400">{activeSdk.hint}</p>

                <div className="bg-slate-950 text-slate-100 p-4 overflow-auto max-h-[26rem] m-5 mt-3 rounded-lg">
                  <pre className="text-xs font-mono leading-relaxed">{activeSdk.content}</pre>
                </div>
              </div>
            )}

      {/* ---- TAB: OVERVIEW ---- */}
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">{t.adminTotalUsers}</p>
              <p className="text-2xl font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
                {users.length}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">{t.adminPendingRequests}</p>
              <p className="text-2xl font-semibold text-amber-600 dark:text-amber-400 mt-1 tabular-nums">
                {pendingCount}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">{t.adminTotalStorage}</p>
              <p className="text-2xl font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
                {formatBytes(overview?.stats.totalBytes || 0)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">{t.adminTotalFiles}</p>
              <p className="text-2xl font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
                {overview?.stats.totalFiles ?? 0}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                R2: {overview?.stats.r2Files ?? 0} · Local: {overview?.stats.localFiles ?? 0}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">{t.adminActiveShares}</p>
              <p className="text-2xl font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
                {(overview?.stats.activeFileShares ?? 0) + (overview?.stats.activeFolderShares ?? 0)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">{t.adminStorageBackend}</p>
              <p className="text-2xl font-semibold text-slate-900 dark:text-white mt-1 flex items-center gap-2">
                <Database className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                <span>{overview?.storageBackend === 'r2' ? 'Cloudflare R2' : 'Local Disk'}</span>
              </p>
            </div>
          </div>

          {/* Integration status */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                {t.adminSetupStatusTitle}
              </h2>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
              {[
                {
                  label: t.adminR2Label,
                  ok: Boolean(overview?.r2.enabled),
                  detail: overview?.r2.enabled
                    ? `${overview.r2.bucketName} (${overview.r2.accountIdMasked})`
                    : 'R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME',
                },
                {
                  label: t.adminPayozaLabel,
                  ok: Boolean(overview?.payozaConfigured),
                  detail: overview?.payozaConfigured
                    ? `${overview.payozaWebsiteId} · ${overview.payozaBaseUrl}`
                    : 'Set PAYOZA_WEBSITE_ID & PAYOZA_BASE_URL in Webhooks & Secrets',
                },
                {
                  label: t.adminPayozaWebhookLabel,
                  ok: Boolean(overview?.payozaWebhookSecretSet),
                  detail: overview?.payozaWebhookSecretSet
                    ? `HMAC-SHA256 verification active (${overview.stats.payozaPaidOrders} paid)`
                    : 'Set PAYOZA_WEBHOOK_SECRET in Webhooks & Secrets',
                },
                {
                  label: t.adminPasscodeStatusLabel,
                  ok: Boolean(overview?.passcodeConfigured),
                  detail: overview?.passcodeConfigured ? '2FA active' : 'ADMIN_PASSCODE (optional)',
                },
              ].map((row, idx) => (
                <div key={row.label} className="px-5 py-3.5 flex items-center justify-between gap-4">
                  <div className="min-w-0 flex items-center gap-3">
                    {(idx === 1 || idx === 2) && (
                      <span className="inline-flex items-center rounded-md bg-white px-2 py-0.5 border border-slate-200 shrink-0">
                        <img
                          src={PAYOZA_LOGO_URL}
                          alt="Payoza"
                          className="h-4 w-auto object-contain"
                        />
                      </span>
                    )}
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 dark:text-white">{row.label}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate mt-0.5">
                        {row.detail}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-medium shrink-0 ${
                      row.ok
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {row.ok ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                    <span>{row.ok ? t.adminConfigured : t.adminNotConfigured}</span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ---- TAB: PLANS & PRICING EDITOR ---- */}
      {tab === 'plans' && (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Storage Quotas &amp; Pricing List
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Changes apply immediately across Landing Page, Plans &amp; Pricing, Free Starter quota, and Payoza checkout.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={savingPlans || draftPlans.length >= 12}
                onClick={handleAddPlanDraft}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Plan</span>
              </button>
              <button
                type="button"
                disabled={savingPlans}
                onClick={() => void handleResetPlans()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Defaults</span>
              </button>
              <button
                type="button"
                disabled={savingPlans}
                onClick={() => void handleSavePlans()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white cursor-pointer"
              >
                {savingPlans ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>{plansDirty ? 'Save Pricing List *' : 'Save Pricing List'}</span>
              </button>
            </div>
          </div>

          {plansError && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/30 px-4 py-3 text-xs font-medium text-rose-700 dark:text-rose-300">
              {plansError}
            </div>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            {draftPlans.map((plan, index) => {
              const isFree = plan.id === 'free';
              const gbNum = Number(plan.quotaGbInput);
              const previewBytes =
                Number.isFinite(gbNum) && gbNum > 0 ? Math.round(gbNum * GB_BYTES) : plan.quotaBytes;
              const yearlyTotal = (Number(plan.yearlyUsdInput) || 0) * 12;

              return (
                <div
                  key={plan.id}
                  className={`rounded-xl border bg-white dark:bg-[#0D1321] p-5 space-y-4 ${
                    plan.recommended
                      ? 'border-blue-500/60 dark:border-blue-500/50'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  {/* Card Top Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="text"
                        value={plan.nameEn}
                        maxLength={40}
                        onChange={(e) => updatePlanDraftField(index, { nameEn: e.target.value })}
                        placeholder="Plan Name"
                        className="w-36 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      />
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {plan.id}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setPlansDirty(true);
                          setDraftPlans((prev) =>
                            prev.map((p, i) => ({
                              ...p,
                              recommended: i === index ? !p.recommended : false,
                            }))
                          );
                        }}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer ${
                          plan.recommended
                            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Star className="w-3 h-3" />
                        <span>Recommended</span>
                      </button>

                      {!isFree && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              updatePlanDraftField(index, { enabled: plan.enabled === false })
                            }
                            className={`px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer ${
                              plan.enabled !== false
                                ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                                : 'border-slate-200 dark:border-slate-700 text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                            }`}
                          >
                            {plan.enabled !== false ? 'Visible' : 'Hidden'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeletePlanDraft(index)}
                            title="Delete plan"
                            className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-800/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Storage & Pricing Inputs */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Storage (GB)
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0.1"
                        max="10240"
                        value={plan.quotaGbInput}
                        onChange={(e) => {
                          const valStr = e.target.value;
                          const num = Number(valStr);
                          const patch: Partial<PlanDraft> = { quotaGbInput: valStr };
                          if (Number.isFinite(num) && num >= 0.1 && num <= 10240) {
                            const bytes = Math.round(num * GB_BYTES);
                            patch.quotaBytes = bytes;
                            if (!plan.customQuotaLabel) {
                              patch.quotaLabelEn = formatQuotaGbLabel(bytes);
                            }
                          }
                          updatePlanDraftField(index, patch);
                        }}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      />
                      <span className="block text-[10px] text-slate-400 tabular-nums">
                        = {formatQuotaGbLabel(previewBytes)}
                      </span>
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Quota Label
                      </label>
                      <input
                        type="text"
                        value={plan.quotaLabelEn}
                        maxLength={24}
                        onChange={(e) =>
                          updatePlanDraftField(index, {
                            quotaLabelEn: e.target.value,
                            customQuotaLabel: true,
                          })
                        }
                        placeholder="e.g. 500 GB"
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Monthly ($ USD)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max="10000"
                        disabled={isFree}
                        value={isFree ? '0' : plan.monthlyUsdInput}
                        onChange={(e) =>
                          updatePlanDraftField(index, { monthlyUsdInput: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Yearly ($/mo USD)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max="10000"
                        disabled={isFree}
                        value={isFree ? '0' : plan.yearlyUsdInput}
                        onChange={(e) =>
                          updatePlanDraftField(index, { yearlyUsdInput: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:bg-slate-100 dark:disabled:bg-slate-800/50 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      />
                      {!isFree && (
                        <span className="block text-[10px] text-slate-400 tabular-nums">
                          ${yearlyTotal.toFixed(2)}/yr
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Audience & Limits */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div className="space-y-1 sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Tagline / Audience
                      </label>
                      <input
                        type="text"
                        value={plan.audienceEn}
                        maxLength={80}
                        onChange={(e) => updatePlanDraftField(index, { audienceEn: e.target.value })}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Max Upload Limit
                      </label>
                      <input
                        type="text"
                        value={plan.maxUploadLabelEn}
                        maxLength={40}
                        onChange={(e) =>
                          updatePlanDraftField(index, { maxUploadLabelEn: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Version History
                      </label>
                      <input
                        type="text"
                        value={plan.versionLimitEn}
                        maxLength={40}
                        onChange={(e) =>
                          updatePlanDraftField(index, { versionLimitEn: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Sharing Features
                      </label>
                      <input
                        type="text"
                        value={plan.sharingLabelEn}
                        maxLength={50}
                        onChange={(e) =>
                          updatePlanDraftField(index, { sharingLabelEn: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Support Level
                      </label>
                      <input
                        type="text"
                        value={plan.supportLabelEn}
                        maxLength={40}
                        onChange={(e) =>
                          updatePlanDraftField(index, { supportLabelEn: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ---- TAB: PAYMENTS & PAYOZA ORDERS ---- */}
      {tab === 'payments' && (
        <div className="space-y-6">
          {/* Payoza Automated Checkout Orders */}
          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2.5">
              <span className="inline-flex items-center rounded-md bg-white px-2 py-0.5 border border-slate-200">
                <img
                  src={PAYOZA_LOGO_URL}
                  alt="Payoza"
                  className="h-4 w-auto object-contain"
                />
              </span>
              <span>{t.payozaVerifiedOrdersTitle}</span>
            </h2>
            {payozaOrders.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                {t.payozaNoOrdersYet}
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321]">
                <table className="w-full text-sm text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4 font-medium">{t.payozaOrderLabel}</th>
                      <th className="py-3 px-4 font-medium">User</th>
                      <th className="py-3 px-4 font-medium">{t.planSelectedLabel}</th>
                      <th className="py-3 px-4 font-medium">{t.totalPayableLabel}</th>
                      <th className="py-3 px-4 font-medium">{t.shareStatusLabel}</th>
                      <th className="py-3 px-4 font-medium text-right">{t.colActions}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                    {payozaOrders.map((order) => (
                      <tr key={order.orderId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-3 px-4 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {order.orderId}
                          {order.transactionId && (
                            <p className="text-[11px] text-slate-400">Trx: {order.transactionId}</p>
                          )}
                        </td>
                        <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                          {order.email}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap font-medium text-slate-900 dark:text-white">
                          {getPlanName(order.planId)} ({formatBytes(order.quotaBytes)})
                        </td>
                        <td className="py-3 px-4 tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-300">
                          ${order.amountUsd.toFixed(2)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap font-medium">
                          <span
                            className={
                              order.status === 'paid'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : order.status === 'failed'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-amber-600 dark:text-amber-400'
                            }
                          >
                            {order.status.toUpperCase()}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {order.status === 'paid' && (
                            <button
                              type="button"
                              disabled={processingId === order.orderId}
                              onClick={() => void handleSyncOrderQuota(order)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                            >
                              {processingId === order.orderId && (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              )}
                              <span>{t.adminSyncProfileBtn}</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Historical Upgrade Requests (shown only if entries exist) */}
          {requests.length > 0 && (
            <div className="space-y-4 pt-2 border-t border-slate-200/80 dark:border-slate-800">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {t.myRequestsTitle}
                </h3>
                <div className="flex items-center gap-2 flex-wrap">
                  {(['pending', 'approved', 'rejected', 'all'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setReqFilter(f)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                        reqFilter === f
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {f === 'pending'
                        ? t.statusPending
                        : f === 'approved'
                          ? t.statusApproved
                          : f === 'rejected'
                            ? t.statusRejected
                            : t.adminFilterAll}
                    </button>
                  ))}
                </div>
              </div>

              {filteredRequests.length === 0 ? (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  {t.adminNoPendingRequests}
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredRequests.map((req) => (
                    <div
                      key={req.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5 space-y-3"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold text-slate-900 dark:text-white">
                              {req.ownerName} ({req.ownerEmail})
                            </span>
                            <span
                              className={`text-xs font-medium ${
                                req.status === 'approved'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : req.status === 'rejected'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-amber-600 dark:text-amber-400'
                              }`}
                            >
                              {req.status === 'approved'
                                ? t.statusApproved
                                : req.status === 'rejected'
                                  ? t.statusRejected
                                  : t.statusPending}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                            {getPlanName(req.planId)} · {req.billingCycle === 'yearly' ? t.yearly : t.monthly} ·{' '}
                            <span className="uppercase font-medium">{req.paymentMethod}</span> · $
                            {req.amountUsd.toFixed(2)}
                          </p>
                          <div className="flex flex-wrap gap-3 text-xs text-slate-500 dark:text-slate-400">
                            {req.payozaOrderId && (
                              <span className="font-mono text-slate-700 dark:text-slate-200">
                                Order: {req.payozaOrderId}
                              </span>
                            )}
                            {req.note && <span>{req.note}</span>}
                            <span className="tabular-nums">{formatDate(req.createdAt, lang)}</span>
                          </div>
                        </div>

                        {req.status === 'pending' && (
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={processingId === req.id}
                              onClick={() => void handleApproveRequest(req)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white cursor-pointer"
                            >
                              {processingId === req.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Check className="w-3.5 h-3.5" />
                              )}
                              <span>{t.adminApproveBtn}</span>
                            </button>
                            <button
                              type="button"
                              disabled={processingId === req.id}
                              onClick={() => void handleRejectRequest(req)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-rose-200 dark:border-rose-800/70 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 disabled:opacity-50 cursor-pointer"
                            >
                              <span>{t.adminRejectBtn}</span>
                            </button>
                          </div>
                        )}
                      </div>

                      {req.status === 'pending' && (
                        <input
                          type="text"
                          value={actionNotes[req.id] || ''}
                          onChange={(e) =>
                            setActionNotes((prev) => ({ ...prev, [req.id]: e.target.value }))
                          }
                          maxLength={500}
                          placeholder={t.adminActionNotePlaceholder}
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                        />
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ---- TAB: USERS & QUOTAS ---- */}
      {tab === 'users' && (
        <div className="space-y-4">
          <div className="relative max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              placeholder={t.adminSearchUsers}
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </div>

          {filteredUsers.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-10 text-center text-sm text-slate-500">
              {t.adminNoUsers}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321]">
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4 font-medium">User</th>
                    <th className="py-3 px-4 font-medium">{t.storageUsed}</th>
                    <th className="py-3 px-4 font-medium">{t.colStorageQuota}</th>
                    <th className="py-3 px-4 font-medium">{t.shareStatusLabel}</th>
                    <th className="py-3 px-4 font-medium text-right">{t.colActions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs sm:text-sm">
                  {filteredUsers.map((u) => (
                    <tr key={u.uid} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900 dark:text-white">{u.displayName}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">{u.email}</p>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {formatBytes(u.usedBytes || 0)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={u.quotaBytes}
                            disabled={processingId === u.uid}
                            onChange={(e) => void handleUpdateUserQuota(u, Number(e.target.value))}
                            className="text-xs font-medium px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 cursor-pointer"
                          >
                            {!plans.some((p) => p.quotaBytes === u.quotaBytes) && (
                              <option value={u.quotaBytes}>
                                Custom ({formatBytes(u.quotaBytes)})
                              </option>
                            )}
                            {plans.map((p) => (
                              <option key={p.id} value={p.quotaBytes}>
                                {`${p.nameEn} (${p.quotaLabelEn})`}
                              </option>
                            ))}
                          </select>
                          <div className="inline-flex items-center gap-1">
                            <input
                              type="number"
                              step="any"
                              min="0.1"
                              max="10240"
                              value={
                                customGbInputs[u.uid] ??
                                String(Number((u.quotaBytes / GB_BYTES).toFixed(2)))
                              }
                              onChange={(e) =>
                                setCustomGbInputs((prev) => ({
                                  ...prev,
                                  [u.uid]: e.target.value,
                                }))
                              }
                              className="w-20 px-2 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                              aria-label="Custom storage GB"
                            />
                            <span className="text-[11px] text-slate-400">GB</span>
                            <button
                              type="button"
                              disabled={processingId === u.uid}
                              onClick={() => void handleApplyCustomUserGb(u)}
                              className="px-2 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
                            >
                              Set
                            </button>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-xs font-medium">
                        <span className={u.isSuspended ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}>
                          {u.isSuspended ? t.adminSuspendedTag : t.adminActiveTag}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {u.email !== adminEmail && (
                          <div className="inline-flex items-center gap-2">
                            {confirmDeleteUserId === u.uid ? (
                              <>
                                <button
                                  type="button"
                                  disabled={deletingUserId === u.uid}
                                  onClick={() => void handleDeleteUser(u)}
                                  className="text-xs font-medium px-2.5 py-1.5 rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                                >
                                  {deletingUserId === u.uid ? '...' : t.confirm}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteUserId(null)}
                                  className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                                >
                                  {t.cancel}
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  disabled={processingId === u.uid}
                                  onClick={() => void handleToggleSuspend(u)}
                                  className={`text-xs font-medium px-3 py-1.5 rounded-lg border cursor-pointer disabled:opacity-50 ${
                                    u.isSuspended
                                      ? 'border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10'
                                      : 'border-rose-200 dark:border-rose-800/70 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10'
                                  }`}
                                >
                                  {u.isSuspended ? t.adminActivateBtn : t.adminSuspendBtn}
                                </button>
                                <button
                                  type="button"
                                  disabled={processingId === u.uid || deletingUserId === u.uid}
                                  onClick={() => setConfirmDeleteUserId(u.uid)}
                                  title={t.adminDeleteUserConfirm}
                                  className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800/70 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 disabled:opacity-50 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>{t.adminDeleteUserBtn}</span>
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ---- TAB: FILES & MODERATION ---- */}
      {tab === 'files' && (
        <div className="space-y-4">
          <div className="relative max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={fileSearch}
              onChange={(e) => setFileSearch(e.target.value)}
              placeholder={t.adminSearchFiles}
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </div>

          {serverFiles.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-10 text-center text-sm text-slate-500">
              {t.adminNoFiles}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321]">
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4 font-medium">{t.colName}</th>
                    <th className="py-3 px-4 font-medium">{t.adminStorageBackend}</th>
                    <th className="py-3 px-4 font-medium text-right">{t.colSize}</th>
                    <th className="py-3 px-4 font-medium">{t.colModified}</th>
                    <th className="py-3 px-4 font-medium text-right">{t.colActions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs sm:text-sm">
                  {serverFiles.map((f) => (
                    <tr key={f.storageKey} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-3 px-4 min-w-0">
                        <p className="font-medium text-slate-900 dark:text-white truncate max-w-[260px]">
                          {f.originalName}
                        </p>
                        <p className="text-xs font-mono text-slate-400 truncate max-w-[260px]">
                          {f.ownerId}
                        </p>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-xs font-medium text-slate-700 dark:text-slate-300">
                        <span className="inline-flex items-center gap-1.5">
                          <HardDrive className="w-3.5 h-3.5 text-slate-400" />
                          <span>{f.storageBackend === 'r2' ? 'R2' : 'Local'}</span>
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {formatBytes(f.sizeBytes)}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                        {formatDate(f.createdAt, lang)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {confirmDeleteKey === f.storageKey ? (
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              disabled={deletingFileKey === f.storageKey}
                              onClick={() => void handleDeleteFile(f.storageKey)}
                              className="text-xs font-medium px-2.5 py-1 rounded bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                            >
                              {deletingFileKey === f.storageKey ? '...' : t.confirm}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteKey(null)}
                              className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                            >
                              {t.cancel}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteKey(f.storageKey)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                            title={t.adminDeleteFileConfirm}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>{t.deleteForever}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ---- TAB: WEBHOOKS & ENVIRONMENT SECRETS (Exact Payoza Reference Layout) ---- */}
      {tab === 'settings' && (
        <div className="max-w-4xl space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                Webhooks &amp; Environment Secrets
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                Configure Payoza webhook endpoints, signing secrets, and API credentials securely from the admin panel without modifying server environment files.
              </p>
            </div>
            <div className="inline-flex items-center rounded-xl bg-white px-3 py-1.5 border border-slate-200 shadow-xs shrink-0">
              <img
                src={PAYOZA_LOGO_URL}
                alt="Payoza"
                className="h-7 w-auto object-contain"
              />
            </div>
          </div>

          {/* Card 1: Payoza Webhook Endpoint URL */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Globe className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Payoza Webhook Endpoint URL
                </h3>
              </div>
              <span
                className={`inline-flex items-center px-3 py-1 rounded-md border text-xs font-medium whitespace-nowrap ${
                  payozaMeta.webhookSecretSet
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-700/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-300'
                }`}
              >
                {payozaMeta.webhookSecretSet
                  ? 'Webhook Secret Configured'
                  : 'Webhook Secret Not Set'}
              </span>
            </div>

            <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
              Copy this exact webhook URL and paste it into your Payoza Merchant Dashboard webhook settings for automatic payment activation.
            </p>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <input
                type="text"
                readOnly
                value={resolvedWebhookDisplayUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/70 px-4 py-3 text-sm font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
              <button
                type="button"
                onClick={() => void handleCopyWebhookUrl()}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-950 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 px-5 py-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedWebhookUrl ? (
                  <Check className="w-4 h-4" />
                ) : (
                  <Copy className="w-4 h-4" />
                )}
                <span>{copiedWebhookUrl ? t.copied : 'Copy URL'}</span>
              </button>
            </div>
          </div>

          {/* Card 2: Payoza Integration Secrets & Credentials */}
          <form
            onSubmit={(e) => void handleSaveSettings(e)}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-6 space-y-6"
          >
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Payoza Integration Secrets &amp; Credentials
                </h3>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                  Paste your Payoza webhook signing secret and website identifiers below
                </p>
              </div>
            </div>

            <div className="space-y-5">
              {/* PAYOZA_WEBHOOK_SECRET */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                    PAYOZA_WEBHOOK_SECRET
                  </label>
                  {payozaMeta.webhookSecretSet && (
                    <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                      Configured (leave blank to keep)
                    </span>
                  )}
                </div>
                <div className="relative">
                  <input
                    type={showWebhookSecret ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={secretInput}
                    onChange={(e) => setSecretInput(e.target.value)}
                    placeholder={payozaMeta.webhookSecretSet ? '••••••••••••••••••••' : 'whsec_...'}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-4 pr-11 py-3 text-sm font-mono text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                  <button
                    type="button"
                    onClick={() => setShowWebhookSecret((prev) => !prev)}
                    aria-label={showWebhookSecret ? 'Hide secret' : 'Show secret'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    {showWebhookSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* PAYOZA_API_KEY */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                    PAYOZA_API_KEY
                  </label>
                  {payozaMeta.apiKeySet && (
                    <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                      Configured (leave blank to keep)
                    </span>
                  )}
                </div>
                <div className="relative">
                  <input
                    type={showApiKey ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    placeholder={payozaMeta.apiKeySet ? '••••••••••••••••••••' : 'pk_live_... or api_key'}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-4 pr-11 py-3 text-sm font-mono text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                  <button
                    type="button"
                    onClick={() => setShowApiKey((prev) => !prev)}
                    aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    {showApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Sent server-side as the{' '}
                  <code className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-mono text-[11px]">
                    X-Payoza-Key
                  </code>{' '}
                  header. Only required if this Payoza website has{' '}
                  <code className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-mono text-[11px]">
                    requireApiKey
                  </code>{' '}
                  enabled. Never exposed to the browser.
                </p>
              </div>

              {/* 2-Column Row: PAYOZA_WEBSITE_ID & PAYOZA_BASE_URL */}
              <div className="grid sm:grid-cols-2 gap-5">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                    PAYOZA_WEBSITE_ID
                  </label>
                  <input
                    type="text"
                    value={payozaMeta.websiteId}
                    onChange={(e) => {
                      settingsDirtyRef.current = true;
                      setSettingsDirty(true);
                      setSettingsError(null);
                      setPayozaMeta((prev) => ({ ...prev, websiteId: e.target.value }));
                    }}
                    placeholder="site_route"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-3 text-sm font-mono text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    The Website ID created in your Payoza Dashboard (under Websites).
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                    PAYOZA_BASE_URL (API Gateway)
                  </label>
                  <input
                    type="text"
                    value={payozaMeta.baseUrl}
                    onChange={(e) => {
                      settingsDirtyRef.current = true;
                      setSettingsDirty(true);
                      setSettingsError(null);
                      setPayozaMeta((prev) => ({ ...prev, baseUrl: e.target.value }));
                    }}
                    placeholder="https://payoza.onrender.com"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-3 text-sm font-mono text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    URL where Payoza&apos;s Node.js API backend is hosted (must respond to{' '}
                    <code className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-mono text-[11px]">
                      /api/v1/checkout/requests
                    </code>
                    ).
                  </p>
                </div>
              </div>
            </div>

            {settingsError && (
              <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                {settingsError}
              </p>
            )}

            <div className="pt-5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {payozaMeta.websiteId.trim()
                  ? settingsDirty
                    ? 'Unsaved changes — click Save to apply.'
                    : `Active Website ID: ${payozaMeta.websiteId.trim()}`
                  : 'Enter PAYOZA_WEBSITE_ID and click Save to enable Payoza checkout.'}
              </span>
              <button
                type="submit"
                disabled={savingSettings}
                className="inline-flex items-center gap-2 px-6 py-2.5 text-sm font-medium rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white transition-colors cursor-pointer"
              >
                {savingSettings && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Save Environment Settings</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ---- TAB: AUDIT LOG ---- */}
      {tab === 'audit' && (
        <div className="space-y-4">
          {auditLogs.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-10 text-center text-sm text-slate-500">
              {t.adminNoAudit}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321]">
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4 font-medium">{t.colModified}</th>
                    <th className="py-3 px-4 font-medium">Admin</th>
                    <th className="py-3 px-4 font-medium">Action</th>
                    <th className="py-3 px-4 font-medium">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                  {auditLogs.map((entry) => (
                    <tr key={entry.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-3 px-4 text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {formatDate(entry.createdAt || entry.timestamp, lang)}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {entry.adminEmail}
                      </td>
                      <td className="py-3 px-4 font-mono font-medium text-blue-700 dark:text-blue-400 whitespace-nowrap">
                        {entry.action}
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                        {entry.details}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ---- TAB: SUPPORT TICKETS ---- */}
      {tab === 'support' && (
        <div className="space-y-4">
          {supportTickets.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No support tickets or abuse reports submitted yet.
            </div>
          ) : (
            <div className="space-y-3">
              {supportTickets.map((ticket) => (
                <div
                  key={ticket.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-mono uppercase px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                          {ticket.category}
                        </span>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                          {ticket.subject}
                        </h3>
                        <span
                          className={`text-xs font-medium ${
                            ticket.status === 'resolved'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : ticket.status === 'in_progress'
                                ? 'text-blue-600 dark:text-blue-400'
                                : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {ticket.status === 'in_progress'
                            ? 'In Progress'
                            : ticket.status === 'resolved'
                              ? 'Resolved'
                              : 'Open'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        From <span className="font-medium text-slate-700 dark:text-slate-300">{ticket.name}</span> ({ticket.email}) · {formatDate(ticket.createdAt, lang)}
                      </p>
                      <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 pt-1 whitespace-pre-wrap">
                        {ticket.message}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={updatingTicketId === ticket.id || ticket.status === 'in_progress'}
                        onClick={() => void handleUpdateSupportTicket(ticket, 'in_progress')}
                        className="px-3 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800/70 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/30 disabled:opacity-50 cursor-pointer"
                      >
                        In Progress
                      </button>
                      <button
                        type="button"
                        disabled={updatingTicketId === ticket.id || ticket.status === 'resolved'}
                        onClick={() => void handleUpdateSupportTicket(ticket, 'resolved')}
                        className="px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 cursor-pointer"
                      >
                        Resolve
                      </button>
                      {ticket.status !== 'open' && (
                        <button
                          type="button"
                          disabled={updatingTicketId === ticket.id}
                          onClick={() => void handleUpdateSupportTicket(ticket, 'open')}
                          className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                        >
                          Reopen
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={supportNotes[ticket.id] ?? ticket.adminNote ?? ''}
                      onChange={(e) =>
                        setSupportNotes((prev) => ({ ...prev, [ticket.id]: e.target.value }))
                      }
                      maxLength={500}
                      placeholder="Internal resolution note..."
                      className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
          </div>
        </main>
      </div>
    </div>
  );
}

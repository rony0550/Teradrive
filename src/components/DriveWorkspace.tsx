import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppUser as User } from '../lib/types';
import {
  collection,
  db,
  deleteDoc,
  deleteField,
  doc,
  getAuthToken,
  handleFirestoreError,
  limit,
  onSnapshot,
  OperationType,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from '../lib/db';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Check,
  CheckSquare,
  ChevronRight,
  Clock,
  Code2,
  Copy,
  CreditCard,
  Download,
  Edit3,
  Eye,
  FolderArchive,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderUp,
  Gauge,
  Grid,
  HardDrive,
  Home,
  Info,
  LifeBuoy,
  Link2,
  List,
  LogOut,
  Menu,
  Minus,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PieChart,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Share2,
  ShieldCheck,
  Square,
  Star,
  Sun,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type {
  Collaborator,
  FileCategory,
  FileItem,
  FolderColor,
  FolderItem,
  FolderShare,
  Language,
  NavSection,
  ShareLink,
  SortDir,
  SortField,
  ThemeMode,
  UpgradeRequest,
  UploadTask,
  UserProfile,
  ViewMode,
} from '../lib/types';
import {
  formatBytes,
  formatShortDate,
  generateSafeId,
  getCategoryBarColor,
} from '../lib/types';
import { detectPlanFromQuota, FREE_QUOTA_BYTES } from '../lib/plans';
import { useStoragePlans } from '../lib/useStoragePlans';
import { getCategoryLabel, type Translations } from '../lib/i18n';
import { CategoryIconBadge, FolderIconBadge } from './FileIcon';
import {
  ConfirmDialog,
  MoveDialog,
  NewFolderDialog,
  RemoteUploadDialog,
  RenameDialog,
} from './Dialogs';
import { FilePreviewModal } from './FilePreviewModal';
import { ShareModal } from './ShareModal';
import { FolderShareModal } from './FolderShareModal';
import { FileInspector } from './FileInspector';
import { TransferDrawer } from './TransferDrawer';
import {
  PricingView,
  type PaidPayozaOrder,
  type SubscriptionSummary,
} from './PricingView';
import { AdminPanel } from './AdminPanel';
import { DeveloperApiView } from './DeveloperApiView';
import { UsageBillingView } from './UsageBillingView';
import { SettingsView } from './SettingsView';

interface DriveWorkspaceProps {
  user: User;
  profile: UserProfile | null;
  t: Translations;
  lang: Language;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onSignOut: () => void;
  onNavigate?: (path: string) => void;
  initialNav?: NavSection;
}

const CATEGORIES: FileCategory[] = ['image', 'video', 'audio', 'document', 'code', 'archive', 'other'];

interface ApiDriveFile {
  id: string;
  name: string;
  mimeType: string;
  category: FileCategory;
  sizeBytes: number;
  createdAt: string;
}

export function DriveWorkspace({
  user,
  profile,
  t,
  lang,
  theme,
  onToggleTheme,
  onSignOut,
  onNavigate,
  initialNav,
}: DriveWorkspaceProps) {
  const [nav, setNav] = useState<NavSection>(initialNav === 'admin' ? 'admin' : initialNav || 'home');
  const [currentFolderId, setCurrentFolderId] = useState<string>('root');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [sortField, setSortField] = useState<SortField>('updatedAt');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [categoryFilter, setCategoryFilter] = useState<FileCategory | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('teradrive_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [showInspector, setShowInspector] = useState(false);

  // Firestore data
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [files, setFiles] = useState<FileItem[]>([]);
  const [apiDriveFiles, setApiDriveFiles] = useState<FileItem[]>([]);
  const [shares, setShares] = useState<ShareLink[]>([]);
  const [folderShares, setFolderShares] = useState<FolderShare[]>([]);
  const [ownedCollabs, setOwnedCollabs] = useState<Collaborator[]>([]);
  const [sharedWithMe, setSharedWithMe] = useState<Collaborator[]>([]);
  const [upgradeRequests, setUpgradeRequests] = useState<UpgradeRequest[]>([]);
  const { plans } = useStoragePlans();
  const [serverQuotaInfo, setServerQuotaInfo] = useState<{
    verifiedQuotaBytes: number;
    effectiveQuotaBytes: number;
    freePlanQuotaBytes: number;
    maxUploadBytes: number;
    presignSupported: boolean;
    hasManualOverride: boolean;
    activeSubscription: SubscriptionSummary | null;
    expiredSubscription: SubscriptionSummary | null;
  }>({
    verifiedQuotaBytes: 0,
    effectiveQuotaBytes: 0,
    freePlanQuotaBytes: 0,
    maxUploadBytes: 500 * 1024 * 1024,
    presignSupported: false,
    hasManualOverride: false,
    activeSubscription: null,
    expiredSubscription: null,
  });
  const [paidPayozaOrders, setPaidPayozaOrders] = useState<PaidPayozaOrder[]>([]);
  const [shareStats, setShareStats] = useState<Record<string, { viewCount: number; downloadCount: number }>>({});
  const [folderShareStats, setFolderShareStats] = useState<Record<string, { viewCount: number; downloadCount: number }>>({});
  const [dataLoading, setDataLoading] = useState(true);

  // Stream tokens map keyed by storageKey
  const [streamTokens, setStreamTokens] = useState<Record<string, string>>({});

  // Admin status & in-memory 2nd-factor session token (never persisted in localStorage)
  const [adminState, setAdminState] = useState<{
    checked: boolean;
    isAdmin: boolean;
    passcodeRequired: boolean;
  }>({ checked: false, isAdmin: false, passcodeRequired: false });
  const [adminSessionToken, setAdminSessionToken] = useState('');

  // Selection & modals
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [inspectedTarget, setInspectedTarget] = useState<{ kind: 'file' | 'folder'; id: string } | null>(null);
  const [previewFile, setPreviewFile] = useState<FileItem | null>(null);
  const [shareFile, setShareFile] = useState<FileItem | null>(null);
  const [shareFolderTarget, setShareFolderTarget] = useState<FolderItem | null>(null);
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [showRemoteUpload, setShowRemoteUpload] = useState(false);
  const [renameTarget, setRenameTarget] = useState<{ kind: 'file' | 'folder' | 'collab'; id: string; name: string } | null>(null);
  const [moveTargets, setMoveTargets] = useState<{ kind: 'file' | 'folder'; id: string }[] | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: 'single'; itemKind: 'file' | 'folder'; id: string }
    | { kind: 'emptyTrash' }
    | { kind: 'bulkTrash' }
    | null
  >(null);

  // Drag-to-folder, context menu & ZIP state
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [draggingItems, setDraggingItems] = useState<{ kind: 'file' | 'folder'; id: string }[] | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; kind: 'file' | 'folder'; id: string } | null>(null);
  const [zipping, setZipping] = useState(false);

  // Transfers & feedback
  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);
  const [loadingSamples, setLoadingSamples] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const newMenuRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const dragDepthRef = useRef(0);

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('teradrive_sidebar_collapsed', next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3000);
  }, []);

  // Close menus on outside click or scroll
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (newMenuRef.current && !newMenuRef.current.contains(e.target as Node)) {
        setNewMenuOpen(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target as Node)) {
        setContextMenu(null);
      }
    };
    const onScroll = () => setContextMenu(null);
    document.addEventListener('mousedown', handler);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', handler);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, []);

  // Probe server admin status (UI visibility only; real access is enforced by server + Firestore rules)
  useEffect(() => {
    let cancelled = false;
    setAdminSessionToken('');
    getAuthToken()
      .then((token) =>
        fetch('/api/admin/status', {
          headers: { Authorization: `Bearer ${token}` },
        })
      )
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return;
        if (data?.isAdmin) {
          setAdminState({
            checked: true,
            isAdmin: true,
            passcodeRequired: Boolean(data.passcodeRequired),
          });
        } else {
          setAdminState({ checked: true, isAdmin: false, passcodeRequired: false });
          setNav((cur) => (cur === 'admin' ? 'home' : cur));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAdminState({ checked: true, isAdmin: false, passcodeRequired: false });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user.uid]);

  const refreshVerifiedQuota = useCallback(async () => {
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/payments/my-quota', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        verifiedQuotaBytes?: number;
        effectiveQuotaBytes?: number;
        freePlanQuotaBytes?: number;
        maxUploadBytes?: number;
        presignSupported?: boolean;
        hasManualOverride?: boolean;
        activeSubscription?: SubscriptionSummary | null;
        expiredSubscription?: SubscriptionSummary | null;
        paidOrders?: PaidPayozaOrder[];
      };
      setServerQuotaInfo({
        verifiedQuotaBytes: Number(data.verifiedQuotaBytes || 0),
        effectiveQuotaBytes: Number(data.effectiveQuotaBytes || 0),
        freePlanQuotaBytes: Number(data.freePlanQuotaBytes || 0),
        maxUploadBytes: Number(data.maxUploadBytes || 500 * 1024 * 1024),
        presignSupported: Boolean(data.presignSupported),
        hasManualOverride: Boolean(data.hasManualOverride),
        activeSubscription: data.activeSubscription || null,
        expiredSubscription: data.expiredSubscription || null,
      });
      setPaidPayozaOrders(Array.isArray(data.paidOrders) ? data.paidOrders : []);
    } catch {
      /* ignore transient fetch failure */
    }
  }, []);

  const handleAdminUnlocked = useCallback((tok: string) => {
    setAdminSessionToken(tok);
  }, []);

  const handleAdminLock = useCallback(() => {
    setAdminSessionToken('');
  }, []);

  const handleAdminQuotaChanged = useCallback(() => {
    void refreshVerifiedQuota();
  }, [refreshVerifiedQuota]);

  const handleOpenAdminSettings = useCallback(() => {
    setNav('admin');
  }, []);

  useEffect(() => {
    void refreshVerifiedQuota();
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const payozaOrder = params.get('payozaOrder');
    if (payozaOrder) {
      let attempts = 0;
      const timer = window.setInterval(async () => {
        attempts += 1;
        try {
          const token = await getAuthToken();
          const resp = await fetch(
            `/api/payments/payoza/status?orderId=${encodeURIComponent(payozaOrder)}`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          if (resp.ok) {
            const data = (await resp.json()) as { status?: string };
            if (data.status === 'paid') {
              window.clearInterval(timer);
              await refreshVerifiedQuota();
              showToast(t.payozaPaymentConfirmed);
              window.history.replaceState({}, '', window.location.pathname);
              return;
            }
            if (data.status === 'failed') {
              window.clearInterval(timer);
              showToast(t.payozaPaymentFailed);
              window.history.replaceState({}, '', window.location.pathname);
              return;
            }
          }
        } catch {
          /* retry */
        }
        if (attempts >= 12) window.clearInterval(timer);
      }, 3000);
      return () => window.clearInterval(timer);
    }
  }, [refreshVerifiedQuota, showToast, t.payozaPaymentConfirmed, t.payozaPaymentFailed, user.uid]);

  // Subscribe to Firestore collections scoped strictly to user.uid
  useEffect(() => {
    const uid = user.uid;
    let readyCount = 0;
    const markReady = () => {
      readyCount += 1;
      if (readyCount >= 2) setDataLoading(false);
    };

    const foldersQ = query(
      collection(db, 'folders'),
      where('ownerId', '==', uid),
      limit(200)
    );
    const unsubFolders = onSnapshot(
      foldersQ,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as FolderItem);
        setFolders(list);
        markReady();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'folders')
    );

    const filesQ = query(
      collection(db, 'files'),
      where('ownerId', '==', uid),
      limit(300)
    );
    const unsubFiles = onSnapshot(
      filesQ,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as FileItem);
        setFiles(list);
        markReady();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'files')
    );

    const sharesQ = query(
      collection(db, 'shareLinks'),
      where('ownerId', '==', uid),
      limit(150)
    );
    const unsubShares = onSnapshot(
      sharesQ,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as ShareLink);
        setShares(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'shareLinks')
    );

    const folderSharesQ = query(
      collection(db, 'folderShares'),
      where('ownerId', '==', uid),
      limit(100)
    );
    const unsubFolderShares = onSnapshot(
      folderSharesQ,
      (snap) => {
        setFolderShares(snap.docs.map((d) => d.data() as FolderShare));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'folderShares')
    );

    const ownedCollabsQ = query(
      collection(db, 'collaborators'),
      where('ownerId', '==', uid),
      limit(200)
    );
    const unsubOwnedCollabs = onSnapshot(
      ownedCollabsQ,
      (snap) => {
        setOwnedCollabs(snap.docs.map((d) => d.data() as Collaborator));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'collaborators')
    );

    const userEmail = (user.email || '').trim().toLowerCase();
    const unsubSharedWithMe =
      userEmail && user.emailVerified
        ? onSnapshot(
            query(
              collection(db, 'collaborators'),
              where('targetEmail', '==', userEmail),
              limit(200)
            ),
            (snap) => {
              setSharedWithMe(snap.docs.map((d) => d.data() as Collaborator));
            },
            () => {
              setSharedWithMe([]);
            }
          )
        : () => {};

    const upgradeReqQ = query(
      collection(db, 'upgradeRequests'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const unsubUpgradeRequests = onSnapshot(
      upgradeReqQ,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as UpgradeRequest)
          .sort((a, b) => {
            const ta = a.createdAt && typeof a.createdAt.toMillis === 'function' ? a.createdAt.toMillis() : 0;
            const tb = b.createdAt && typeof b.createdAt.toMillis === 'function' ? b.createdAt.toMillis() : 0;
            return tb - ta;
          });
        setUpgradeRequests(list);
      },
      () => {
        setUpgradeRequests([]);
      }
    );

    return () => {
      unsubFolders();
      unsubFiles();
      unsubShares();
      unsubFolderShares();
      unsubOwnedCollabs();
      unsubSharedWithMe();
      unsubUpgradeRequests();
    };
  }, [user.email, user.emailVerified, user.uid]);

  // Include files uploaded through the Developer API in the user's drive views.
  useEffect(() => {
    let cancelled = false;
    const refreshApiFiles = async () => {
      try {
        const token = await getAuthToken();
        const response = await fetch('/api/developer/keys', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) return;
        const data = (await response.json()) as { apiFiles?: ApiDriveFile[] };
        const list = Array.isArray(data.apiFiles)
          ? data.apiFiles
              .filter((file) => typeof file.id === 'string' && typeof file.name === 'string')
              .map((file): FileItem => {
                const parsedDate = new Date(file.createdAt);
                const timestamp = Timestamp.fromDate(
                  Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate
                );
                return {
                  id: `api_${file.id}`,
                  name: file.name,
                  originalName: file.name,
                  folderId: 'root',
                  ownerId: user.uid,
                  mimeType: file.mimeType,
                  category: file.category,
                  sizeBytes: file.sizeBytes,
                  storageKey: file.id,
                  isStarred: false,
                  isTrashed: false,
                  hasActiveShare: false,
                  isApiFile: true,
                  createdAt: timestamp,
                  updatedAt: timestamp,
                };
              })
          : [];
        if (!cancelled) setApiDriveFiles(list);
      } catch {
        // Keep the latest successful API file list on transient failures.
      }
    };

    void refreshApiFiles();
    const timer = window.setInterval(() => void refreshApiFiles(), 30_000);
    window.addEventListener('focus', refreshApiFiles);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshApiFiles);
    };
  }, [user.uid]);

  // Fetch stream tokens whenever files or sharedWithMe change (batches up to 60 missing keys)
  useEffect(() => {
    const allKeys = [
      ...files.map((f) => f.storageKey),
      ...apiDriveFiles.map((f) => f.storageKey),
      ...sharedWithMe.map((c) => c.storageKey),
    ];
    const missing = Array.from(new Set(allKeys))
      .filter((k) => k && !streamTokens[k])
      .slice(0, 60);
    if (missing.length === 0) return;
    let cancelled = false;
    getAuthToken()
      .then((token) =>
        fetch('/api/files/stream-token', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ storageKeys: missing }),
        })
      )
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data?.tokens) {
          setStreamTokens((prev) => ({ ...prev, ...data.tokens }));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [apiDriveFiles, files, sharedWithMe, streamTokens]);

  // Fetch live share stats from server when viewing Shared Links or opening Share modals
  const refreshShareStats = useCallback(async () => {
    try {
      const token = await getAuthToken();
      const [fileResp, folderResp] = await Promise.all([
        fetch('/api/shares/stats', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/folder-shares/stats', { headers: { Authorization: `Bearer ${token}` } }),
      ]);
      if (fileResp.ok) {
        const data = (await fileResp.json()) as { stats: Record<string, { viewCount: number; downloadCount: number }> };
        setShareStats(data.stats || {});
      }
      if (folderResp.ok) {
        const data = (await folderResp.json()) as { stats: Record<string, { viewCount: number; downloadCount: number }> };
        setFolderShareStats(data.stats || {});
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (nav === 'shared' || shareFile || shareFolderTarget) {
      void refreshShareStats();
    }
  }, [nav, shareFile, shareFolderTarget, refreshShareStats]);

  // Computed storage stats
  const activeFiles = useMemo(
    () => [...files.filter((f) => !f.isTrashed), ...apiDriveFiles],
    [apiDriveFiles, files]
  );
  const activeFolders = useMemo(() => folders.filter((f) => !f.isTrashed), [folders]);
  const trashedFiles = useMemo(() => files.filter((f) => f.isTrashed), [files]);
  const trashedFolders = useMemo(() => folders.filter((f) => f.isTrashed), [folders]);

  const totalUsedBytes = useMemo(
    () =>
      [...files, ...apiDriveFiles].reduce((sum, f) => sum + (f.sizeBytes || 0), 0),
    [apiDriveFiles, files]
  );
  const quotaBytes = useMemo(() => {
    const profileQuota = profile?.quotaBytes || 0;
    const liveFreeQuota =
      plans.find((p) => p.id === 'free')?.quotaBytes ||
      serverQuotaInfo.freePlanQuotaBytes ||
      FREE_QUOTA_BYTES;
    if (serverQuotaInfo.hasManualOverride && serverQuotaInfo.effectiveQuotaBytes > 0) {
      return serverQuotaInfo.effectiveQuotaBytes;
    }
    if (
      serverQuotaInfo.expiredSubscription &&
      !serverQuotaInfo.activeSubscription &&
      serverQuotaInfo.effectiveQuotaBytes > 0
    ) {
      return serverQuotaInfo.effectiveQuotaBytes;
    }
    if (serverQuotaInfo.verifiedQuotaBytes > 0) {
      return Math.max(profileQuota || liveFreeQuota, serverQuotaInfo.verifiedQuotaBytes);
    }
    if (profileQuota && profileQuota !== FREE_QUOTA_BYTES) {
      return profileQuota;
    }
    return liveFreeQuota;
  }, [plans, profile?.quotaBytes, serverQuotaInfo]);
  const activePlan = useMemo(() => detectPlanFromQuota(quotaBytes, plans), [plans, quotaBytes]);
  const effectiveMaxUploadBytes = useMemo(() => {
    if (serverQuotaInfo.maxUploadBytes > 0) return serverQuotaInfo.maxUploadBytes;
    return activePlan.maxUploadBytes || 500 * 1024 * 1024;
  }, [activePlan.maxUploadBytes, serverQuotaInfo.maxUploadBytes]);
  const usedPercent = quotaBytes > 0 ? Math.min(100, (totalUsedBytes / quotaBytes) * 100) : 0;
  const quotaBarColor =
    usedPercent >= 90
      ? 'bg-rose-500'
      : usedPercent >= 75
        ? 'bg-amber-500'
        : 'bg-blue-600 dark:bg-blue-500';

  const storageByCategory = useMemo(() => {
    const map: Record<FileCategory, { bytes: number; count: number }> = {
      video: { bytes: 0, count: 0 },
      image: { bytes: 0, count: 0 },
      document: { bytes: 0, count: 0 },
      audio: { bytes: 0, count: 0 },
      code: { bytes: 0, count: 0 },
      archive: { bytes: 0, count: 0 },
      other: { bytes: 0, count: 0 },
    };
    for (const f of activeFiles) {
      map[f.category].bytes += f.sizeBytes || 0;
      map[f.category].count += 1;
    }
    return map;
  }, [activeFiles]);

  // Breadcrumbs for currentFolderId
  const breadcrumbs = useMemo(() => {
    const chain: FolderItem[] = [];
    const seen = new Set<string>();
    let cursor = currentFolderId;
    while (cursor !== 'root' && !seen.has(cursor)) {
      seen.add(cursor);
      const match = folders.find((f) => f.id === cursor);
      if (!match) break;
      chain.unshift(match);
      cursor = match.parentId;
    }
    return chain;
  }, [currentFolderId, folders]);

  // Filtered & sorted items for active view
  const { visibleFolders, visibleFiles } = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matchText = (name: string) => !q || name.toLowerCase().includes(q);

    let fList: FolderItem[] = [];
    let fileList: FileItem[] = [];

    if (nav === 'trash') {
      fList = trashedFolders.filter((f) => matchText(f.name));
      fileList = trashedFiles.filter((f) => matchText(f.name));
    } else if (nav === 'starred') {
      fList = activeFolders.filter((f) => f.isStarred && matchText(f.name));
      fileList = activeFiles.filter((f) => f.isStarred && matchText(f.name));
    } else if (nav === 'recent') {
      fList = [];
      fileList = [...activeFiles].filter((f) => matchText(f.name));
    } else if (nav === 'home') {
      if (q || categoryFilter !== 'all') {
        fList = categoryFilter === 'all' ? activeFolders.filter((f) => matchText(f.name)) : [];
        fileList = activeFiles.filter((f) => matchText(f.name));
      } else {
        fList = activeFolders.filter((f) => f.parentId === 'root').slice(0, 8);
        fileList = [...activeFiles];
      }
    } else if (nav === 'drive') {
      if (q) {
        fList = activeFolders.filter((f) => matchText(f.name));
        fileList = activeFiles.filter((f) => matchText(f.name));
      } else {
        fList = activeFolders.filter((f) => f.parentId === currentFolderId);
        fileList = activeFiles.filter((f) => f.folderId === currentFolderId);
      }
    }

    if (categoryFilter !== 'all') {
      fList = [];
      fileList = fileList.filter((f) => f.category === categoryFilter);
    }

    const toMillis = (ts?: { toMillis?: () => number }) => (ts && typeof ts.toMillis === 'function' ? ts.toMillis() : 0);
    const mult = sortDir === 'asc' ? 1 : -1;

    fList.sort((a, b) => {
      if (sortField === 'name') return a.name.localeCompare(b.name) * mult;
      return (toMillis(a.updatedAt) - toMillis(b.updatedAt)) * mult;
    });

    fileList.sort((a, b) => {
      if (sortField === 'name') return a.name.localeCompare(b.name) * mult;
      if (sortField === 'sizeBytes') return (a.sizeBytes - b.sizeBytes) * mult;
      if (sortField === 'category') return a.category.localeCompare(b.category) * mult;
      return (toMillis(a.updatedAt) - toMillis(b.updatedAt)) * mult;
    });
    if (nav === 'home' && !q && categoryFilter === 'all') {
      fileList = fileList.slice(0, 24);
    }

    return { visibleFolders: fList, visibleFiles: fileList };
  }, [
    activeFiles,
    activeFolders,
    categoryFilter,
    currentFolderId,
    nav,
    searchQuery,
    sortDir,
    sortField,
    trashedFiles,
    trashedFolders,
  ]);

  // Clear selection on view change
  useEffect(() => {
    setSelectedIds(new Set());
  }, [nav, currentFolderId]);

  // Recursive folder tree collector (includes folderId itself + all nested subfolders/files)
  const collectFolderTree = useCallback(
    (rootFolderId: string): { folderIds: string[]; files: FileItem[] } => {
      const visited = new Set<string>();
      const queue = [rootFolderId];
      while (queue.length > 0) {
        const curr = queue.shift()!;
        if (visited.has(curr)) continue;
        visited.add(curr);
        for (const fld of folders) {
          if (fld.parentId === curr && !visited.has(fld.id)) {
            queue.push(fld.id);
          }
        }
      }
      const treeFiles = files.filter((f) => visited.has(f.folderId));
      return { folderIds: Array.from(visited), files: treeFiles };
    },
    [files, folders]
  );

  // ---- Upload single file (optional direct R2 presign, chunked up to plan limit, or single XHR) ----
  const uploadSingleFile = useCallback(
    async (rawFile: File, targetFolderId: string) => {
      if (profile?.isSuspended) {
        showToast(t.accountSuspendedError);
        return;
      }
      if (totalUsedBytes + rawFile.size > quotaBytes) {
        showToast(t.toastQuotaExceeded);
        return;
      }
      if (rawFile.size > effectiveMaxUploadBytes) {
        showToast(
          `File exceeds your ${activePlan.nameEn} plan single-file upload limit (${formatBytes(effectiveMaxUploadBytes)}). Upgrade your plan to upload larger files.`
        );
        return;
      }
      const taskId = generateSafeId('up');
      setUploadTasks((prev) => [
        { id: taskId, fileName: rawFile.name, sizeBytes: rawFile.size, progress: 0, status: 'uploading' },
        ...prev,
      ]);

      try {
        const token = await getAuthToken();
        let serverMeta: {
          storageKey: string;
          originalName: string;
          mimeType: string;
          category: FileCategory;
          sizeBytes: number;
        } | null = null;

        const CHUNK_THRESHOLD = 8 * 1024 * 1024;
        const CHUNK_SIZE = 4 * 1024 * 1024;

        // Try direct-to-R2 presigned PUT for files > 8 MB when enabled (seamless fallback on CORS/network failure)
        if (serverQuotaInfo.presignSupported && rawFile.size > CHUNK_THRESHOLD) {
          try {
            const presignResp = await fetch('/api/files/upload/presign', {
              method: 'POST',
              credentials: 'include',
              headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                name: rawFile.name,
                mimeType: rawFile.type || 'application/octet-stream',
                sizeBytes: rawFile.size,
              }),
            });
            if (presignResp.ok) {
              const presignData = (await presignResp.json()) as {
                storageKey: string;
                uploadUrl: string;
                contentType: string;
              };
              await new Promise<void>((resolve, reject) => {
                const xhr = new XMLHttpRequest();
                xhr.open('PUT', presignData.uploadUrl);
                xhr.setRequestHeader('Content-Type', presignData.contentType || 'application/octet-stream');
                xhr.upload.onprogress = (ev) => {
                  if (ev.lengthComputable) {
                    const pct = Math.min(98, Math.round((ev.loaded / ev.total) * 98));
                    setUploadTasks((prev) =>
                      prev.map((x) => (x.id === taskId ? { ...x, progress: pct } : x))
                    );
                  }
                };
                xhr.onload = () => {
                  if (xhr.status >= 200 && xhr.status < 300) {
                    resolve();
                  } else {
                    reject(new Error(`Presign PUT status ${xhr.status}`));
                  }
                };
                xhr.onerror = () => reject(new Error('Presign PUT network error'));
                xhr.send(rawFile);
              });
              const completeResp = await fetch('/api/files/upload/presign-complete', {
                method: 'POST',
                credentials: 'include',
                headers: {
                  'Content-Type': 'application/json',
                  Accept: 'application/json',
                  Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({ storageKey: presignData.storageKey }),
              });
              if (completeResp.ok) {
                serverMeta = await completeResp.json();
              }
            }
          } catch {
            // Fall through seamlessly to chunked upload through server
            serverMeta = null;
          }
        }

        if (!serverMeta && rawFile.size > CHUNK_THRESHOLD) {
          const totalChunks = Math.ceil(rawFile.size / CHUNK_SIZE);
          const initResp = await fetch('/api/files/upload/init', {
            method: 'POST',
            credentials: 'include',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              name: rawFile.name,
              mimeType: rawFile.type || 'application/octet-stream',
              totalSize: rawFile.size,
              totalChunks,
            }),
          });
          if (!initResp.ok) {
            const errData = (await initResp.json().catch(() => ({}))) as { error?: string };
            throw new Error(errData.error || t.toastChunkFailed);
          }
          const { uploadId } = (await initResp.json()) as { uploadId: string };

          for (let i = 0; i < totalChunks; i++) {
            const start = i * CHUNK_SIZE;
            const end = Math.min(rawFile.size, start + CHUNK_SIZE);
            const blob = rawFile.slice(start, end);
            let ok = false;
            for (let attempt = 0; attempt < 2 && !ok; attempt++) {
              const form = new FormData();
              form.append('chunk', blob, `${rawFile.name}.part${i}`);
              form.append('uploadId', uploadId);
              form.append('chunkIndex', String(i));
              const cResp = await fetch('/api/files/upload/chunk', {
                method: 'POST',
                credentials: 'include',
                headers: {
                  Accept: 'application/json',
                  Authorization: `Bearer ${token}`,
                },
                body: form,
              });
              if (cResp.ok) {
                ok = true;
              }
            }
            if (!ok) {
              throw new Error(t.toastChunkFailed);
            }
            const pct = Math.min(98, Math.round(((i + 1) / totalChunks) * 98));
            setUploadTasks((prev) =>
              prev.map((x) => (x.id === taskId ? { ...x, progress: pct } : x))
            );
          }

          const completeResp = await fetch('/api/files/upload/complete', {
            method: 'POST',
            credentials: 'include',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ uploadId }),
          });
          if (!completeResp.ok) {
            const errData = (await completeResp.json().catch(() => ({}))) as { error?: string };
            throw new Error(errData.error || t.toastChunkFailed);
          }
          serverMeta = await completeResp.json();
        } else if (!serverMeta) {
          const uploadMultipart = () =>
            new Promise<NonNullable<typeof serverMeta>>((resolve, reject) => {
              const xhr = new XMLHttpRequest();
              xhr.open('POST', '/api/files/upload');
              xhr.withCredentials = true;
              xhr.setRequestHeader('Authorization', `Bearer ${token}`);
              xhr.setRequestHeader('Accept', 'application/json');
              xhr.upload.onprogress = (ev) => {
                if (ev.lengthComputable) {
                  const pct = Math.min(99, Math.round((ev.loaded / ev.total) * 100));
                  setUploadTasks((prev) =>
                    prev.map((x) => (x.id === taskId ? { ...x, progress: pct } : x))
                  );
                }
              };
              xhr.onload = () => {
                const ct = (xhr.getResponseHeader('content-type') || '').toLowerCase();
                if (xhr.status >= 200 && xhr.status < 300) {
                  if (!ct.includes('application/json')) {
                    reject(new Error('NON_JSON_RESPONSE'));
                    return;
                  }
                  try {
                    const parsed = JSON.parse(xhr.responseText) as typeof serverMeta;
                    if (!parsed || !parsed.storageKey) {
                      reject(new Error('NON_JSON_RESPONSE'));
                      return;
                    }
                    resolve(parsed);
                  } catch {
                    reject(new Error('NON_JSON_RESPONSE'));
                  }
                } else {
                  try {
                    const parsed = JSON.parse(xhr.responseText) as { error?: string };
                    reject(new Error(parsed.error || `Upload failed (${xhr.status})`));
                  } catch {
                    reject(new Error(xhr.status === 0 ? 'Network error' : 'NON_JSON_RESPONSE'));
                  }
                }
              };
              xhr.onerror = () => reject(new Error('Network error'));
              const form = new FormData();
              form.append('file', rawFile);
              xhr.send(form);
            });

          const uploadRawFallback = () =>
            new Promise<NonNullable<typeof serverMeta>>((resolve, reject) => {
              const xhr = new XMLHttpRequest();
              xhr.open('POST', '/api/files/upload-raw');
              xhr.withCredentials = true;
              xhr.setRequestHeader('Authorization', `Bearer ${token}`);
              xhr.setRequestHeader('Accept', 'application/json');
              xhr.setRequestHeader('Content-Type', 'application/octet-stream');
              xhr.setRequestHeader('x-file-name', encodeURIComponent(rawFile.name));
              xhr.setRequestHeader('x-file-mime', rawFile.type || 'application/octet-stream');
              xhr.upload.onprogress = (ev) => {
                if (ev.lengthComputable) {
                  const pct = Math.min(99, Math.round((ev.loaded / ev.total) * 100));
                  setUploadTasks((prev) =>
                    prev.map((x) => (x.id === taskId ? { ...x, progress: pct } : x))
                  );
                }
              };
              xhr.onload = () => {
                const ct = (xhr.getResponseHeader('content-type') || '').toLowerCase();
                if (xhr.status >= 200 && xhr.status < 300 && ct.includes('application/json')) {
                  try {
                    const parsed = JSON.parse(xhr.responseText) as typeof serverMeta;
                    if (parsed && parsed.storageKey) {
                      resolve(parsed);
                      return;
                    }
                  } catch {
                    /* fall through */
                  }
                }
                if (xhr.status >= 400) {
                  try {
                    const parsed = JSON.parse(xhr.responseText) as { error?: string };
                    reject(new Error(parsed.error || `Upload failed (${xhr.status})`));
                    return;
                  } catch {
                    /* fall through */
                  }
                }
                reject(
                  new Error('Upload endpoint returned HTML. Please reload the page and try again.')
                );
              };
              xhr.onerror = () => reject(new Error('Network error'));
              xhr.send(rawFile);
            });

          try {
            serverMeta = await uploadMultipart();
          } catch (firstErr) {
            if (firstErr instanceof Error && firstErr.message === 'NON_JSON_RESPONSE') {
              serverMeta = await uploadRawFallback();
            } else {
              throw firstErr;
            }
          }
        }

        if (!serverMeta) {
          throw new Error(t.failed);
        }

        setUploadTasks((prev) =>
          prev.map((x) => (x.id === taskId ? { ...x, progress: 100, status: 'saving' } : x))
        );

        const fileId = generateSafeId('file');
        try {
          await setDoc(doc(db, 'files', fileId), {
            id: fileId,
            name: serverMeta.originalName.slice(0, 240),
            originalName: serverMeta.originalName.slice(0, 240),
            folderId: targetFolderId,
            ownerId: user.uid,
            mimeType: serverMeta.mimeType.slice(0, 128),
            category: serverMeta.category,
            sizeBytes: serverMeta.sizeBytes,
            storageKey: serverMeta.storageKey,
            isStarred: false,
            isTrashed: false,
            hasActiveShare: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `files/${fileId}`);
        }

        setUploadTasks((prev) =>
          prev.map((x) => (x.id === taskId ? { ...x, status: 'done', progress: 100 } : x))
        );
      } catch (err) {
        setUploadTasks((prev) =>
          prev.map((x) =>
            x.id === taskId
              ? { ...x, status: 'error', error: err instanceof Error ? err.message : t.failed }
              : x
          )
        );
      }
    },
    [
      activePlan.nameEn,
      effectiveMaxUploadBytes,
      profile?.isSuspended,
      quotaBytes,
      serverQuotaInfo.presignSupported,
      showToast,
      t.accountSuspendedError,
      t.failed,
      t.toastChunkFailed,
      t.toastQuotaExceeded,
      totalUsedBytes,
      user.uid,
    ]
  );

  // Preserve nested subfolder hierarchy when uploading folders (webkitRelativePath)
  const handleFilesSelected = useCallback(
    async (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      const baseFolderId = nav === 'drive' ? currentFolderId : 'root';
      const arr = Array.from(fileList);
      const hasRelativePaths = arr.some((f) => {
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath;
        return Boolean(rel && rel.includes('/'));
      });

      if (!hasRelativePaths) {
        arr.forEach((f) => {
          void uploadSingleFile(f, baseFolderId);
        });
        return;
      }

      const pathToFolderId = new Map<string, string>();
      pathToFolderId.set('', baseFolderId);

      const ensureFolderPath = async (dirParts: string[]): Promise<string> => {
        let currentPath = '';
        let parentId = baseFolderId;
        for (const rawName of dirParts) {
          const cleanName = rawName.trim().slice(0, 180);
          if (!cleanName) continue;
          const nextPath = currentPath ? `${currentPath}/${cleanName}` : cleanName;
          const cached = pathToFolderId.get(nextPath);
          if (cached) {
            parentId = cached;
            currentPath = nextPath;
            continue;
          }
          const existing = folders.find(
            (fld) => !fld.isTrashed && fld.parentId === parentId && fld.name === cleanName
          );
          if (existing) {
            pathToFolderId.set(nextPath, existing.id);
            parentId = existing.id;
            currentPath = nextPath;
            continue;
          }
          const folderId = generateSafeId('fld');
          try {
            await setDoc(doc(db, 'folders', folderId), {
              id: folderId,
              name: cleanName,
              parentId,
              ownerId: user.uid,
              color: 'blue' as FolderColor,
              isStarred: false,
              isTrashed: false,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            pathToFolderId.set(nextPath, folderId);
            parentId = folderId;
            currentPath = nextPath;
          } catch (err) {
            handleFirestoreError(err, OperationType.CREATE, `folders/${folderId}`);
            return parentId;
          }
        }
        return parentId;
      };

      for (const f of arr) {
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || '';
        const parts = rel.split('/').filter(Boolean);
        if (parts.length > 1) {
          const targetId = await ensureFolderPath(parts.slice(0, -1));
          void uploadSingleFile(f, targetId);
        } else {
          void uploadSingleFile(f, baseFolderId);
        }
      }
    },
    [currentFolderId, folders, nav, uploadSingleFile, user.uid]
  );

  // ---- Folder & File CRUD Handlers ----
  const handleCreateFolder = async (name: string, color: FolderColor) => {
    const folderId = generateSafeId('fld');
    const parentId = nav === 'drive' ? currentFolderId : 'root';
    try {
      await setDoc(doc(db, 'folders', folderId), {
        id: folderId,
        name: name.slice(0, 180),
        parentId,
        ownerId: user.uid,
        color,
        isStarred: false,
        isTrashed: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast(t.toastFolderCreated);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `folders/${folderId}`);
    }
  };

  const handleRemoteUpload = async (url: string, name: string) => {
    const token = await getAuthToken();
    const resp = await fetch('/api/files/remote-upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ url, name }),
    });
    if (!resp.ok) {
      const errData = (await resp.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error || t.toastErrorGeneric);
    }
    const meta = (await resp.json()) as {
      storageKey: string;
      originalName: string;
      mimeType: string;
      category: FileCategory;
      sizeBytes: number;
    };
    const fileId = generateSafeId('file');
    const targetFolderId = nav === 'drive' ? currentFolderId : 'root';
    try {
      await setDoc(doc(db, 'files', fileId), {
        id: fileId,
        name: meta.originalName.slice(0, 240),
        originalName: meta.originalName.slice(0, 240),
        folderId: targetFolderId,
        ownerId: user.uid,
        mimeType: meta.mimeType.slice(0, 128),
        category: meta.category,
        sizeBytes: meta.sizeBytes,
        storageKey: meta.storageKey,
        isStarred: false,
        isTrashed: false,
        hasActiveShare: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast(t.toastRemoteUploaded);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `files/${fileId}`);
    }
  };

  const handleLoadSamples = async () => {
    if (loadingSamples) return;
    setLoadingSamples(true);
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/files/seed-samples', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) throw new Error('Seed failed');
      const data = (await resp.json()) as {
        items: {
          storageKey: string;
          originalName: string;
          mimeType: string;
          category: FileCategory;
          sizeBytes: number;
        }[];
      };

      const folderId = generateSafeId('fld');
      await setDoc(doc(db, 'folders', folderId), {
        id: folderId,
        name: 'Design & Media',
        parentId: 'root',
        ownerId: user.uid,
        color: 'blue',
        isStarred: true,
        isTrashed: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      for (const item of data.items) {
        const fileId = generateSafeId('file');
        const putInFolder = item.category === 'image';
        await setDoc(doc(db, 'files', fileId), {
          id: fileId,
          name: item.originalName.slice(0, 240),
          originalName: item.originalName.slice(0, 240),
          folderId: putInFolder ? folderId : 'root',
          ownerId: user.uid,
          mimeType: item.mimeType.slice(0, 128),
          category: item.category,
          sizeBytes: item.sizeBytes,
          storageKey: item.storageKey,
          isStarred: item.originalName.includes('Welcome'),
          isTrashed: false,
          hasActiveShare: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      showToast(t.toastSamplesLoaded);
    } catch {
      showToast(t.toastErrorGeneric);
    } finally {
      setLoadingSamples(false);
    }
  };

  const handleRename = async (newName: string) => {
    if (!renameTarget) return;
    if (renameTarget.kind === 'collab') {
      try {
        await updateDoc(doc(db, 'collaborators', renameTarget.id), {
          fileName: newName.slice(0, 240),
          updatedAt: serverTimestamp(),
        });
        showToast(t.toastRenamed);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `collaborators/${renameTarget.id}`);
      }
      return;
    }
    const colName = renameTarget.kind === 'file' ? 'files' : 'folders';
    try {
      await updateDoc(doc(db, colName, renameTarget.id), {
        name: newName,
        updatedAt: serverTimestamp(),
      });
      showToast(t.toastRenamed);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `${colName}/${renameTarget.id}`);
    }
  };

  const handleMoveItemsToFolder = useCallback(
    async (items: { kind: 'file' | 'folder'; id: string }[], targetFolderId: string) => {
      for (const item of items) {
        if (item.kind === 'file') {
          const f = files.find((x) => x.id === item.id);
          if (!f || f.folderId === targetFolderId) continue;
          try {
            await updateDoc(doc(db, 'files', item.id), {
              folderId: targetFolderId,
              updatedAt: serverTimestamp(),
            });
          } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, `files/${item.id}`);
          }
        } else {
          if (item.id === targetFolderId) continue;
          const tree = collectFolderTree(item.id);
          if (tree.folderIds.includes(targetFolderId)) continue;
          const fld = folders.find((x) => x.id === item.id);
          if (!fld || fld.parentId === targetFolderId) continue;
          try {
            await updateDoc(doc(db, 'folders', item.id), {
              parentId: targetFolderId,
              updatedAt: serverTimestamp(),
            });
          } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, `folders/${item.id}`);
          }
        }
      }
      setSelectedIds(new Set());
      showToast(t.toastMoved);
    },
    [collectFolderTree, files, folders, showToast, t.toastMoved]
  );

  const handleMove = async (targetFolderId: string) => {
    if (!moveTargets) return;
    await handleMoveItemsToFolder(moveTargets, targetFolderId);
  };

  const handleDuplicateFile = async (file: FileItem) => {
    try {
      const token = await getAuthToken();
      const resp = await fetch(`/api/files/${encodeURIComponent(file.storageKey)}/copy`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      if (!resp.ok) throw new Error('Copy failed');
      const meta = (await resp.json()) as {
        storageKey: string;
        originalName: string;
        mimeType: string;
        category: FileCategory;
        sizeBytes: number;
      };
      const fileId = generateSafeId('file');
      await setDoc(doc(db, 'files', fileId), {
        id: fileId,
        name: meta.originalName.slice(0, 240),
        originalName: meta.originalName.slice(0, 240),
        folderId: file.folderId,
        ownerId: user.uid,
        mimeType: meta.mimeType.slice(0, 128),
        category: meta.category,
        sizeBytes: meta.sizeBytes,
        storageKey: meta.storageKey,
        isStarred: false,
        isTrashed: false,
        hasActiveShare: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast(t.toastCopied);
    } catch {
      showToast(t.toastErrorGeneric);
    }
  };

  const handleBulkZipDownload = async (targetFiles: FileItem[], archiveName = 'TeraDrive_Files.zip') => {
    if (targetFiles.length === 0 || zipping) return;
    setZipping(true);
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/files/zip-download', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          archiveName,
          files: targetFiles.map((f) => ({ storageKey: f.storageKey, name: f.name })),
        }),
      });
      if (!resp.ok) throw new Error('ZIP failed');
      const blob = await resp.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = archiveName.endsWith('.zip') ? archiveName : `${archiveName}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
      showToast(t.toastZipStarted);
    } catch {
      showToast(t.toastErrorGeneric);
    } finally {
      setZipping(false);
    }
  };

  const handleToggleStar = async (kind: 'file' | 'folder', id: string, current: boolean) => {
    const colName = kind === 'file' ? 'files' : 'folders';
    try {
      await updateDoc(doc(db, colName, id), {
        isStarred: !current,
        updatedAt: serverTimestamp(),
      });
      if (kind === 'folder' && !current) {
        showToast(t.toastFolderStarred);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `${colName}/${id}`);
    }
  };

  const handleTrashToggle = async (kind: 'file' | 'folder', id: string, toTrash: boolean) => {
    if (kind === 'file') {
      try {
        await updateDoc(doc(db, 'files', id), {
          isTrashed: toTrash,
          trashedAt: toTrash ? serverTimestamp() : deleteField(),
          updatedAt: serverTimestamp(),
        });
        showToast(toTrash ? t.toastTrashed : t.toastRestored);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `files/${id}`);
      }
      return;
    }
    // Recursive trash/restore for folders and all descendants
    const tree = collectFolderTree(id);
    try {
      for (const fid of tree.folderIds) {
        await updateDoc(doc(db, 'folders', fid), {
          isTrashed: toTrash,
          trashedAt: toTrash ? serverTimestamp() : deleteField(),
          updatedAt: serverTimestamp(),
        });
      }
      for (const f of tree.files) {
        await updateDoc(doc(db, 'files', f.id), {
          isTrashed: toTrash,
          trashedAt: toTrash ? serverTimestamp() : deleteField(),
          updatedAt: serverTimestamp(),
        });
      }
      showToast(toTrash ? t.toastTrashed : t.toastRestored);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `folders/${id}`);
    }
  };

  const handlePermanentDeleteFile = async (file: FileItem) => {
    try {
      const token = await getAuthToken();
      await fetch(`/api/files/${encodeURIComponent(file.storageKey)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const linkedShares = shares.filter((s) => s.fileId === file.id);
      for (const s of linkedShares) {
        await deleteDoc(doc(db, 'shareLinks', s.shareCode));
      }
      const linkedCollabs = ownedCollabs.filter((c) => c.fileId === file.id);
      for (const c of linkedCollabs) {
        await deleteDoc(doc(db, 'collaborators', c.id)).catch(() => {});
      }
      await deleteDoc(doc(db, 'files', file.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `files/${file.id}`);
    }
  };

  const handlePermanentDeleteFolderTree = async (rootFolderId: string) => {
    const tree = collectFolderTree(rootFolderId);
    for (const f of tree.files) {
      await handlePermanentDeleteFile(f);
    }
    for (const fid of tree.folderIds) {
      const linkedFolderShares = folderShares.filter((s) => s.folderId === fid);
      for (const fs of linkedFolderShares) {
        await deleteDoc(doc(db, 'folderShares', fs.shareCode)).catch(() => {});
      }
      await deleteDoc(doc(db, 'folders', fid)).catch(() => {});
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    if (deleteTarget.kind === 'emptyTrash') {
      for (const f of trashedFiles) {
        await handlePermanentDeleteFile(f);
      }
      for (const fld of trashedFolders) {
        const linkedFolderShares = folderShares.filter((s) => s.folderId === fld.id);
        for (const fs of linkedFolderShares) {
          await deleteDoc(doc(db, 'folderShares', fs.shareCode)).catch(() => {});
        }
        await deleteDoc(doc(db, 'folders', fld.id)).catch(() => {});
      }
      showToast(t.toastTrashEmptied);
      return;
    }
    if (deleteTarget.kind === 'bulkTrash') {
      const ids = Array.from(selectedIds);
      for (const id of ids) {
        const fMatch = files.find((f) => f.id === id);
        if (fMatch) {
          await handlePermanentDeleteFile(fMatch);
        } else {
          await handlePermanentDeleteFolderTree(id);
        }
      }
      setSelectedIds(new Set());
      showToast(t.toastDeleted);
      return;
    }
    if (deleteTarget.itemKind === 'file') {
      const match = files.find((f) => f.id === deleteTarget.id);
      if (match) await handlePermanentDeleteFile(match);
    } else {
      await handlePermanentDeleteFolderTree(deleteTarget.id);
    }
    showToast(t.toastDeleted);
  };

  const handleDownloadFile = async (file: FileItem) => {
    let tok = streamTokens[file.storageKey];
    if (!tok) {
      const authTok = await getAuthToken();
      const resp = await fetch('/api/files/stream-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authTok}` },
        body: JSON.stringify({ storageKeys: [file.storageKey] }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { tokens: Record<string, string> };
        tok = data.tokens[file.storageKey];
        if (tok) setStreamTokens((prev) => ({ ...prev, [file.storageKey]: tok }));
      }
    }
    if (!tok) return;
    const link = document.createElement('a');
    link.href = `/api/files/${encodeURIComponent(file.storageKey)}/download?token=${encodeURIComponent(tok)}`;
    link.download = file.name;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleOpenPreview = (file: FileItem) => {
    setPreviewFile(file);
    if (file.ownerId === user.uid && !file.isApiFile) {
      void updateDoc(doc(db, 'files', file.id), {
        lastViewedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  };

  const handleRevokeShareFromTable = async (share: ShareLink) => {
    try {
      const token = await getAuthToken();
      await fetch(`/api/shares/${encodeURIComponent(share.shareCode)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      await updateDoc(doc(db, 'shareLinks', share.shareCode), {
        isActive: false,
        updatedAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'files', share.fileId), {
        hasActiveShare: false,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
      showToast(t.toastShareRevoked);
      void refreshShareStats();
    } catch {
      showToast(t.toastErrorGeneric);
    }
  };

  const handleRevokeFolderShareFromTable = async (share: FolderShare) => {
    try {
      const token = await getAuthToken();
      await fetch(`/api/folder-shares/${encodeURIComponent(share.shareCode)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      await updateDoc(doc(db, 'folderShares', share.shareCode), {
        isActive: false,
        updatedAt: serverTimestamp(),
      });
      showToast(t.toastShareRevoked);
      void refreshShareStats();
    } catch {
      showToast(t.toastErrorGeneric);
    }
  };

  // Drag & Drop handlers (ignore internal move drags for upload overlay)
  const isInternalMoveDrag = (e: React.DragEvent) =>
    e.dataTransfer.types.includes('application/x-teradrive-move');

  const onDragEnter = (e: React.DragEvent) => {
    if (isInternalMoveDrag(e)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    if (e.dataTransfer.types.includes('Files')) {
      setDragActive(true);
    }
  };
  const onDragLeave = (e: React.DragEvent) => {
    if (isInternalMoveDrag(e)) return;
    e.preventDefault();
    dragDepthRef.current -= 1;
    if (dragDepthRef.current <= 0) {
      dragDepthRef.current = 0;
      setDragActive(false);
    }
  };
  const onDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };
  const onDrop = (e: React.DragEvent) => {
    if (isInternalMoveDrag(e)) {
      setDragOverFolderId(null);
      setDraggingItems(null);
      return;
    }
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragActive(false);
    if (e.dataTransfer.files?.length) {
      void handleFilesSelected(e.dataTransfer.files);
    }
  };

  const handleItemDragStart = (e: React.DragEvent, kind: 'file' | 'folder', id: string) => {
    if (nav === 'trash') return;
    const payload =
      selectedIds.has(id) && selectedIds.size > 0
        ? Array.from(selectedIds).map((sid) => ({
            kind: (files.some((f) => f.id === sid) ? 'file' : 'folder') as 'file' | 'folder',
            id: sid,
          }))
        : [{ kind, id }];
    setDraggingItems(payload);
    e.dataTransfer.setData('application/x-teradrive-move', JSON.stringify(payload));
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleFolderDropTarget = (e: React.DragEvent, targetFolderId: string) => {
    if (!isInternalMoveDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    setDragOverFolderId(null);
    let items = draggingItems;
    if (!items) {
      try {
        const raw = e.dataTransfer.getData('application/x-teradrive-move');
        if (raw) items = JSON.parse(raw);
      } catch {
        /* ignore */
      }
    }
    setDraggingItems(null);
    if (items && items.length > 0) {
      void handleMoveItemsToFolder(items, targetFolderId);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const visibleItemIds = useMemo(
    () => [
      ...visibleFolders.map((f) => f.id),
      ...visibleFiles.filter((file) => !file.isApiFile).map((f) => f.id),
    ],
    [visibleFolders, visibleFiles]
  );

  const selectedVisibleCount = useMemo(
    () => visibleItemIds.filter((id) => selectedIds.has(id)).length,
    [visibleItemIds, selectedIds]
  );

  const allVisibleSelected =
    visibleItemIds.length > 0 && selectedVisibleCount === visibleItemIds.length;
  const someVisibleSelected =
    selectedVisibleCount > 0 && !allVisibleSelected;

  const visibleFileIds = useMemo(
    () => visibleFiles.filter((file) => !file.isApiFile).map((f) => f.id),
    [visibleFiles]
  );
  const selectedVisibleFileCount = useMemo(
    () => visibleFileIds.filter((id) => selectedIds.has(id)).length,
    [visibleFileIds, selectedIds]
  );
  const allFilesSelected =
    visibleFileIds.length > 0 && selectedVisibleFileCount === visibleFileIds.length;
  const someFilesSelected =
    selectedVisibleFileCount > 0 && !allFilesSelected;

  const handleToggleSelectAll = useCallback(() => {
    if (visibleItemIds.length === 0) return;
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(visibleItemIds));
    }
  }, [allVisibleSelected, visibleItemIds]);

  const handleToggleSelectAllFiles = useCallback(() => {
    if (visibleFileIds.length === 0) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilesSelected) {
        visibleFileIds.forEach((id) => next.delete(id));
      } else {
        visibleFileIds.forEach((id) => next.add(id));
      }
      return next;
    });
  }, [allFilesSelected, visibleFileIds]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (contextMenu) {
          setContextMenu(null);
          return;
        }
        if (
          !previewFile &&
          !shareFile &&
          !shareFolderTarget &&
          !showNewFolder &&
          !showRemoteUpload &&
          !renameTarget &&
          !moveTargets &&
          !deleteTarget &&
          selectedIds.size > 0
        ) {
          setSelectedIds(new Set());
        }
        return;
      }

      // Ctrl/Cmd + K -> Focus search bar
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (nav === 'shared' || nav === 'sharedWithMe' || nav === 'storage' || nav === 'usage' || nav === 'plans' || nav === 'developer' || nav === 'settings' || nav === 'admin') return;
      if (
        previewFile ||
        shareFile ||
        shareFolderTarget ||
        showNewFolder ||
        showRemoteUpload ||
        renameTarget ||
        moveTargets ||
        deleteTarget
      ) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      // '/' -> Focus search bar
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      // Ctrl/Cmd + A -> Select All
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        if (visibleItemIds.length === 0) return;
        e.preventDefault();
        setSelectedIds(new Set(visibleItemIds));
        return;
      }

      // F2 -> Rename single selected item
      if (e.key === 'F2' && selectedIds.size === 1) {
        e.preventDefault();
        const sid = Array.from(selectedIds)[0];
        const fMatch = files.find((f) => f.id === sid);
        if (fMatch) {
          setRenameTarget({ kind: 'file', id: fMatch.id, name: fMatch.name });
          return;
        }
        const fldMatch = folders.find((f) => f.id === sid);
        if (fldMatch) {
          setRenameTarget({ kind: 'folder', id: fldMatch.id, name: fldMatch.name });
        }
        return;
      }

      // Delete / Backspace -> Move to trash or confirm permanent delete
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIds.size > 0) {
        e.preventDefault();
        if (nav === 'trash') {
          setDeleteTarget({ kind: 'bulkTrash' });
        } else {
          const ids = Array.from(selectedIds);
          void (async () => {
            for (const id of ids) {
              const isFile = files.some((f) => f.id === id);
              await handleTrashToggle(isFile ? 'file' : 'folder', id, true);
            }
            setSelectedIds(new Set());
          })();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const inspectedFile = inspectedTarget?.kind === 'file' ? files.find((f) => f.id === inspectedTarget.id) || null : null;
  const inspectedFolder = inspectedTarget?.kind === 'folder' ? folders.find((f) => f.id === inspectedTarget.id) || null : null;
  const inspectedLocation = (() => {
    const pid = inspectedFile ? inspectedFile.folderId : inspectedFolder?.parentId;
    if (!pid || pid === 'root') return t.rootFolder;
    return folders.find((f) => f.id === pid)?.name || t.rootFolder;
  })();

  const navGroups: { title: string; items: { id: NavSection; label: string; icon: typeof Home }[] }[] = [
    {
      title: t.grpWorkspace,
      items: [
        { id: 'home', label: t.navHome, icon: Home },
        { id: 'drive', label: t.navMyDrive, icon: HardDrive },
        { id: 'recent', label: t.navRecent, icon: Clock },
        { id: 'starred', label: t.navStarred, icon: Star },
      ],
    },
    {
      title: t.grpCollaboration,
      items: [
        { id: 'sharedWithMe', label: t.navSharedWithMe, icon: Users },
        { id: 'shared', label: t.navShared, icon: Share2 },
      ],
    },
    {
      title: t.grpSystem,
      items: [
        { id: 'trash', label: t.navTrash, icon: Trash2 },
        { id: 'storage', label: t.navStorageOverview, icon: PieChart },
        { id: 'usage', label: 'Usage & Billing', icon: Gauge },
        { id: 'plans', label: t.navPlans, icon: CreditCard },
        { id: 'developer', label: t.navDeveloperApi, icon: Code2 },
        { id: 'settings', label: 'Settings', icon: Settings },
      ],
    },
    ...(adminState.isAdmin
      ? [
          {
            title: t.grpAdmin,
            items: [{ id: 'admin' as NavSection, label: t.navAdmin, icon: ShieldCheck }],
          },
        ]
      : []),
  ];
  const navItems = navGroups.flatMap((g) => g.items);

  const activeShareForModal = shareFile
    ? shares.find((s) => s.fileId === shareFile.id && s.isActive) || null
    : null;

  const activeFolderShareForModal = shareFolderTarget
    ? folderShares.find((s) => s.folderId === shareFolderTarget.id && s.isActive) || null
    : null;

  const isEmptyView =
    nav !== 'shared' &&
    nav !== 'sharedWithMe' &&
    nav !== 'storage' &&
    nav !== 'usage' &&
    nav !== 'plans' &&
    nav !== 'developer' &&
    nav !== 'settings' &&
    nav !== 'admin' &&
    visibleFolders.length === 0 &&
    visibleFiles.length === 0;

  if (nav === 'admin' && adminState.isAdmin) {
    return (
      <AdminPanel
        adminEmail={user.email || ''}
        passcodeRequired={adminState.passcodeRequired}
        adminSessionToken={adminSessionToken}
        onUnlocked={handleAdminUnlocked}
        onLock={handleAdminLock}
        onExitAdmin={() => {
          setNav('home');
          if (window.location.pathname.startsWith('/admin')) {
            onNavigate?.('/');
          }
        }}
        lang={lang}
        t={t}
        theme={theme}
        onToggleTheme={onToggleTheme}
        onQuotaChanged={handleAdminQuotaChanged}
        onToast={showToast}
      />
    );
  }

  return (
    <div
      className="h-screen w-full flex overflow-hidden bg-[#F8FAFC] dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 relative"
      onDragEnter={onDragEnter}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      {/* Hidden File Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={(e) => {
          handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Global Drag & Drop Overlay */}
      {dragActive && (
        <div className="fixed inset-0 z-50 bg-blue-600/12 dark:bg-blue-500/15 backdrop-blur-xs border-2 border-dashed border-blue-500 flex items-center justify-center pointer-events-none">
          <div className="bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800 rounded-2xl px-10 py-8 text-center shadow-xl space-y-2">
            <Upload className="w-8 h-8 text-blue-600 mx-auto" />
            <p className="text-lg font-semibold text-slate-900 dark:text-white">{t.dropOverlayTitle}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">{t.dropOverlaySub}</p>
          </div>
        </div>
      )}

      {/* Mobile Sidebar Backdrop */}
      {mobileSidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/40 lg:hidden"
          onClick={() => setMobileSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 shrink-0 bg-white dark:bg-[#0D1321] border-r border-slate-200/80 dark:border-slate-800/80 flex flex-col transition-all duration-200 w-[260px] ${
          sidebarCollapsed ? 'lg:w-[72px]' : 'lg:w-[260px]'
        } ${mobileSidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        {/* Brand + Collapse Toggle */}
        <div
          className={`h-16 flex items-center border-b border-slate-100 dark:border-slate-800/70 shrink-0 ${
            sidebarCollapsed ? 'lg:justify-center px-4 lg:px-2' : 'justify-between px-4'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              setNav('home');
              setCurrentFolderId('root');
            }}
            className="inline-flex items-center cursor-pointer min-w-0"
            title={t.appName}
          >
            <img
              src={sidebarCollapsed ? '/brand/teradrive-icon.png' : '/brand/teradrive-wordmark.png'}
              alt="TeraDrive"
              className={
                sidebarCollapsed
                  ? 'h-10 w-10 shrink-0 rounded-lg object-cover object-[75%_center]'
                  : 'h-11 w-auto max-w-[185px] shrink-0 rounded-lg bg-white px-1 py-0.5 object-contain'
              }
              draggable={false}
            />
          </button>

          <div className={`flex items-center gap-1 shrink-0 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              className="hidden lg:flex w-7 h-7 rounded-lg items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer"
              title={t.collapseSidebar}
              aria-label={t.collapseSidebar}
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(false)}
              className="lg:hidden w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label={t.close}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* + New Action Dropdown */}
        <div className={`pt-4 pb-2 shrink-0 ${sidebarCollapsed ? 'px-4 lg:px-3' : 'px-4'}`} ref={newMenuRef}>
          <div className="relative">
            <button
              type="button"
              onClick={() => setNewMenuOpen((v) => !v)}
              title={t.newBtn}
              className={`w-full inline-flex items-center justify-center gap-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-all shadow-sm shadow-blue-600/20 cursor-pointer ${
                sidebarCollapsed ? 'py-2.5 px-4 lg:px-0 lg:w-11 lg:h-11 lg:mx-auto' : 'py-2.5 px-4'
              }`}
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span className={`whitespace-nowrap ${sidebarCollapsed ? 'lg:hidden' : ''}`}>{t.newBtn}</span>
            </button>

            {newMenuOpen && (
              <div
                className={`mt-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl py-1.5 z-50 animate-td-in ${
                  sidebarCollapsed ? 'absolute left-0 lg:left-full lg:top-0 lg:mt-0 lg:ml-2 w-56' : 'absolute left-0 right-0'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setNewMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Upload className="w-4 h-4 text-slate-500" />
                  <span>{t.uploadFiles}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNewMenuOpen(false);
                    folderInputRef.current?.click();
                  }}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <FolderUp className="w-4 h-4 text-slate-500" />
                  <span>{t.uploadFolder}</span>
                </button>
                <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                <button
                  type="button"
                  onClick={() => {
                    setNewMenuOpen(false);
                    setShowNewFolder(true);
                  }}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <FolderPlus className="w-4 h-4 text-slate-500" />
                  <span>{t.newFolder}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNewMenuOpen(false);
                    setShowRemoteUpload(true);
                  }}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Link2 className="w-4 h-4 text-slate-500" />
                  <span>{t.remoteUpload}</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Grouped Navigation Links */}
        <nav className={`flex-1 overflow-y-auto py-2 space-y-4 ${sidebarCollapsed ? 'px-3 lg:px-2.5' : 'px-3'}`}>
          {navGroups.map((group, gIdx) => (
            <div key={group.title} className="space-y-0.5">
              {gIdx > 0 && sidebarCollapsed && (
                <div className="hidden lg:block mx-2 mb-2 border-t border-slate-100 dark:border-slate-800/80" />
              )}
              <p
                className={`px-3 pb-1 text-[11px] font-medium tracking-wider uppercase text-slate-400 dark:text-slate-500 select-none ${
                  sidebarCollapsed ? 'lg:hidden' : ''
                }`}
              >
                {group.title}
              </p>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = nav === item.id;
                const trashCount = trashedFiles.length + trashedFolders.length;
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={sidebarCollapsed ? item.label : undefined}
                    onClick={() => {
                      setNav(item.id);
                      if (item.id === 'drive' && nav !== 'drive') {
                        setCurrentFolderId('root');
                      }
                      setCategoryFilter('all');
                      setMobileSidebarOpen(false);
                    }}
                    className={`w-full flex items-center rounded-lg text-sm transition-colors whitespace-nowrap cursor-pointer ${
                      sidebarCollapsed ? 'justify-between lg:justify-center px-3 lg:px-0 py-2' : 'justify-between px-3 py-2'
                    } ${
                      active
                        ? 'bg-blue-50/90 dark:bg-blue-500/12 text-blue-700 dark:text-blue-300 font-semibold'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 font-medium'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className={`truncate ${sidebarCollapsed ? 'lg:hidden' : ''}`}>{item.label}</span>
                    </span>
                    {item.id === 'trash' && trashCount > 0 && (
                      <span className={`text-xs tabular-nums text-slate-400 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                        {trashCount}
                      </span>
                    )}
                    {item.id === 'plans' && activePlan.id === 'free' && !active && (
                      <span
                        className={`text-[11px] font-medium text-blue-600 dark:text-blue-400 ${
                          sidebarCollapsed ? 'lg:hidden' : ''
                        }`}
                      >
                        Pro
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Expand button shown on desktop when collapsed */}
        {sidebarCollapsed && (
          <div className="hidden lg:flex justify-center py-2 border-t border-slate-100 dark:border-slate-800/70">
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              title={t.expandSidebar}
              aria-label={t.expandSidebar}
              className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Storage Quota Card + Upgrade CTA */}
        <div className="p-3 border-t border-slate-200/80 dark:border-slate-800/80 shrink-0">
          {sidebarCollapsed ? (
            <button
              type="button"
              onClick={() => {
                setNav('plans');
                setMobileSidebarOpen(false);
              }}
              title={`${activePlan.nameEn} · ${formatBytes(totalUsedBytes)} / ${formatBytes(quotaBytes)}`}
              className="hidden lg:flex w-10 h-10 mx-auto rounded-xl items-center justify-center bg-slate-50 dark:bg-slate-800/70 hover:bg-blue-50 dark:hover:bg-blue-500/15 text-blue-600 dark:text-blue-400 border border-slate-200/80 dark:border-slate-700/70 transition-colors cursor-pointer"
            >
              <CreditCard className="w-4 h-4" />
            </button>
          ) : null}

          <div
            className={`rounded-xl bg-slate-50/90 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 p-3.5 space-y-2.5 ${
              sidebarCollapsed ? 'lg:hidden' : ''
            }`}
          >
            <button
              type="button"
              onClick={() => {
                setNav('storage');
                setMobileSidebarOpen(false);
              }}
              className="w-full text-left space-y-2 cursor-pointer group"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-800 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors truncate">
                  {activePlan.nameEn} · {usedPercent.toFixed(0)}%
                </span>
                <span className="text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                  {formatBytes(quotaBytes)}
                </span>
              </div>
              <div className="w-full h-1.5 bg-slate-200/80 dark:bg-slate-800 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${quotaBarColor}`}
                  style={{ width: `${Math.max(totalUsedBytes > 0 ? 2 : 0, usedPercent)}%` }}
                />
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {formatBytes(totalUsedBytes)} {t.storageUsed} {t.ofTotal} {formatBytes(quotaBytes)}
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setNav('plans');
                setMobileSidebarOpen(false);
              }}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-medium text-blue-700 dark:text-blue-300 bg-white dark:bg-slate-800/80 hover:bg-blue-50 dark:hover:bg-blue-500/15 border border-slate-200 dark:border-slate-700 transition-colors whitespace-nowrap cursor-pointer"
            >
              <span>{t.upgradePlan}</span>
              <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Top Frosted Search & Utility Navbar */}
        <header className="h-16 px-4 sm:px-6 bg-white/85 dark:bg-[#0D1321]/85 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-4 shrink-0 z-20">
          {/* Left: Mobile menu toggle */}
          <div className="flex items-center gap-2 lg:hidden shrink-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Menu"
            >
              <Menu className="w-5 h-5" />
            </button>
          </div>

          {/* Center: Spotlight-style Search Bar */}
          <div className="flex-1 max-w-xl min-w-0">
            <div className="relative flex items-center">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t.searchPlaceholder}
                className="w-full pl-10 pr-20 py-2 text-sm rounded-xl bg-slate-100/90 dark:bg-slate-800/75 border border-slate-200/60 dark:border-slate-700/60 focus:border-blue-500 dark:focus:border-blue-500 focus:bg-white dark:focus:bg-slate-900 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/15 transition-all"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label={t.clearSelection}
                  className="absolute right-2.5 w-6 h-6 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : (
                <span className="hidden sm:inline-block absolute right-3 text-[11px] font-mono text-slate-400 dark:text-slate-500 pointer-events-none select-none">
                  {t.searchShortcutHint}
                </span>
              )}
            </div>
          </div>

          {/* Right: Crisp Utility Controls & Account Menu */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setNav('plans');
                setCategoryFilter('all');
              }}
              className={`hidden md:inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                nav === 'plans'
                  ? 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/15'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <span>{t.navPricing}</span>
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Theme"
              className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setShowInspector((v) => !v)}
              aria-label={t.info}
              className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer hidden sm:flex shrink-0 ${
                showInspector
                  ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Info className="w-4 h-4" />
            </button>

            <div className="h-5 w-px bg-slate-200 dark:bg-slate-800 mx-0.5 hidden sm:block" />

            <div className="relative" ref={userMenuRef}>
              <button
                type="button"
                onClick={() => setUserMenuOpen((v) => !v)}
                className="w-9 h-9 rounded-full overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-200 dark:bg-slate-800 flex items-center justify-center cursor-pointer ring-2 ring-transparent hover:ring-blue-500/25 transition-all"
                aria-label="Account"
              >
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || 'User'}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {(user.displayName || user.email || 'U').slice(0, 1).toUpperCase()}
                  </span>
                )}
              </button>

              {userMenuOpen && (
                <div className="absolute right-0 mt-2 w-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl py-2 z-50 animate-td-in">
                  <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 space-y-0.5">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {user.displayName || 'TeraDrive User'}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {user.email}
                    </p>
                    <p className="text-[11px] font-medium text-blue-600 dark:text-blue-400 pt-1 tabular-nums">
                      {activePlan.nameEn} · {formatBytes(totalUsedBytes)} / {formatBytes(quotaBytes)}
                    </p>
                  </div>
                  {adminState.isAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        setNav('admin');
                      }}
                      className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-blue-700 dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <ShieldCheck className="w-4 h-4" />
                      <span>{t.navAdmin}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      setNav('plans');
                    }}
                    className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <CreditCard className="w-4 h-4 text-slate-400" />
                    <span>{t.managePlan}</span>
                  </button>
                  {onNavigate && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setUserMenuOpen(false);
                          onNavigate('/docs');
                        }}
                        className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <BookOpen className="w-4 h-4 text-slate-400" />
                        <span>API Docs</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setUserMenuOpen(false);
                          onNavigate('/support');
                        }}
                        className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <LifeBuoy className="w-4 h-4 text-slate-400" />
                        <span>Support &amp; Legal</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      onSignOut();
                    }}
                    className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-rose-600 dark:text-rose-400 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>{t.signOut}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Body + Optional Right Inspector */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <main className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-6">
            {profile?.isSuspended && (
              <div className="mb-5 rounded-xl border border-rose-300 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/35 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-xs sm:text-sm text-rose-800 dark:text-rose-200">
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span>
                    <strong className="font-semibold">Account Suspended:</strong>{' '}
                    {t.accountSuspendedError} You can still view or delete existing files, or contact support for review.
                  </span>
                </div>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('/support')}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
                  >
                    Contact Support
                  </button>
                )}
              </div>
            )}

            {serverQuotaInfo.expiredSubscription &&
              !serverQuotaInfo.activeSubscription &&
              nav !== 'plans' &&
              nav !== 'settings' && (
                <div className="mb-5 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-xs sm:text-sm text-amber-900 dark:text-amber-100">
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>
                      Your <strong className="font-semibold">{serverQuotaInfo.expiredSubscription.planName}</strong> subscription expired on{' '}
                      {formatShortDate(serverQuotaInfo.expiredSubscription.expiresAt, lang)}. Renew to restore your upgraded quota.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setNav('plans')}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-600 hover:bg-amber-700 text-white cursor-pointer"
                  >
                    Renew Plan
                  </button>
                </div>
              )}

            {/* Contextual Toolbar */}
            {nav !== 'plans' && nav !== 'usage' && nav !== 'developer' && nav !== 'settings' && nav !== 'admin' && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
              {/* Left: Breadcrumbs or Section Title */}
              <div className="flex items-center gap-1.5 text-lg font-semibold text-slate-900 dark:text-white min-w-0 flex-wrap">
                {nav === 'drive' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setCurrentFolderId('root')}
                      onDragOver={(e) => {
                        if (!isInternalMoveDrag(e)) return;
                        e.preventDefault();
                        setDragOverFolderId('root');
                      }}
                      onDragLeave={() => setDragOverFolderId((cur) => (cur === 'root' ? null : cur))}
                      onDrop={(e) => handleFolderDropTarget(e, 'root')}
                      className={`px-1.5 py-0.5 rounded-md transition-colors cursor-pointer ${
                        dragOverFolderId === 'root'
                          ? 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300 ring-2 ring-blue-500'
                          : 'hover:text-blue-600 dark:hover:text-blue-400'
                      }`}
                    >
                      {t.navMyDrive}
                    </button>
                    {breadcrumbs.map((b) => (
                      <span key={b.id} className="inline-flex items-center gap-1.5 min-w-0">
                        <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        <button
                          type="button"
                          onClick={() => setCurrentFolderId(b.id)}
                          onDragOver={(e) => {
                            if (!isInternalMoveDrag(e)) return;
                            e.preventDefault();
                            setDragOverFolderId(b.id);
                          }}
                          onDragLeave={() => setDragOverFolderId((cur) => (cur === b.id ? null : cur))}
                          onDrop={(e) => handleFolderDropTarget(e, b.id)}
                          className={`px-1.5 py-0.5 rounded-md transition-colors truncate max-w-[180px] cursor-pointer ${
                            dragOverFolderId === b.id
                              ? 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300 ring-2 ring-blue-500'
                              : 'hover:text-blue-600 dark:hover:text-blue-400'
                          }`}
                        >
                          {b.name}
                        </button>
                      </span>
                    ))}
                  </>
                ) : (
                  <span>{navItems.find((i) => i.id === nav)?.label}</span>
                )}
              </div>

              {/* Right: Trash empty / Sort / Grid-List toggle */}
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {nav === 'trash' && (trashedFiles.length > 0 || trashedFolders.length > 0) && (
                  <button
                    type="button"
                    onClick={() => setDeleteTarget({ kind: 'emptyTrash' })}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800/70 hover:bg-rose-50 dark:hover:bg-rose-500/10 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {t.emptyTrash}
                  </button>
                )}

                {nav !== 'shared' && nav !== 'sharedWithMe' && nav !== 'storage' && (
                  <>
                    {visibleItemIds.length > 0 && (
                      <button
                        type="button"
                        onClick={handleToggleSelectAll}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          allVisibleSelected || someVisibleSelected
                            ? 'bg-blue-50 dark:bg-blue-500/15 border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {allVisibleSelected ? (
                          <CheckSquare className="w-3.5 h-3.5 shrink-0" />
                        ) : someVisibleSelected ? (
                          <Minus className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <Square className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>{allVisibleSelected ? t.deselectAll : t.selectAll}</span>
                      </button>
                    )}
                    <select
                      value={sortField}
                      onChange={(e) => setSortField(e.target.value as SortField)}
                      aria-label="Sort"
                      className="text-xs font-medium px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
                    >
                      <option value="updatedAt">{t.sortModified}</option>
                      <option value="name">{t.sortName}</option>
                      <option value="sizeBytes">{t.sortSize}</option>
                      <option value="category">{t.sortType}</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                      aria-label="Sort direction"
                      className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {sortDir === 'asc' ? <ArrowUp className="w-3.5 h-3.5" /> : <ArrowDown className="w-3.5 h-3.5" />}
                    </button>
                    <div className="flex items-center p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setViewMode('grid')}
                        aria-label="Grid view"
                        className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                          viewMode === 'grid'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-500 hover:text-slate-800 dark:hover:text-white'
                        }`}
                      >
                        <Grid className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode('list')}
                        aria-label="List view"
                        className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                          viewMode === 'list'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-500 hover:text-slate-800 dark:hover:text-white'
                        }`}
                      >
                        <List className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
            )}

            {/* Category Filter Bar */}
            {nav !== 'shared' && nav !== 'sharedWithMe' && nav !== 'storage' && nav !== 'usage' && nav !== 'plans' && nav !== 'settings' && nav !== 'admin' && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-2 mb-4">
                <button
                  type="button"
                  onClick={() => setCategoryFilter('all')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    categoryFilter === 'all'
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800'
                  }`}
                >
                  {t.all}
                </button>
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      categoryFilter === cat
                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800'
                    }`}
                  >
                    {getCategoryLabel(cat, t)}
                  </button>
                ))}
              </div>
            )}

            {/* Bulk Selection Action Bar */}
            {selectedIds.size > 0 && nav !== 'shared' && nav !== 'sharedWithMe' && nav !== 'storage' && nav !== 'usage' && nav !== 'plans' && nav !== 'settings' && nav !== 'admin' && (
              <div className="mb-5 px-4 py-2.5 rounded-xl bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-800/60 flex items-center justify-between gap-4 flex-wrap">
                <span className="text-xs font-semibold text-blue-800 dark:text-blue-200 tabular-nums">
                  {selectedIds.size} {t.selectedCount}
                </span>
                <div className="flex items-center gap-2 flex-wrap">
                  {nav !== 'trash' && (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          const ids = Array.from(selectedIds);
                          for (const id of ids) {
                            const f = files.find((x) => x.id === id);
                            if (f) {
                              await handleToggleStar('file', f.id, f.isStarred);
                            } else {
                              const fld = folders.find((x) => x.id === id);
                              if (fld) await handleToggleStar('folder', fld.id, fld.isStarred);
                            }
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Star className="w-3.5 h-3.5" />
                        {t.star}
                      </button>
                      {files.some((f) => selectedIds.has(f.id)) && (
                        <button
                          type="button"
                          disabled={zipping}
                          onClick={() => {
                            const chosen = files.filter((f) => selectedIds.has(f.id));
                            void handleBulkZipDownload(chosen);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <FolderArchive className="w-3.5 h-3.5" />
                          {zipping ? t.preparingZip : t.downloadZip}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const targets = Array.from(selectedIds).map((id) => ({
                            kind: (files.some((f) => f.id === id) ? 'file' : 'folder') as 'file' | 'folder',
                            id,
                          }));
                          setMoveTargets(targets);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <FolderInput className="w-3.5 h-3.5" />
                        {t.move}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      const ids = Array.from(selectedIds);
                      for (const id of ids) {
                        const isFile = files.some((f) => f.id === id);
                        await handleTrashToggle(isFile ? 'file' : 'folder', id, nav !== 'trash');
                      }
                      setSelectedIds(new Set());
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {nav === 'trash' ? <RotateCcw className="w-3.5 h-3.5" /> : <Trash2 className="w-3.5 h-3.5" />}
                    {nav === 'trash' ? t.restore : t.moveToTrash}
                  </button>
                  {nav === 'trash' && (
                    <button
                      type="button"
                      onClick={() => setDeleteTarget({ kind: 'bulkTrash' })}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800/70 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-500/10 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {t.deleteForever}
                    </button>
                  )}
                  {!allVisibleSelected && visibleItemIds.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setSelectedIds(new Set(visibleItemIds))}
                      className="text-xs font-medium text-blue-700 dark:text-blue-300 hover:underline px-2 whitespace-nowrap cursor-pointer"
                    >
                      {t.selectAll}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="text-xs text-slate-600 dark:text-slate-300 hover:underline px-2 whitespace-nowrap cursor-pointer"
                  >
                    {t.clearSelection}
                  </button>
                </div>
              </div>
            )}

            {/* ---- DEDICATED VIEW: Customer Usage & Billing ---- */}
            {nav === 'usage' && (
              <UsageBillingView
                onOpenPlans={() => setNav('plans')}
                onOpenDeveloper={() => setNav('developer')}
              />
            )}

            {/* ---- DEDICATED VIEW: Plans & Pricing ---- */}
            {nav === 'plans' && (
              <PricingView
                userUid={user.uid}
                userEmail={user.email || ''}
                userName={user.displayName || profile?.displayName || 'User'}
                usedBytes={totalUsedBytes}
                quotaBytes={quotaBytes}
                upgradeRequests={upgradeRequests}
                paidPayozaOrders={paidPayozaOrders}
                activeSubscription={serverQuotaInfo.activeSubscription}
                expiredSubscription={serverQuotaInfo.expiredSubscription}
                lang={lang}
                t={t}
                onQuotaRefresh={refreshVerifiedQuota}
                onOpenAdminSettings={adminState.isAdmin ? handleOpenAdminSettings : undefined}
                onToast={showToast}
              />
            )}

            {/* ---- DEDICATED VIEW: Developer Storage API Console ---- */}
            {nav === 'developer' && (
              <DeveloperApiView
                lang={lang}
                t={t}
                driveQuotaBytes={quotaBytes}
                driveUsedBytes={totalUsedBytes}
                onToast={showToast}
              />
            )}

            {/* ---- DEDICATED VIEW: User Settings ---- */}
            {nav === 'settings' && (
              <SettingsView
                user={user}
                profile={profile}
                theme={theme}
                onToggleTheme={onToggleTheme}
                onSignOut={onSignOut}
                onToast={showToast}
              />
            )}

            {/* ---- DEDICATED VIEW: Secured Admin Console (hidden from non-admins) ---- */}
            {nav === 'admin' && adminState.isAdmin && (
              <AdminPanel
                adminEmail={user.email || ''}
                passcodeRequired={adminState.passcodeRequired}
                adminSessionToken={adminSessionToken}
                onUnlocked={handleAdminUnlocked}
                onLock={handleAdminLock}
                lang={lang}
                t={t}
                onQuotaChanged={handleAdminQuotaChanged}
                onToast={showToast}
              />
            )}

            {/* ---- DEDICATED VIEW: Storage Overview ---- */}
            {nav === 'storage' && (
              <div className="space-y-8 max-w-4xl">
                <div>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    {t.storageBreakdownDesc}
                  </p>
                </div>

                {/* Top Summary Strip */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">{t.usedLabel}</p>
                    <p className="text-2xl font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
                      {formatBytes(totalUsedBytes)}
                    </p>
                  </div>
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">{t.freeLabel}</p>
                    <p className="text-2xl font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
                      {formatBytes(Math.max(0, quotaBytes - totalUsedBytes))}
                    </p>
                  </div>
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">{t.fileCountLabel}</p>
                    <p className="text-2xl font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
                      {activeFiles.length}
                    </p>
                  </div>
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">{t.folderCountLabel}</p>
                    <p className="text-2xl font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
                      {activeFolders.length}
                    </p>
                  </div>
                </div>

                {/* Stacked Bar */}
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
                  <div className="flex items-center justify-between text-sm tabular-nums">
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {formatBytes(totalUsedBytes)} {t.ofTotal} {formatBytes(quotaBytes)}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {usedPercent < 0.01 && totalUsedBytes > 0 ? '<0.01%' : `${usedPercent.toFixed(2)}%`}
                    </span>
                  </div>

                  <div className="w-full h-3 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden flex">
                    {totalUsedBytes > 0 &&
                      CATEGORIES.map((cat) => {
                        const pct = (storageByCategory[cat].bytes / totalUsedBytes) * Math.max(usedPercent, 4);
                        if (storageByCategory[cat].bytes <= 0) return null;
                        return (
                          <div
                            key={cat}
                            className={`h-full ${getCategoryBarColor(cat)}`}
                            style={{ width: `${pct}%` }}
                          />
                        );
                      })}
                  </div>

                  <div className="divide-y divide-slate-100 dark:divide-slate-800 pt-2">
                    {CATEGORIES.map((cat) => {
                      const info = storageByCategory[cat];
                      return (
                        <div key={cat} className="py-3 flex items-center justify-between gap-4 text-sm">
                          <div className="flex items-center gap-3">
                            <span className={`w-2.5 h-2.5 rounded-sm ${getCategoryBarColor(cat)}`} />
                            <span className="font-medium text-slate-800 dark:text-slate-200">
                              {getCategoryLabel(cat, t)}
                            </span>
                            <span className="text-xs text-slate-400 tabular-nums">
                              {info.count}
                            </span>
                          </div>
                          <span className="font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                            {formatBytes(info.bytes)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* ---- DEDICATED VIEW: Shared With Me (Team Collaboration) ---- */}
            {nav === 'sharedWithMe' && (
              <div className="space-y-4">
                {sharedWithMe.filter((c) => !searchQuery.trim() || c.fileName.toLowerCase().includes(searchQuery.trim().toLowerCase())).length === 0 ? (
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-14 text-center space-y-3">
                    <Users className="w-8 h-8 text-slate-400 mx-auto" />
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                      {t.emptySharedWithMeTitle}
                    </h3>
                    <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                      {t.emptySharedWithMeDesc}
                    </p>
                  </div>
                ) : (
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="py-3 px-4">{t.colName}</th>
                          <th className="py-3 px-4 whitespace-nowrap">{t.sharedBy}</th>
                          <th className="py-3 px-4 whitespace-nowrap">{t.shareStatusLabel}</th>
                          <th className="py-3 px-4 text-right whitespace-nowrap">{t.colSize}</th>
                          <th className="py-3 px-4 text-right whitespace-nowrap">{t.colActions}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {sharedWithMe
                          .filter((c) => !searchQuery.trim() || c.fileName.toLowerCase().includes(searchQuery.trim().toLowerCase()))
                          .map((c) => {
                            const synthFile: FileItem = {
                              id: c.fileId,
                              name: c.fileName,
                              originalName: c.fileName,
                              folderId: 'root',
                              ownerId: c.ownerId,
                              mimeType: c.mimeType,
                              category: c.category,
                              sizeBytes: c.sizeBytes,
                              storageKey: c.storageKey,
                              isStarred: false,
                              isTrashed: false,
                              hasActiveShare: false,
                              createdAt: c.createdAt,
                              updatedAt: c.updatedAt,
                            };
                            return (
                              <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                <td className="py-3 px-4">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenPreview(synthFile)}
                                    className="flex items-center gap-3 min-w-0 text-left cursor-pointer"
                                  >
                                    <CategoryIconBadge category={c.category} size="sm" />
                                    <span className="font-medium text-slate-900 dark:text-white truncate max-w-[240px]">
                                      {c.fileName}
                                    </span>
                                  </button>
                                </td>
                                <td className="py-3 px-4 whitespace-nowrap text-xs text-slate-600 dark:text-slate-300">
                                  {c.ownerName}
                                </td>
                                <td className="py-3 px-4 whitespace-nowrap text-xs font-medium">
                                  <span className={c.role === 'editor' ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'}>
                                    {c.role === 'editor' ? t.roleEditor : t.roleViewer}
                                  </span>
                                </td>
                                <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                  {formatBytes(c.sizeBytes)}
                                </td>
                                <td className="py-3 px-4 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => handleOpenPreview(synthFile)}
                                      className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                      title={t.preview}
                                    >
                                      <Eye className="w-4 h-4" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleDownloadFile(synthFile)}
                                      className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                      title={t.download}
                                    >
                                      <Download className="w-4 h-4" />
                                    </button>
                                    {c.role === 'editor' && (
                                      <button
                                        type="button"
                                        onClick={() => setRenameTarget({ kind: 'collab', id: c.id, name: c.fileName })}
                                        className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                        title={t.rename}
                                      >
                                        <Edit3 className="w-4 h-4" />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* ---- DEDICATED VIEW: Shared Links Table (Files + Folders) ---- */}
            {nav === 'shared' && (
              <div className="space-y-8">
                {shares.length === 0 && folderShares.length === 0 ? (
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-14 text-center space-y-3">
                    <Share2 className="w-8 h-8 text-slate-400 mx-auto" />
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                      {t.emptySharedTitle}
                    </h3>
                    <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                      {t.emptySharedDesc}
                    </p>
                  </div>
                ) : (
                  <>
                    {folderShares.length > 0 && (
                      <section className="space-y-3">
                        <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                          {t.folderSharesHeading}
                        </h2>
                        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
                          <table className="w-full text-sm text-left">
                            <thead className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                              <tr>
                                <th className="py-3 px-4">{t.colName}</th>
                                <th className="py-3 px-4 whitespace-nowrap">{t.shareStatusLabel}</th>
                                <th className="py-3 px-4 whitespace-nowrap">{t.expiryLabel}</th>
                                <th className="py-3 px-4 text-right whitespace-nowrap">{t.views}</th>
                                <th className="py-3 px-4 text-right whitespace-nowrap">{t.downloads}</th>
                                <th className="py-3 px-4 text-right whitespace-nowrap">{t.colActions}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                              {folderShares.map((fs) => {
                                const stat = folderShareStats[fs.shareCode];
                                const url = `${window.location.origin}/share/${fs.shareCode}`;
                                const isExpired =
                                  fs.expiresAt && typeof fs.expiresAt.toMillis === 'function'
                                    ? fs.expiresAt.toMillis() <= Date.now()
                                    : false;
                                return (
                                  <tr key={fs.shareCode} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                    <td className="py-3 px-4">
                                      <div className="flex items-center gap-3 min-w-0">
                                        <FolderIconBadge color="blue" size="sm" />
                                        <div className="min-w-0">
                                          <p className="font-medium text-slate-900 dark:text-white truncate max-w-[240px]">
                                            {fs.folderName}
                                          </p>
                                          <p className="text-xs text-slate-400 tabular-nums">
                                            {fs.fileCount} {t.filesInside} · {formatBytes(fs.totalBytes)} · {fs.hasPassword ? t.hasPasswordText : t.noPasswordText}
                                          </p>
                                        </div>
                                      </div>
                                    </td>
                                    <td className="py-3 px-4 whitespace-nowrap text-xs font-medium">
                                      <span
                                        className={
                                          !fs.isActive
                                            ? 'text-slate-400'
                                            : isExpired
                                            ? 'text-amber-600 dark:text-amber-400'
                                            : 'text-emerald-600 dark:text-emerald-400'
                                        }
                                      >
                                        {!fs.isActive ? t.revoked : isExpired ? t.expired : t.active}
                                      </span>
                                    </td>
                                    <td className="py-3 px-4 whitespace-nowrap text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                                      {fs.expiresAt ? formatShortDate(fs.expiresAt, lang) : t.never}
                                    </td>
                                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                                      {stat?.viewCount ?? 0}
                                    </td>
                                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                                      {stat?.downloadCount ?? 0}
                                    </td>
                                    <td className="py-3 px-4 text-right whitespace-nowrap">
                                      <div className="inline-flex items-center gap-1">
                                        {fs.isActive && (
                                          <>
                                            <button
                                              type="button"
                                              onClick={async () => {
                                                await navigator.clipboard.writeText(url);
                                                showToast(t.toastLinkCopied);
                                              }}
                                              className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                              title={t.copyLink}
                                            >
                                              <Copy className="w-4 h-4" />
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => {
                                                const fld = folders.find((x) => x.id === fs.folderId);
                                                if (fld) setShareFolderTarget(fld);
                                              }}
                                              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                              title={t.share}
                                            >
                                              <Edit3 className="w-4 h-4" />
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => void handleRevokeFolderShareFromTable(fs)}
                                              className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                                              title={t.revokeLink}
                                            >
                                              <Trash2 className="w-4 h-4" />
                                            </button>
                                          </>
                                        )}
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </section>
                    )}

                    {shares.length > 0 && (
                      <section className="space-y-3">
                        <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                          {t.fileSharesHeading}
                        </h2>
                        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
                          <table className="w-full text-sm text-left">
                            <thead className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                              <tr>
                                <th className="py-3 px-4">{t.colName}</th>
                                <th className="py-3 px-4 whitespace-nowrap">{t.shareStatusLabel}</th>
                                <th className="py-3 px-4 whitespace-nowrap">{t.expiryLabel}</th>
                                <th className="py-3 px-4 text-right whitespace-nowrap">{t.views}</th>
                                <th className="py-3 px-4 text-right whitespace-nowrap">{t.downloads}</th>
                                <th className="py-3 px-4 text-right whitespace-nowrap">{t.colActions}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                              {shares.map((share) => {
                                const stat = shareStats[share.shareCode];
                                const url = `${window.location.origin}/share/${share.shareCode}`;
                                const isExpired =
                                  share.expiresAt && typeof share.expiresAt.toMillis === 'function'
                                    ? share.expiresAt.toMillis() <= Date.now()
                                    : false;
                                return (
                                  <tr key={share.shareCode} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                    <td className="py-3 px-4">
                                      <div className="flex items-center gap-3 min-w-0">
                                        <CategoryIconBadge category={share.category} size="sm" />
                                        <div className="min-w-0">
                                          <p className="font-medium text-slate-900 dark:text-white truncate max-w-[240px]">
                                            {share.fileName}
                                          </p>
                                          <p className="text-xs text-slate-400 tabular-nums">
                                            {formatBytes(share.sizeBytes)} · {share.hasPassword ? t.hasPasswordText : t.noPasswordText}
                                          </p>
                                        </div>
                                      </div>
                                    </td>
                                    <td className="py-3 px-4 whitespace-nowrap text-xs font-medium">
                                      <span
                                        className={
                                          !share.isActive
                                            ? 'text-slate-400'
                                            : isExpired
                                            ? 'text-amber-600 dark:text-amber-400'
                                            : 'text-emerald-600 dark:text-emerald-400'
                                        }
                                      >
                                        {!share.isActive ? t.revoked : isExpired ? t.expired : t.active}
                                      </span>
                                    </td>
                                    <td className="py-3 px-4 whitespace-nowrap text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                                      {share.expiresAt ? formatShortDate(share.expiresAt, lang) : t.never}
                                    </td>
                                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                                      {stat?.viewCount ?? 0}
                                    </td>
                                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                                      {stat?.downloadCount ?? 0}
                                    </td>
                                    <td className="py-3 px-4 text-right whitespace-nowrap">
                                      <div className="inline-flex items-center gap-1">
                                        {share.isActive && (
                                          <>
                                            <button
                                              type="button"
                                              onClick={async () => {
                                                await navigator.clipboard.writeText(url);
                                                showToast(t.toastLinkCopied);
                                              }}
                                              className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                              title={t.copyLink}
                                            >
                                              <Copy className="w-4 h-4" />
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => {
                                                const f = files.find((x) => x.id === share.fileId);
                                                if (f) setShareFile(f);
                                              }}
                                              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                              title={t.share}
                                            >
                                              <Edit3 className="w-4 h-4" />
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => handleRevokeShareFromTable(share)}
                                              className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                                              title={t.revokeLink}
                                            >
                                              <Trash2 className="w-4 h-4" />
                                            </button>
                                          </>
                                        )}
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </section>
                    )}
                  </>
                )}
              </div>
            )}

            {/* ---- LOADING SKELETON ---- */}
            {dataLoading && nav !== 'shared' && nav !== 'sharedWithMe' && nav !== 'storage' && nav !== 'usage' && nav !== 'plans' && nav !== 'settings' && nav !== 'admin' && (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-44 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse"
                  />
                ))}
              </div>
            )}

            {/* ---- EMPTY STATE ---- */}
            {!dataLoading && isEmptyView && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-12 sm:p-16 text-center space-y-4">
                <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-400 mx-auto flex items-center justify-center">
                  {nav === 'trash' ? <Trash2 className="w-6 h-6" /> : nav === 'starred' ? <Star className="w-6 h-6" /> : <HardDrive className="w-6 h-6" />}
                </div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {searchQuery || categoryFilter !== 'all'
                    ? t.emptySearchTitle
                    : nav === 'trash'
                    ? t.emptyTrashTitle
                    : nav === 'starred'
                    ? t.emptyStarredTitle
                    : nav === 'drive' && currentFolderId !== 'root'
                    ? t.emptyFolderTitle
                    : t.emptyDriveTitle}
                </h3>
                <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                  {searchQuery || categoryFilter !== 'all'
                    ? t.emptySearchDesc
                    : nav === 'trash'
                    ? t.emptyTrashDesc
                    : nav === 'starred'
                    ? t.emptyStarredDesc
                    : nav === 'drive' && currentFolderId !== 'root'
                    ? t.emptyFolderDesc
                    : t.emptyDriveDesc}
                </p>

                {(nav === 'home' || (nav === 'drive' && currentFolderId === 'root')) && !searchQuery && categoryFilter === 'all' && (
                  <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer"
                    >
                      <Upload className="w-4 h-4" />
                      {t.uploadFiles}
                    </button>
                    <button
                      type="button"
                      onClick={handleLoadSamples}
                      disabled={loadingSamples}
                      className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                    >
                      <FolderOpen className="w-4 h-4" />
                      {loadingSamples ? t.loadingSamples : t.loadSampleFiles}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* ---- FILE & FOLDER VIEWS (GRID / LIST) ---- */}
            {!dataLoading && !isEmptyView && nav !== 'shared' && nav !== 'sharedWithMe' && nav !== 'storage' && nav !== 'usage' && nav !== 'plans' && nav !== 'settings' && nav !== 'admin' && (
              <div className="space-y-8">
                {/* Folders Section */}
                {visibleFolders.length > 0 && (
                  <section className="space-y-3">
                    <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      {nav === 'home' ? t.quickAccess : t.folders}
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                      {visibleFolders.map((folder) => {
                        const isSelected = selectedIds.has(folder.id);
                        const isDropTarget = dragOverFolderId === folder.id;
                        return (
                          <div
                            key={folder.id}
                            draggable={nav !== 'trash'}
                            onDragStart={(e) => handleItemDragStart(e, 'folder', folder.id)}
                            onDragEnd={() => {
                              setDragOverFolderId(null);
                              setDraggingItems(null);
                            }}
                            onDragOver={(e) => {
                              if (nav === 'trash' || !isInternalMoveDrag(e)) return;
                              e.preventDefault();
                              e.stopPropagation();
                              setDragOverFolderId(folder.id);
                            }}
                            onDragLeave={() => {
                              setDragOverFolderId((cur) => (cur === folder.id ? null : cur));
                            }}
                            onDrop={(e) => {
                              if (nav === 'trash') return;
                              handleFolderDropTarget(e, folder.id);
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              setInspectedTarget({ kind: 'folder', id: folder.id });
                              setContextMenu({ x: e.clientX, y: e.clientY, kind: 'folder', id: folder.id });
                            }}
                            onClick={() => {
                              setInspectedTarget({ kind: 'folder', id: folder.id });
                            }}
                            onDoubleClick={() => {
                              if (nav !== 'trash') {
                                setNav('drive');
                                setCurrentFolderId(folder.id);
                              }
                            }}
                            className={`group flex items-center justify-between gap-3 px-4 py-3 rounded-xl border transition-colors cursor-pointer ${
                              isDropTarget
                                ? 'bg-blue-50 dark:bg-blue-500/20 border-blue-500 ring-2 ring-blue-500/50'
                                : isSelected || inspectedTarget?.id === folder.id
                                ? 'bg-blue-50/70 dark:bg-blue-500/10 border-blue-400 dark:border-blue-500/60'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleSelect(folder.id);
                                }}
                                aria-label="Select"
                                className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                                  isSelected
                                    ? 'bg-blue-600 border-blue-600 text-white'
                                    : 'border-slate-300 dark:border-slate-600 opacity-0 group-hover:opacity-100'
                                }`}
                              >
                                {isSelected && <Check className="w-3 h-3" />}
                              </button>
                              <FolderIconBadge color={folder.color} size="sm" />
                              <span className="text-sm font-medium text-slate-900 dark:text-white truncate">
                                {folder.name}
                              </span>
                            </div>

                            <div className="flex items-center gap-0.5 shrink-0 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                              {nav !== 'trash' ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setShareFolderTarget(folder);
                                    }}
                                    className="p-1.5 rounded-md text-slate-400 hover:text-blue-600 cursor-pointer"
                                    aria-label={t.share}
                                    title={t.share}
                                  >
                                    <Share2 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleToggleStar('folder', folder.id, folder.isStarred);
                                    }}
                                    className={`p-1.5 rounded-md cursor-pointer ${folder.isStarred ? 'text-amber-500' : 'text-slate-400 hover:text-amber-500'}`}
                                    aria-label={t.star}
                                  >
                                    <Star className="w-3.5 h-3.5" fill={folder.isStarred ? 'currentColor' : 'none'} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setRenameTarget({ kind: 'folder', id: folder.id, name: folder.name });
                                    }}
                                    className="p-1.5 rounded-md text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                                    aria-label={t.rename}
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleTrashToggle('folder', folder.id, true);
                                    }}
                                    className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 cursor-pointer"
                                    aria-label={t.moveToTrash}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleTrashToggle('folder', folder.id, false);
                                    }}
                                    className="p-1.5 rounded-md text-slate-400 hover:text-emerald-600 cursor-pointer"
                                    aria-label={t.restore}
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setDeleteTarget({ kind: 'single', itemKind: 'folder', id: folder.id });
                                    }}
                                    className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 cursor-pointer"
                                    aria-label={t.deleteForever}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Files Section */}
                {visibleFiles.length > 0 && (
                  <section className="space-y-3">
                    <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      {nav === 'home' ? t.recentFiles : t.files}
                    </h2>

                    {viewMode === 'grid' ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
                        {visibleFiles.map((file) => {
                          const isSelected = selectedIds.has(file.id);
                          const tok = streamTokens[file.storageKey];
                          const thumbUrl =
                            file.category === 'image' && tok
                              ? `/api/files/${encodeURIComponent(file.storageKey)}/stream?token=${encodeURIComponent(tok)}`
                              : null;

                          return (
                            <div
                              key={file.id}
                              draggable={nav !== 'trash' && !file.isApiFile}
                              onDragStart={(e) => handleItemDragStart(e, 'file', file.id)}
                              onDragEnd={() => {
                                setDragOverFolderId(null);
                                setDraggingItems(null);
                              }}
                              onContextMenu={(e) => {
                                if (file.isApiFile) return;
                                e.preventDefault();
                                setInspectedTarget({ kind: 'file', id: file.id });
                                setContextMenu({ x: e.clientX, y: e.clientY, kind: 'file', id: file.id });
                              }}
                              onClick={() => setInspectedTarget({ kind: 'file', id: file.id })}
                              onDoubleClick={() => handleOpenPreview(file)}
                              className={`group rounded-xl border overflow-hidden transition-colors cursor-pointer flex flex-col ${
                                isSelected || inspectedTarget?.id === file.id
                                  ? 'bg-blue-50/70 dark:bg-blue-500/10 border-blue-400 dark:border-blue-500/60'
                                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                              }`}
                            >
                              {/* Thumbnail / Icon stage */}
                              <div className="relative aspect-[4/3] bg-slate-100 dark:bg-slate-800/60 flex items-center justify-center overflow-hidden">
                                {thumbUrl ? (
                                  <img
                                    src={thumbUrl}
                                    alt={file.name}
                                    loading="lazy"
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <CategoryIconBadge category={file.category} size="lg" />
                                )}

                                {!file.isApiFile && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleSelect(file.id);
                                    }}
                                    aria-label="Select"
                                    className={`absolute top-2.5 left-2.5 w-5 h-5 rounded-md border flex items-center justify-center transition-opacity cursor-pointer ${
                                      isSelected
                                        ? 'bg-blue-600 border-blue-600 text-white opacity-100'
                                        : 'bg-white/90 dark:bg-slate-900/90 border-slate-300 dark:border-slate-600 opacity-0 group-hover:opacity-100'
                                    }`}
                                  >
                                    {isSelected && <Check className="w-3 h-3" />}
                                  </button>
                                )}

                                {file.isStarred && (
                                  <Star
                                    className="absolute top-2.5 right-2.5 w-4 h-4 text-amber-400 drop-shadow-sm"
                                    fill="currentColor"
                                  />
                                )}
                              </div>

                              {/* Meta footer */}
                              <div className="p-3 space-y-1.5 flex-1 flex flex-col justify-between">
                                <div>
                                  <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                                    {file.name}
                                    {file.isApiFile && (
                                      <span className="ml-1.5 align-middle rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">
                                        API
                                      </span>
                                    )}
                                  </p>
                                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5 truncate">
                                    {formatBytes(file.sizeBytes)}
                                    {file.hasActiveShare ? ` · ${t.share}` : ''}
                                  </p>
                                </div>

                                <div className="flex items-center justify-end gap-0.5 pt-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                                  {nav !== 'trash' ? (
                                    <>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void handleDownloadFile(file);
                                        }}
                                        className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                        title={t.download}
                                      >
                                        <Download className="w-3.5 h-3.5" />
                                      </button>
                                      {!file.isApiFile && (
                                        <>
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setShareFile(file);
                                            }}
                                            className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                            title={t.share}
                                          >
                                            <Share2 className="w-3.5 h-3.5" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setRenameTarget({ kind: 'file', id: file.id, name: file.name });
                                            }}
                                            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                            title={t.rename}
                                          >
                                            <Edit3 className="w-3.5 h-3.5" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              void handleTrashToggle('file', file.id, true);
                                            }}
                                            className="p-1.5 rounded-md text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                                            title={t.moveToTrash}
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>
                                        </>
                                      )}
                                    </>
                                  ) : (
                                    <>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void handleTrashToggle('file', file.id, false);
                                        }}
                                        className="p-1.5 rounded-md text-slate-500 hover:text-emerald-600 cursor-pointer"
                                        title={t.restore}
                                      >
                                        <RotateCcw className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setDeleteTarget({ kind: 'single', itemKind: 'file', id: file.id });
                                        }}
                                        className="p-1.5 rounded-md text-slate-500 hover:text-rose-600 cursor-pointer"
                                        title={t.deleteForever}
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
                        <table className="w-full text-sm text-left">
                          <thead className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                            <tr>
                              <th className="w-10 py-3 px-4">
                                <button
                                  type="button"
                                  onClick={handleToggleSelectAllFiles}
                                  aria-label={allFilesSelected ? t.deselectAll : t.selectAll}
                                  title={allFilesSelected ? t.deselectAll : t.selectAll}
                                  className={`w-4 h-4 rounded border flex items-center justify-center transition-colors cursor-pointer ${
                                    allFilesSelected || someFilesSelected
                                      ? 'bg-blue-600 border-blue-600 text-white'
                                      : 'border-slate-300 dark:border-slate-600 hover:border-blue-500'
                                  }`}
                                >
                                  {allFilesSelected ? (
                                    <Check className="w-3 h-3" />
                                  ) : someFilesSelected ? (
                                    <Minus className="w-3 h-3" />
                                  ) : null}
                                </button>
                              </th>
                              <th className="py-3 px-4">{t.colName}</th>
                              <th className="py-3 px-4 hidden sm:table-cell">{t.colType}</th>
                              <th className="py-3 px-4 text-right whitespace-nowrap">{t.colSize}</th>
                              <th className="py-3 px-4 hidden md:table-cell whitespace-nowrap">{t.colModified}</th>
                              <th className="py-3 px-4 text-right whitespace-nowrap">{t.colActions}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                            {visibleFiles.map((file) => {
                              const isSelected = selectedIds.has(file.id);
                              return (
                                <tr
                                  key={file.id}
                                  draggable={nav !== 'trash' && !file.isApiFile}
                                  onDragStart={(e) => handleItemDragStart(e, 'file', file.id)}
                                  onDragEnd={() => {
                                    setDragOverFolderId(null);
                                    setDraggingItems(null);
                                  }}
                                  onContextMenu={(e) => {
                                    if (file.isApiFile) return;
                                    e.preventDefault();
                                    setInspectedTarget({ kind: 'file', id: file.id });
                                    setContextMenu({ x: e.clientX, y: e.clientY, kind: 'file', id: file.id });
                                  }}
                                  onClick={() => setInspectedTarget({ kind: 'file', id: file.id })}
                                  onDoubleClick={() => handleOpenPreview(file)}
                                  className={`cursor-pointer transition-colors ${
                                    isSelected || inspectedTarget?.id === file.id
                                      ? 'bg-blue-50/60 dark:bg-blue-500/10'
                                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                                  }`}
                                >
                                  <td className="py-2.5 px-4">
                                    {!file.isApiFile && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          toggleSelect(file.id);
                                        }}
                                        aria-label="Select"
                                        className={`w-4 h-4 rounded border flex items-center justify-center cursor-pointer ${
                                          isSelected
                                            ? 'bg-blue-600 border-blue-600 text-white'
                                            : 'border-slate-300 dark:border-slate-600'
                                        }`}
                                      >
                                        {isSelected && <Check className="w-3 h-3" />}
                                      </button>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-4">
                                    <div className="flex items-center gap-3 min-w-0">
                                      <CategoryIconBadge category={file.category} size="sm" />
                                      <span className="font-medium text-slate-900 dark:text-white truncate max-w-[260px]">
                                        {file.name}
                                      </span>
                                      {file.isApiFile && (
                                        <span className="rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">
                                          API
                                        </span>
                                      )}
                                      {file.isStarred && (
                                        <Star className="w-3.5 h-3.5 text-amber-400 shrink-0" fill="currentColor" />
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-4 text-xs text-slate-500 dark:text-slate-400 hidden sm:table-cell whitespace-nowrap">
                                    {getCategoryLabel(file.category, t)}
                                  </td>
                                  <td className="py-2.5 px-4 text-right font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                                    {formatBytes(file.sizeBytes)}
                                  </td>
                                  <td className="py-2.5 px-4 text-xs text-slate-500 dark:text-slate-400 hidden md:table-cell tabular-nums whitespace-nowrap">
                                    {formatShortDate(file.updatedAt, lang)}
                                  </td>
                                  <td className="py-2.5 px-4 text-right whitespace-nowrap">
                                    <div className="inline-flex items-center gap-1">
                                      {nav !== 'trash' ? (
                                        <>
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              void handleDownloadFile(file);
                                            }}
                                            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                                            title={t.download}
                                          >
                                            <Download className="w-4 h-4" />
                                          </button>
                                          {!file.isApiFile && (
                                            <>
                                              <button
                                                type="button"
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  setShareFile(file);
                                                }}
                                                className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 cursor-pointer"
                                                title={t.share}
                                              >
                                                <Share2 className="w-4 h-4" />
                                              </button>
                                              <button
                                                type="button"
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  void handleTrashToggle('file', file.id, true);
                                                }}
                                                className="p-1.5 rounded-md text-slate-500 hover:text-rose-600 cursor-pointer"
                                                title={t.moveToTrash}
                                              >
                                                <Trash2 className="w-4 h-4" />
                                              </button>
                                            </>
                                          )}
                                        </>
                                      ) : (
                                        <>
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              void handleTrashToggle('file', file.id, false);
                                            }}
                                            className="p-1.5 rounded-md text-slate-500 hover:text-emerald-600 cursor-pointer"
                                            title={t.restore}
                                          >
                                            <RotateCcw className="w-4 h-4" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setDeleteTarget({ kind: 'single', itemKind: 'file', id: file.id });
                                            }}
                                            className="p-1.5 rounded-md text-slate-500 hover:text-rose-600 cursor-pointer"
                                            title={t.deleteForever}
                                          >
                                            <Trash2 className="w-4 h-4" />
                                          </button>
                                        </>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                )}
              </div>
            )}
          </main>

          {/* Optional Right File Inspector */}
          {showInspector && (inspectedFile || inspectedFolder) && (
            <div className="hidden md:block h-full shrink-0">
              <FileInspector
                file={inspectedFile}
                folder={inspectedFolder}
                locationName={inspectedLocation}
                streamToken={inspectedFile ? streamTokens[inspectedFile.storageKey] : undefined}
                t={t}
                lang={lang}
                onClose={() => setShowInspector(false)}
                onPreview={handleOpenPreview}
                onDownload={handleDownloadFile}
                onShare={setShareFile}
                onShareFolder={(fld) => setShareFolderTarget(fld)}
                onToast={showToast}
                onToggleStar={() => {
                  if (inspectedFile) {
                    void handleToggleStar('file', inspectedFile.id, inspectedFile.isStarred);
                  } else if (inspectedFolder) {
                    void handleToggleStar('folder', inspectedFolder.id, inspectedFolder.isStarred);
                  }
                }}
                onTrash={() => {
                  if (inspectedFile) {
                    if (inspectedFile.isTrashed) {
                      setDeleteTarget({ kind: 'single', itemKind: 'file', id: inspectedFile.id });
                    } else {
                      void handleTrashToggle('file', inspectedFile.id, true);
                    }
                  } else if (inspectedFolder) {
                    if (inspectedFolder.isTrashed) {
                      setDeleteTarget({ kind: 'single', itemKind: 'folder', id: inspectedFolder.id });
                    } else {
                      void handleTrashToggle('folder', inspectedFolder.id, true);
                    }
                  }
                }}
              />
            </div>
          )}
        </div>
      </div>

      {/* ---- Floating Right-Click Context Menu ---- */}
      {contextMenu && (() => {
        const ctxFile = contextMenu.kind === 'file' ? files.find((f) => f.id === contextMenu.id) || null : null;
        const ctxFolder = contextMenu.kind === 'folder' ? folders.find((f) => f.id === contextMenu.id) || null : null;
        if (!ctxFile && !ctxFolder) return null;
        const menuW = 216;
        const menuH = 320;
        const clampedX = Math.min(contextMenu.x, Math.max(8, window.innerWidth - menuW - 8));
        const clampedY = Math.min(contextMenu.y, Math.max(8, window.innerHeight - menuH - 8));
        const isTrashed = Boolean(ctxFile?.isTrashed || ctxFolder?.isTrashed);
        const isStarred = Boolean(ctxFile?.isStarred || ctxFolder?.isStarred);
        return (
          <div
            ref={contextMenuRef}
            className="fixed z-50 w-52 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl py-1.5 text-xs animate-td-in"
            style={{ left: clampedX, top: clampedY }}
          >
            {!isTrashed ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (ctxFile) handleOpenPreview(ctxFile);
                    else if (ctxFolder) {
                      setNav('drive');
                      setCurrentFolderId(ctxFolder.id);
                    }
                    setContextMenu(null);
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {ctxFile ? <Eye className="w-3.5 h-3.5" /> : <FolderOpen className="w-3.5 h-3.5" />}
                  <span>{ctxFile ? t.preview : t.openFolder}</span>
                </button>
                {ctxFile && (
                  <button
                    type="button"
                    onClick={() => {
                      void handleDownloadFile(ctxFile);
                      setContextMenu(null);
                    }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{t.download}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (ctxFile) setShareFile(ctxFile);
                    else if (ctxFolder) setShareFolderTarget(ctxFolder);
                    setContextMenu(null);
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>{t.share}</span>
                </button>
                {ctxFile && (
                  <button
                    type="button"
                    onClick={() => {
                      void handleDuplicateFile(ctxFile);
                      setContextMenu(null);
                    }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{t.makeCopy}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (ctxFile) void handleToggleStar('file', ctxFile.id, ctxFile.isStarred);
                    else if (ctxFolder) void handleToggleStar('folder', ctxFolder.id, ctxFolder.isStarred);
                    setContextMenu(null);
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Star className="w-3.5 h-3.5" fill={isStarred ? 'currentColor' : 'none'} />
                  <span>{isStarred ? t.unstar : t.star}</span>
                </button>
                <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                <button
                  type="button"
                  onClick={() => {
                    if (ctxFile) setRenameTarget({ kind: 'file', id: ctxFile.id, name: ctxFile.name });
                    else if (ctxFolder) setRenameTarget({ kind: 'folder', id: ctxFolder.id, name: ctxFolder.name });
                    setContextMenu(null);
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>{t.rename}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (ctxFile) setMoveTargets([{ kind: 'file', id: ctxFile.id }]);
                    else if (ctxFolder) setMoveTargets([{ kind: 'folder', id: ctxFolder.id }]);
                    setContextMenu(null);
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <FolderInput className="w-3.5 h-3.5" />
                  <span>{t.move}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowInspector(true);
                    setContextMenu(null);
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Info className="w-3.5 h-3.5" />
                  <span>{t.info}</span>
                </button>
                <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                <button
                  type="button"
                  onClick={() => {
                    if (ctxFile) void handleTrashToggle('file', ctxFile.id, true);
                    else if (ctxFolder) void handleTrashToggle('folder', ctxFolder.id, true);
                    setContextMenu(null);
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t.moveToTrash}</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (ctxFile) void handleTrashToggle('file', ctxFile.id, false);
                    else if (ctxFolder) void handleTrashToggle('folder', ctxFolder.id, false);
                    setContextMenu(null);
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-emerald-600 dark:text-emerald-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{t.restore}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (ctxFile) setDeleteTarget({ kind: 'single', itemKind: 'file', id: ctxFile.id });
                    else if (ctxFolder) setDeleteTarget({ kind: 'single', itemKind: 'folder', id: ctxFolder.id });
                    setContextMenu(null);
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t.deleteForever}</span>
                </button>
              </>
            )}
          </div>
        );
      })()}

      {/* ---- Modals & Overlays ---- */}
      {showNewFolder && (
        <NewFolderDialog
          t={t}
          onClose={() => setShowNewFolder(false)}
          onSubmit={handleCreateFolder}
        />
      )}

      {showRemoteUpload && (
        <RemoteUploadDialog
          t={t}
          onClose={() => setShowRemoteUpload(false)}
          onSubmit={handleRemoteUpload}
        />
      )}

      {renameTarget && (
        <RenameDialog
          t={t}
          currentName={renameTarget.name}
          onClose={() => setRenameTarget(null)}
          onSubmit={handleRename}
        />
      )}

      {moveTargets && (
        <MoveDialog
          t={t}
          folders={folders}
          excludedIds={(() => {
            const set = new Set<string>();
            for (const item of moveTargets) {
              if (item.kind === 'folder') {
                for (const id of collectFolderTree(item.id).folderIds) {
                  set.add(id);
                }
              }
            }
            return set;
          })()}
          currentParentId={currentFolderId}
          onClose={() => setMoveTargets(null)}
          onSubmit={handleMove}
        />
      )}

      {deleteTarget && (
        <ConfirmDialog
          title={deleteTarget.kind === 'emptyTrash' ? t.confirmEmptyTrashTitle : t.confirmDeleteTitle}
          description={deleteTarget.kind === 'emptyTrash' ? t.confirmEmptyTrashDesc : t.confirmDeleteDesc}
          confirmLabel={t.deleteForever}
          cancelLabel={t.cancel}
          onClose={() => setDeleteTarget(null)}
          onConfirm={handleConfirmDelete}
        />
      )}

      {previewFile && (
        <FilePreviewModal
          file={previewFile}
          files={previewFile.ownerId === user.uid ? visibleFiles : [previewFile]}
          streamToken={streamTokens[previewFile.storageKey]}
          t={t}
          lang={lang}
          onClose={() => setPreviewFile(null)}
          onSelectFile={handleOpenPreview}
          onDownload={handleDownloadFile}
          onShare={(f) => {
            if (f.ownerId === user.uid && !f.isApiFile) setShareFile(f);
          }}
          onToggleStar={(f) => {
            if (f.ownerId === user.uid && !f.isApiFile) {
              void handleToggleStar('file', f.id, f.isStarred);
            }
          }}
        />
      )}

      {shareFile && (
        <ShareModal
          file={shareFile}
          ownerId={user.uid}
          ownerName={user.displayName || user.email || 'TeraDrive User'}
          existingShare={activeShareForModal}
          collaborators={ownedCollabs.filter((c) => c.fileId === shareFile.id)}
          stats={activeShareForModal ? shareStats[activeShareForModal.shareCode] : undefined}
          t={t}
          onClose={() => setShareFile(null)}
          onChanged={() => void refreshShareStats()}
          onToast={showToast}
        />
      )}

      {shareFolderTarget && (
        <FolderShareModal
          folder={shareFolderTarget}
          descendantFiles={collectFolderTree(shareFolderTarget.id).files.filter((f) => !f.isTrashed)}
          ownerId={user.uid}
          ownerName={user.displayName || user.email || 'TeraDrive User'}
          existingShare={activeFolderShareForModal}
          stats={activeFolderShareForModal ? folderShareStats[activeFolderShareForModal.shareCode] : undefined}
          t={t}
          onClose={() => setShareFolderTarget(null)}
          onChanged={() => void refreshShareStats()}
          onToast={showToast}
        />
      )}

      <TransferDrawer
        tasks={uploadTasks}
        t={t}
        onDismissAll={() => setUploadTasks([])}
        onRemoveTask={(id) => setUploadTasks((prev) => prev.filter((x) => x.id !== id))}
      />

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium shadow-lg animate-td-in">
          {toast}
        </div>
      )}
    </div>
  );
}

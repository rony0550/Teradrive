import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Database,
  ExternalLink,
  Globe,
  HardDrive,
  KeyRound,
  Loader2,
  Plus,
  Power,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Trash2,
  Upload,
} from 'lucide-react';
import { getAuthToken } from '../lib/supabase';
import type { Translations } from '../lib/i18n';
import { formatBytes, formatShortDate, type FileCategory, type Language } from '../lib/types';
import { CategoryIconBadge } from './FileIcon';

type ApiKeyScope = 'upload' | 'read' | 'delete';
type SnippetTab = 'curl' | 'node' | 'browser' | 'html';

interface ApiKeySummary {
  keyId: string;
  name: string;
  keyPrefix: string;
  scopes: ApiKeyScope[];
  allowedOrigins: string[];
  isActive: boolean;
  requestCount: number;
  uploadBytes: number;
  createdAt: string;
  lastUsedAt: string | null;
}

interface ApiFileRecord {
  id: string;
  name: string;
  mimeType: string;
  category: FileCategory;
  sizeBytes: number;
  storageBackend: 'teradrive' | 'local';
  folder: string;
  publicAccess: boolean;
  streamUrl: string;
  downloadUrl: string;
  cdnUrl: string | null;
  createdAt: string;
}

interface DeveloperStats {
  usedBytes: number;
  apiUsedBytes: number;
  fileCount: number;
  apiFileCount: number;
  quotaBytes: number;
  remainingBytes: number;
  storageBackend: 'teradrive' | 'local';
  baseUrl: string;
}

interface DeveloperApiViewProps {
  lang: Language;
  t: Translations;
  driveQuotaBytes: number;
  driveUsedBytes: number;
  onToast: (message: string) => void;
}

export function DeveloperApiView({
  lang,
  t,
  driveQuotaBytes,
  driveUsedBytes,
  onToast,
}: DeveloperApiViewProps) {
  const [loading, setLoading] = useState(true);
  const [keys, setKeys] = useState<ApiKeySummary[]>([]);
  const [apiFiles, setApiFiles] = useState<ApiFileRecord[]>([]);
  const [stats, setStats] = useState<DeveloperStats | null>(null);

  // Create Key form state
  const [keyName, setKeyName] = useState('');
  const [allowedOrigins, setAllowedOrigins] = useState('');
  const [scopes, setScopes] = useState<ApiKeyScope[]>(['upload', 'read', 'delete']);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // One-time revealed raw key
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Snippet tab & live tester
  const [snippetTab, setSnippetTab] = useState<SnippetTab>('node');
  const [testApiKey, setTestApiKey] = useState('');
  const [testPublic, setTestPublic] = useState(true);
  const [testFolder, setTestFolder] = useState('website-media');
  const [testUploading, setTestUploading] = useState(false);
  const [testResult, setTestResult] = useState<ApiFileRecord | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const testFileInputRef = useRef<HTMLInputElement>(null);

  const apiOrigin = useMemo(() => {
    if (stats?.baseUrl) return stats.baseUrl;
    if (typeof window !== 'undefined') return window.location.origin;
    return 'https://your-teradrive-domain.com';
  }, [stats?.baseUrl]);

  const effectiveQuota = Math.max(stats?.quotaBytes || 0, driveQuotaBytes);
  const effectiveUsed = Math.max(stats?.usedBytes || 0, driveUsedBytes);
  const usedPct = effectiveQuota > 0 ? Math.min(100, (effectiveUsed / effectiveQuota) * 100) : 0;

  const copyText = useCallback(
    async (text: string, labelId: string) => {
      try {
        await navigator.clipboard.writeText(text);
        setCopiedId(labelId);
        onToast(t.copied);
        window.setTimeout(() => {
          setCopiedId((cur) => (cur === labelId ? null : cur));
        }, 2000);
      } catch {
        onToast(t.toastErrorGeneric);
      }
    },
    [onToast, t.copied, t.toastErrorGeneric]
  );

  const loadDeveloperData = useCallback(async () => {
    setLoading(true);
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/developer/keys', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        keys: ApiKeySummary[];
        apiFiles: ApiFileRecord[];
        stats: DeveloperStats;
      };
      setKeys(Array.isArray(data.keys) ? data.keys : []);
      setApiFiles(Array.isArray(data.apiFiles) ? data.apiFiles : []);
      if (data.stats) setStats(data.stats);
    } catch {
      /* ignore transient error */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDeveloperData();
  }, [loadDeveloperData]);

  const toggleScope = (scope: ApiKeyScope) => {
    setScopes((prev) => {
      if (prev.includes(scope)) {
        if (prev.length === 1) return prev; // keep at least 1
        return prev.filter((s) => s !== scope);
      }
      return [...prev, scope];
    });
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setCreating(true);
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/developer/keys', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: keyName.trim() || 'External Website Key',
          scopes,
          allowedOrigins: allowedOrigins.trim(),
        }),
      });
      const data = (await resp.json()) as {
        key?: ApiKeySummary;
        rawKey?: string;
        error?: string;
      };
      if (!resp.ok || !data.key || !data.rawKey) {
        setFormError(data.error || t.toastErrorGeneric);
        return;
      }
      setRevealedKey(data.rawKey);
      setTestApiKey(data.rawKey);
      setKeyName('');
      setAllowedOrigins('');
      setKeys((prev) => [data.key!, ...prev]);
      onToast(t.devKeyCreated);
    } catch {
      setFormError(t.toastErrorGeneric);
    } finally {
      setCreating(false);
    }
  };

  const handleToggleKeyActive = async (item: ApiKeySummary) => {
    try {
      const token = await getAuthToken();
      const resp = await fetch(`/api/developer/keys/${encodeURIComponent(item.keyId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ isActive: !item.isActive }),
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as { key: ApiKeySummary };
      setKeys((prev) => prev.map((k) => (k.keyId === item.keyId ? data.key : k)));
      onToast(t.devKeyUpdated);
    } catch {
      onToast(t.toastErrorGeneric);
    }
  };

  const handleDeleteKey = async (keyId: string) => {
    try {
      const token = await getAuthToken();
      const resp = await fetch(`/api/developer/keys/${encodeURIComponent(keyId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) return;
      setKeys((prev) => prev.filter((k) => k.keyId !== keyId));
      onToast(t.devKeyDeleted);
    } catch {
      onToast(t.toastErrorGeneric);
    }
  };

  const handleDeleteApiFile = async (fileId: string) => {
    try {
      const token = await getAuthToken();
      const resp = await fetch(`/api/developer/files/${encodeURIComponent(fileId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) return;
      setApiFiles((prev) => prev.filter((f) => f.id !== fileId));
      void loadDeveloperData();
      onToast(t.devFileDeleted);
    } catch {
      onToast(t.toastErrorGeneric);
    }
  };

  const handleTestUploadFile = async (file: File) => {
    setTestError(null);
    setTestResult(null);
    const trimmedKey = testApiKey.trim();
    if (!trimmedKey.startsWith('td_live_')) {
      setTestError('Paste a valid td_live_... API key first.');
      return;
    }

    setTestUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('public', testPublic ? 'true' : 'false');
      form.append('folder', testFolder.trim() || 'website-media');

      const resp = await fetch('/api/v1/upload', {
        method: 'POST',
        headers: {
          'X-API-Key': trimmedKey,
        },
        body: form,
      });
      const data = (await resp.json()) as { file?: ApiFileRecord; error?: string };
      if (!resp.ok || !data.file) {
        setTestError(data.error || t.toastErrorGeneric);
        return;
      }
      setTestResult(data.file);
      await loadDeveloperData();
    } catch {
      setTestError(t.toastErrorGeneric);
    } finally {
      setTestUploading(false);
    }
  };

  const sampleKeyPlaceholder = revealedKey || 'td_live_YOUR_API_KEY_HERE';

  const snippets: Record<SnippetTab, string> = useMemo(() => {
    return {
      node: `// Upload any media (image, video, audio, PDF, ZIP, code) from Node.js / Express
const form = new FormData();
form.append("file", new Blob([fileBuffer]), "photo.jpg");
form.append("folder", "blog-images");
form.append("public", "true"); // Set "true" to get a direct CDN embed URL

const res = await fetch("${apiOrigin}/api/v1/upload", {
  method: "POST",
  headers: {
    "X-API-Key": process.env.TERADRIVE_API_KEY, // "${sampleKeyPlaceholder}"
  },
  body: form,
});

const { file } = await res.json();
console.log("Stored in:", file.storageBackend); // "teradrive" or "local"
console.log("Public CDN URL:", file.cdnUrl);     // Use inside <img src="..."> or <video src="...">
console.log("File ID:", file.id);

// Check remaining storage quota
const quotaRes = await fetch("${apiOrigin}/api/v1/quota", {
  headers: { "X-API-Key": process.env.TERADRIVE_API_KEY },
});
console.log(await quotaRes.json());`,

      browser: `// Direct browser upload from your external website (e.g. React / HTML form)
async function uploadToTeraDrive(selectedFile) {
  const formData = new FormData();
  formData.append("file", selectedFile);
  formData.append("folder", "user-uploads");
  formData.append("public", "true");

  const response = await fetch("${apiOrigin}/api/v1/upload", {
    method: "POST",
    headers: {
      "X-API-Key": "${sampleKeyPlaceholder}",
    },
    body: formData,
  });

  if (!response.ok) {
    const err = await response.json();
    throw new Error(err.error || "Upload failed");
  }

  const { file } = await response.json();
  return file; // Contains file.id, file.cdnUrl, file.streamUrl, file.downloadUrl
}`,

      curl: `# 1. Upload any file (image, video, audio, document, zip, code)
curl -X POST "${apiOrigin}/api/v1/upload" \\
  -H "X-API-Key: ${sampleKeyPlaceholder}" \\
  -F "file=@/path/to/video.mp4" \\
  -F "folder=videos" \\
  -F "public=true"

# 2. List uploaded files
curl -H "X-API-Key: ${sampleKeyPlaceholder}" \\
  "${apiOrigin}/api/v1/files?limit=20"

# 3. Check storage quota
curl -H "X-API-Key: ${sampleKeyPlaceholder}" \\
  "${apiOrigin}/api/v1/quota"

# 4. Delete a file by ID
curl -X DELETE -H "X-API-Key: ${sampleKeyPlaceholder}" \\
  "${apiOrigin}/api/v1/files/FILE_ID_HERE"`,

      html: `<!-- Embed public images, videos, audio, or PDFs uploaded via TeraDrive API -->
<img src="${apiOrigin}/api/cdn/YOUR_FILE_ID" alt="Hosted on TeraDrive" />

<video controls preload="metadata" width="640">
  <source src="${apiOrigin}/api/cdn/YOUR_VIDEO_FILE_ID" type="video/mp4" />
</video>

<audio controls>
  <source src="${apiOrigin}/api/cdn/YOUR_AUDIO_FILE_ID" type="audio/mpeg" />
</audio>

<!-- Or use private signed stream URL returned by POST /api/v1/upload -->
<!-- ${apiOrigin}/api/v1/files/YOUR_FILE_ID/stream?token=SIGNED_TOKEN -->`,
    };
  }, [apiOrigin, sampleKeyPlaceholder]);

  return (
    <div className="max-w-6xl space-y-6 pb-10">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            {t.devTitle}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-3xl">
            {t.devSubtitle}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadDeveloperData()}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Top Info Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t.devBaseUrlLabel}
            </span>
            <Globe className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <code className="text-xs font-mono text-slate-800 dark:text-slate-200 truncate">
              {apiOrigin}
            </code>
            <button
              type="button"
              onClick={() => void copyText(apiOrigin, 'baseUrl')}
              className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
              title={t.copyLink}
            >
              {copiedId === 'baseUrl' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t.devBackendLabel}
            </span>
            <Database className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <p className="text-base font-semibold text-slate-900 dark:text-white">
            {stats?.storageBackend === 'local' ? 'Server Local Storage' : 'TeraDrive Object Storage'}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t.devApiQuotaLabel}
            </span>
            <HardDrive className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
          </div>
          <p className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
            {formatBytes(effectiveUsed)} / {formatBytes(effectiveQuota)}
          </p>
          <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-blue-600 rounded-full transition-all"
              style={{ width: `${Math.max(effectiveUsed > 0 ? 3 : 0, usedPct)}%` }}
            />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t.devApiFilesCountLabel}
            </span>
            <KeyRound className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
            {stats?.apiFileCount ?? apiFiles.length}{' '}
            <span className="text-xs font-normal text-slate-500">
              ({formatBytes(stats?.apiUsedBytes || 0)})
            </span>
          </p>
        </div>
      </div>

      {/* One-time Raw Key Alert */}
      {revealedKey && (
        <div className="bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-300 dark:border-emerald-800 rounded-xl p-4 space-y-2.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300">
              <ShieldCheck className="w-5 h-5 shrink-0" />
              <p className="text-sm font-semibold">{t.devNewKeyWarningTitle}</p>
            </div>
            <button
              type="button"
              onClick={() => setRevealedKey(null)}
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              {t.close}
            </button>
          </div>
          <p className="text-xs text-emerald-700 dark:text-emerald-400">{t.devNewKeyWarningDesc}</p>
          <div className="flex items-center gap-2 bg-white dark:bg-slate-950 border border-emerald-200 dark:border-emerald-800 rounded-lg px-3 py-2">
            <code className="flex-1 text-xs sm:text-sm font-mono text-slate-900 dark:text-emerald-300 break-all select-all">
              {revealedKey}
            </code>
            <button
              type="button"
              onClick={() => void copyText(revealedKey, 'newRawKey')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium shrink-0 cursor-pointer"
            >
              {copiedId === 'newRawKey' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedId === 'newRawKey' ? t.copied : t.copyLink}</span>
            </button>
          </div>
        </div>
      )}

      {/* Two-Column: Create Key + Live Tester */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Create API Key */}
        <form
          onSubmit={handleCreateKey}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              {t.devCreateKeyTitle}
            </h2>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {t.devKeyNameLabel}
            </label>
            <input
              type="text"
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
              placeholder={t.devKeyNamePlaceholder}
              maxLength={60}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {t.devAllowedOriginsLabel}
            </label>
            <input
              type="text"
              value={allowedOrigins}
              onChange={(e) => setAllowedOrigins(e.target.value)}
              placeholder={t.devAllowedOriginsPlaceholder}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
            />
            <p className="text-[11px] text-slate-500 dark:text-slate-400">{t.devAllowedOriginsHint}</p>
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {t.devScopesLabel}
            </span>
            <div className="flex flex-wrap gap-2">
              {([
                { id: 'upload', label: t.devScopeUpload },
                { id: 'read', label: t.devScopeRead },
                { id: 'delete', label: t.devScopeDelete },
              ] as const).map((sc) => {
                const checked = scopes.includes(sc.id);
                return (
                  <label
                    key={sc.id}
                    className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                      checked
                        ? 'bg-blue-50 dark:bg-blue-500/15 border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300'
                        : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleScope(sc.id)}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>{sc.label}</span>
                  </label>
                );
              })}
            </div>
          </div>

          {formError && <p className="text-xs text-rose-600 dark:text-rose-400">{formError}</p>}

          <button
            type="submit"
            disabled={creating}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
          >
            {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            <span>{creating ? t.devCreatingKey : t.devCreateKeyBtn}</span>
          </button>
        </form>

        {/* Live API Endpoint Tester */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              {t.devTestUploadTitle}
            </h2>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">{t.devTestUploadDesc}</p>

          <div className="space-y-3">
            <input
              type="text"
              value={testApiKey}
              onChange={(e) => setTestApiKey(e.target.value)}
              placeholder={t.devTestSelectKey}
              className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/25"
            />

            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                value={testFolder}
                onChange={(e) => setTestFolder(e.target.value)}
                placeholder="folder tag"
                className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-white focus:outline-none"
              />
              <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={testPublic}
                  onChange={(e) => setTestPublic(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>{t.devPublicBadge}</span>
              </label>
            </div>

            <input
              ref={testFileInputRef}
              type="file"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleTestUploadFile(file);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              disabled={testUploading}
              onClick={() => testFileInputRef.current?.click()}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
            >
              {testUploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
              <span>{t.devTestUploadBtn}</span>
            </button>

            {testError && <p className="text-xs text-rose-600 dark:text-rose-400">{testError}</p>}

            {testResult && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-1.5 text-xs">
                <p className="font-semibold text-emerald-700 dark:text-emerald-400">
                  {testResult.name} ({formatBytes(testResult.sizeBytes)} · {testResult.storageBackend === 'local' ? 'LOCAL' : 'TERADRIVE'})
                </p>
                {testResult.cdnUrl && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[11px] text-slate-600 dark:text-slate-300">
                      {testResult.cdnUrl}
                    </span>
                    <button
                      type="button"
                      onClick={() => void copyText(testResult.cdnUrl!, 'testCdn')}
                      className="text-blue-600 dark:text-blue-400 font-medium shrink-0 cursor-pointer"
                    >
                      {copiedId === 'testCdn' ? t.copied : t.copyLink}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* API Keys Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">{t.devKeysTitle}</h2>
          <span className="text-xs text-slate-500 tabular-nums">{keys.length} / 12</span>
        </div>

        {keys.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            {t.devNoKeysYet}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">{t.colName}</th>
                  <th className="py-3 px-4">{t.devKeyPrefixLabel}</th>
                  <th className="py-3 px-4">{t.devScopesLabel}</th>
                  <th className="py-3 px-4">{t.devKeyUsageLabel}</th>
                  <th className="py-3 px-4 text-right">{t.colActions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                {keys.map((k) => (
                  <tr key={k.keyId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900 dark:text-white">{k.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {k.allowedOrigins.length > 0 ? k.allowedOrigins.join(', ') : 'All Origins / Server'}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <code className="text-xs font-mono px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                        {k.keyPrefix}
                      </code>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap gap-1">
                        {k.scopes.map((sc) => (
                          <span
                            key={sc}
                            className="text-[11px] font-medium px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-300"
                          >
                            {sc}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                      <div>
                        {k.requestCount} reqs · {formatBytes(k.uploadBytes)}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {k.lastUsedAt ? formatShortDate(k.lastUsedAt, lang) : formatShortDate(k.createdAt, lang)}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleToggleKeyActive(k)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                            k.isActive
                              ? 'border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-500/10'
                              : 'border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-500/10'
                          }`}
                        >
                          <Power className="w-3.5 h-3.5" />
                          <span>{k.isActive ? t.devKeyDisable : t.devKeyEnable}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteKey(k.keyId)}
                          className="p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                          title={t.devKeyDelete}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Integration Code Snippets */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Code2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                {t.devSnippetsTitle}
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{t.devSnippetsDesc}</p>
          </div>
          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
            {([
              { id: 'node', label: 'Node.js' },
              { id: 'browser', label: 'Browser Fetch' },
              { id: 'curl', label: 'cURL' },
              { id: 'html', label: 'HTML Embed' },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSnippetTab(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  snippetTab === tab.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative bg-slate-950 text-slate-100 p-4 overflow-x-auto">
          <button
            type="button"
            onClick={() => void copyText(snippets[snippetTab], `snippet_${snippetTab}`)}
            className="absolute top-3 right-3 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 border border-slate-700 cursor-pointer"
          >
            {copiedId === `snippet_${snippetTab}` ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copiedId === `snippet_${snippetTab}` ? t.copied : t.copyLink}</span>
          </button>
          <pre className="text-xs font-mono leading-relaxed pr-20">{snippets[snippetTab]}</pre>
        </div>
      </div>

      {/* API Uploaded Files List */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">{t.devFilesTitle}</h2>
          <span className="text-xs text-slate-500 tabular-nums">{apiFiles.length}</span>
        </div>

        {apiFiles.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            {t.devNoFilesYet}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {apiFiles.map((f) => {
              const targetUrl = f.cdnUrl || f.streamUrl;
              return (
                <div
                  key={f.id}
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/60 dark:hover:bg-slate-800/40"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <CategoryIconBadge category={f.category} size="sm" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                          {f.name}
                        </p>
                        <span
                          className={`text-[11px] font-medium px-1.5 py-0.5 rounded ${
                            f.publicAccess
                              ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {f.publicAccess ? t.devPublicBadge : t.devPrivateBadge}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {formatBytes(f.sizeBytes)} · {f.folder} · {f.storageBackend === 'local' ? 'LOCAL' : 'TERADRIVE'} ·{' '}
                        {formatShortDate(f.createdAt, lang)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void copyText(targetUrl, `file_${f.id}`)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {copiedId === `file_${f.id}` ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{f.cdnUrl ? t.devCopyCdnUrl : t.devCopyStreamUrl}</span>
                    </button>

                    <a
                      href={targetUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      title={t.preview}
                    >
                      <ExternalLink className="w-4 h-4" />
                    </a>

                    <button
                      type="button"
                      onClick={() => void handleDeleteApiFile(f.id)}
                      className="p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                      title={t.deleteForever}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

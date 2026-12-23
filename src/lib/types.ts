import type { Timestamp } from './timestamp';

// Authenticated user shape (mirrors the fields the UI consumed from Firebase Auth).
export interface AppUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  emailVerified: boolean;
}

export type Language = 'en';
export type ThemeMode = 'light' | 'dark';
export type FileCategory = 'image' | 'video' | 'audio' | 'document' | 'archive' | 'code' | 'other';
export type FolderColor = 'blue' | 'emerald' | 'amber' | 'rose' | 'slate' | 'indigo';
export type ViewMode = 'grid' | 'list';
export type SortField = 'name' | 'updatedAt' | 'sizeBytes' | 'category';
export type SortDir = 'asc' | 'desc';
export type NavSection =
  | 'home'
  | 'drive'
  | 'recent'
  | 'starred'
  | 'sharedWithMe'
  | 'shared'
  | 'trash'
  | 'storage'
  | 'usage'
  | 'plans'
  | 'developer'
  | 'settings'
  | 'admin';

export const ONE_TB_BYTES = 1099511627776; // 1024^4 bytes

export interface UpgradeRequest {
  id: string;
  ownerId: string;
  ownerEmail: string;
  ownerName: string;
  planId: string;
  billingCycle: 'monthly' | 'yearly';
  paymentMethod: 'payoza';
  amountBdt: number;
  amountUsd: number;
  note: string;
  payozaOrderId?: string;
  adminNote?: string;
  reviewedBy?: string;
  reviewedAt?: Timestamp;
  status: 'pending' | 'approved' | 'rejected';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  quotaBytes: number;
  usedBytes: number;
  language: Language;
  theme: ThemeMode;
  isSuspended?: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface FolderItem {
  id: string;
  name: string;
  parentId: string;
  ownerId: string;
  color: FolderColor;
  isStarred: boolean;
  isTrashed: boolean;
  trashedAt?: Timestamp;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface FileItem {
  id: string;
  name: string;
  originalName: string;
  folderId: string;
  ownerId: string;
  mimeType: string;
  category: FileCategory;
  sizeBytes: number;
  storageKey: string;
  isStarred: boolean;
  isTrashed: boolean;
  hasActiveShare: boolean;
  isApiFile?: boolean;
  trashedAt?: Timestamp;
  lastViewedAt?: Timestamp;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ShareLink {
  shareCode: string;
  fileId: string;
  storageKey: string;
  ownerId: string;
  ownerName: string;
  fileName: string;
  mimeType: string;
  category: FileCategory;
  sizeBytes: number;
  hasPassword: boolean;
  allowDownload: boolean;
  expiresAt?: Timestamp;
  isActive: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SharedFolderFile {
  storageKey: string;
  name: string;
  mimeType: string;
  category: FileCategory;
  sizeBytes: number;
}

export interface FolderShare {
  shareCode: string;
  folderId: string;
  ownerId: string;
  ownerName: string;
  folderName: string;
  fileCount: number;
  totalBytes: number;
  hasPassword: boolean;
  allowDownload: boolean;
  expiresAt?: Timestamp;
  isActive: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type CollabRole = 'viewer' | 'editor';

export interface Collaborator {
  id: string;
  fileId: string;
  storageKey: string;
  ownerId: string;
  ownerName: string;
  targetEmail: string;
  role: CollabRole;
  fileName: string;
  mimeType: string;
  category: FileCategory;
  sizeBytes: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface FileVersion {
  versionId: string;
  versionNumber: number;
  sizeBytes: number;
  mimeType: string;
  createdAt: string;
  note: string;
}

export interface PublicShareInfo {
  shareType?: 'file' | 'folder';
  shareCode: string;
  fileName: string;
  ownerName: string;
  mimeType: string;
  category: FileCategory;
  sizeBytes: number;
  fileCount?: number;
  allowDownload: boolean;
  hasPassword: boolean;
  expiresAt: string | null;
  expired: boolean;
  viewCount: number;
  downloadCount: number;
  createdAt: string;
}

export interface UploadTask {
  id: string;
  fileName: string;
  sizeBytes: number;
  progress: number;
  status: 'uploading' | 'saving' | 'done' | 'error';
  error?: string;
}

export function generateSafeId(prefix = 'id'): string {
  const rand = new Uint8Array(8);
  crypto.getRandomValues(rand);
  const hex = Array.from(rand, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${Date.now().toString(36)}_${hex}`;
}

export function generateShareCode(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const rand = new Uint8Array(10);
  crypto.getRandomValues(rand);
  return Array.from(rand, (b) => chars[b % chars.length]).join('');
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 10 || idx === 0 ? val.toFixed(val % 1 === 0 ? 0 : 1) : val.toFixed(2)} ${units[idx]}`;
}

export function formatDate(ts: Timestamp | string | undefined, _lang: Language = 'en'): string {
  if (!ts) return '—';
  let date: Date;
  if (typeof ts === 'string') {
    date = new Date(ts);
  } else if (typeof ts.toDate === 'function') {
    date = ts.toDate();
  } else {
    return '—';
  }
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatShortDate(ts: Timestamp | string | undefined, _lang: Language = 'en'): string {
  if (!ts) return '—';
  let date: Date;
  if (typeof ts === 'string') {
    date = new Date(ts);
  } else if (typeof ts.toDate === 'function') {
    date = ts.toDate();
  } else {
    return '—';
  }
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

export function getFolderColorStyle(color: FolderColor): { icon: string; bg: string; swatch: string } {
  switch (color) {
    case 'emerald':
      return { icon: 'text-emerald-600 dark:text-emerald-400', bg: 'bg-emerald-500/10', swatch: 'bg-emerald-500' };
    case 'amber':
      return { icon: 'text-amber-600 dark:text-amber-400', bg: 'bg-amber-500/10', swatch: 'bg-amber-500' };
    case 'rose':
      return { icon: 'text-rose-600 dark:text-rose-400', bg: 'bg-rose-500/10', swatch: 'bg-rose-500' };
    case 'indigo':
      return { icon: 'text-indigo-600 dark:text-indigo-400', bg: 'bg-indigo-500/10', swatch: 'bg-indigo-500' };
    case 'slate':
      return { icon: 'text-slate-600 dark:text-slate-300', bg: 'bg-slate-500/10', swatch: 'bg-slate-500' };
    default:
      return { icon: 'text-blue-600 dark:text-blue-400', bg: 'bg-blue-500/10', swatch: 'bg-blue-500' };
  }
}

export function getCategoryColor(category: FileCategory): string {
  switch (category) {
    case 'image':
      return 'text-rose-600 dark:text-rose-400 bg-rose-500/10';
    case 'video':
      return 'text-indigo-600 dark:text-indigo-400 bg-indigo-500/10';
    case 'audio':
      return 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10';
    case 'document':
      return 'text-blue-600 dark:text-blue-400 bg-blue-500/10';
    case 'code':
      return 'text-cyan-700 dark:text-cyan-400 bg-cyan-500/10';
    case 'archive':
      return 'text-amber-700 dark:text-amber-400 bg-amber-500/10';
    default:
      return 'text-slate-600 dark:text-slate-300 bg-slate-500/10';
  }
}

export function getCategoryBarColor(category: FileCategory): string {
  switch (category) {
    case 'video':
      return 'bg-indigo-500';
    case 'image':
      return 'bg-rose-500';
    case 'document':
      return 'bg-blue-500';
    case 'audio':
      return 'bg-emerald-500';
    case 'code':
      return 'bg-cyan-500';
    case 'archive':
      return 'bg-amber-500';
    default:
      return 'bg-slate-400';
  }
}

export function isTextPreviewable(mimeType: string, name: string): boolean {
  const lowerMime = (mimeType || '').toLowerCase();
  const ext = name.slice(name.lastIndexOf('.')).toLowerCase();
  if (lowerMime.startsWith('text/') || lowerMime.includes('json') || lowerMime.includes('xml') || lowerMime.includes('javascript')) {
    return true;
  }
  return ['.txt', '.md', '.json', '.csv', '.js', '.ts', '.tsx', '.jsx', '.css', '.html', '.py', '.sql', '.yml', '.yaml', '.sh', '.log'].includes(ext);
}

import {
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileText,
  FileVideo,
  Folder,
} from 'lucide-react';
import type { FileCategory, FolderColor } from '../lib/types';
import { getCategoryColor, getFolderColorStyle } from '../lib/types';

export function CategoryGlyph({
  category,
  className = 'w-5 h-5',
}: {
  category: FileCategory;
  className?: string;
}) {
  switch (category) {
    case 'image':
      return <FileImage className={className} />;
    case 'video':
      return <FileVideo className={className} />;
    case 'audio':
      return <FileAudio className={className} />;
    case 'document':
      return <FileText className={className} />;
    case 'archive':
      return <FileArchive className={className} />;
    case 'code':
      return <FileCode className={className} />;
    default:
      return <File className={className} />;
  }
}

export function CategoryIconBadge({
  category,
  size = 'md',
}: {
  category: FileCategory;
  size?: 'sm' | 'md' | 'lg';
}) {
  const color = getCategoryColor(category);
  const box = size === 'sm' ? 'w-8 h-8 rounded-lg' : size === 'lg' ? 'w-12 h-12 rounded-xl' : 'w-10 h-10 rounded-lg';
  const iconSize = size === 'sm' ? 'w-4 h-4' : size === 'lg' ? 'w-6 h-6' : 'w-5 h-5';
  return (
    <div className={`${box} ${color} flex items-center justify-center shrink-0`}>
      <CategoryGlyph category={category} className={iconSize} />
    </div>
  );
}

export function FolderIconBadge({
  color,
  size = 'md',
}: {
  color: FolderColor;
  size?: 'sm' | 'md' | 'lg';
}) {
  const style = getFolderColorStyle(color);
  const box = size === 'sm' ? 'w-8 h-8 rounded-lg' : size === 'lg' ? 'w-12 h-12 rounded-xl' : 'w-10 h-10 rounded-lg';
  const iconSize = size === 'sm' ? 'w-4 h-4' : size === 'lg' ? 'w-6 h-6' : 'w-5 h-5';
  return (
    <div className={`${box} ${style.bg} ${style.icon} flex items-center justify-center shrink-0`}>
      <Folder className={iconSize} fill="currentColor" fillOpacity={0.22} />
    </div>
  );
}

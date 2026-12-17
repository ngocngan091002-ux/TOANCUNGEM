import { LearningMaterial } from '../types';

export type MaterialFilterCategory = 'all' | 'image' | 'video' | 'document';

export const MATERIAL_FILTER_TABS: { id: MaterialFilterCategory; label: string; icon: string }[] = [
  { id: 'all', label: 'Tất cả', icon: '📚' },
  { id: 'image', label: 'Hình ảnh trọng tâm', icon: '🖼️' },
  { id: 'video', label: 'Video bài giảng', icon: '🎬' },
  { id: 'document', label: 'Slide / Tài liệu', icon: '📄' }
];

export function getMaterialCategory(m: LearningMaterial): Exclude<MaterialFilterCategory, 'all'> {
  const url = (m.file_url || '').toLowerCase();
  const type = (m.file_type || '').toLowerCase();

  if (type === 'video' || /\.(mp4|webm|mov|avi|mkv)(\?|$)/i.test(url)) {
    return 'video';
  }
  if (type === 'image' || /\.(png|jpe?g|gif|webp|svg|bmp)(\?|$)/i.test(url)) {
    return 'image';
  }
  return 'document';
}

export function getMaterialBadgeLabel(m: LearningMaterial): string {
  const cat = getMaterialCategory(m);
  if (cat === 'image') return '🖼️ Hình ảnh';
  if (cat === 'video') return '🎬 Video';
  const url = (m.file_url || '').toLowerCase();
  const type = (m.file_type || '').toLowerCase();
  if (type === 'ppt' || /\.pptx?(\?|$)/i.test(url)) return '📊 Slide';
  if (url.includes('.pdf')) return '📕 PDF';
  return '📄 Tài liệu';
}

export function filterLearningMaterials(
  materials: LearningMaterial[],
  category: MaterialFilterCategory,
  searchQuery: string = ''
): LearningMaterial[] {
  const cleanSearch = searchQuery.trim().toLowerCase();
  return materials.filter(m => {
    const matchCategory = category === 'all' || getMaterialCategory(m) === category;
    if (!matchCategory) return false;
    if (!cleanSearch) return true;
    const title = (m.title || '').toLowerCase();
    const desc = (m.description || '').toLowerCase();
    return title.includes(cleanSearch) || desc.includes(cleanSearch);
  });
}

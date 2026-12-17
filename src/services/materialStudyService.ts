import { supabaseAdmin, addStudentPointLog } from './supabase';
import { LearningMaterial, PointLogRecord } from '../types';

export interface MaterialStudyRecord {
  materialId: string;
  studentId: string;
  studentName?: string;
  studentCode?: string;
  studiedAt: string;
}

const ICON_TAG = '📖';

function buildMaterialReason(material: LearningMaterial): string {
  return `Đã học bài giảng: ${material.title} [MAT:${material.id}]`;
}

export function extractMaterialIdFromLog(log: PointLogRecord): string | null {
  const reason = log.reason || '';
  const tagMatch = reason.match(/\[MAT:([^\]]+)\]/);
  if (tagMatch && tagMatch[1]) return tagMatch[1].trim();
  return null;
}

export function cleanReasonForDisplay(reason?: string): string {
  if (!reason) return '';
  return reason.replace(/\s*\[MAT:[^\]]+\]/g, '').trim();
}

/**
 * Tải toàn bộ danh sách lượt học sinh đã xem/học học liệu trong lớp (hỗ trợ phân trang vượt 1000 dòng)
 */
export async function getClassMaterialStudyRecords(
  classId: string,
  materials: LearningMaterial[]
): Promise<MaterialStudyRecord[]> {
  if (!classId || materials.length === 0) return [];

  const titleToId = new Map<string, string>();
  materials.forEach(m => {
    if (m.title) titleToId.set(m.title.trim().toLowerCase(), m.id);
  });

  const PAGE_SIZE = 1000;
  const rows: any[] = [];

  try {
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await supabaseAdmin
        .from('student_points_log')
        .select('id, student_id, student_name, reason, created_at, student:profiles(full_name, student_code)')
        .eq('class_id', classId)
        .ilike('reason', 'Đã học bài giảng:%')
        .order('created_at', { ascending: false })
        .range(from, from + PAGE_SIZE - 1);

      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < PAGE_SIZE) break;
    }
  } catch (err) {
    console.warn('getClassMaterialStudyRecords warning:', err);
  }

  const seen = new Set<string>();
  const records: MaterialStudyRecord[] = [];

  for (const r of rows) {
    const reason: string = r.reason || '';
    const tagMatch = reason.match(/\[MAT:([^\]]+)\]/);
    let matId = tagMatch ? tagMatch[1].trim() : '';

    if (!matId) {
      const plainTitle = reason.replace(/^Đã học bài giảng:\s*/i, '').trim().toLowerCase();
      matId = titleToId.get(plainTitle) || '';
    }
    if (!matId || !r.student_id) continue;

    const dedupeKey = `${matId}_${r.student_id}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    records.push({
      materialId: matId,
      studentId: r.student_id,
      studentName: r.student?.full_name || r.student_name || 'Học sinh',
      studentCode: r.student?.student_code,
      studiedAt: r.created_at || new Date().toISOString()
    });
  }

  return records;
}

/**
 * Ghi nhận học sinh đã xem học liệu và cộng +1 sao chăm chỉ (+1 điểm thi đua) đúng 1 lần duy nhất cho mỗi bài giảng
 */
export async function recordMaterialStudied(params: {
  classId: string;
  material: LearningMaterial;
  studentId: string;
  studentName?: string;
}): Promise<{ alreadyStudied: boolean; log?: PointLogRecord }> {
  const { classId, material, studentId, studentName } = params;
  if (!studentId || !material?.id) return { alreadyStudied: true };

  const localKey = `toan_cung_em_studied_materials_${studentId}`;
  let localList: string[] = [];
  try {
    localList = JSON.parse(localStorage.getItem(localKey) || '[]');
  } catch {}

  // Kiểm tra trên CSDL để chống cộng trùng sao dù đổi thiết bị
  try {
    const { data: existing } = await supabaseAdmin
      .from('student_points_log')
      .select('id')
      .eq('student_id', studentId)
      .ilike('reason', `%[MAT:${material.id}]%`)
      .limit(1);

    if (existing && existing.length > 0) {
      if (!localList.includes(material.id)) {
        localStorage.setItem(localKey, JSON.stringify([...localList, material.id]));
      }
      return { alreadyStudied: true };
    }
  } catch (err) {
    if (localList.includes(material.id)) {
      return { alreadyStudied: true };
    }
  }

  const log = await addStudentPointLog({
    class_id: classId,
    student_id: studentId,
    student_name: studentName || 'Học sinh',
    points_change: 1,
    stars_change: 1,
    reason: buildMaterialReason(material),
    icon: ICON_TAG,
    type: 'reward',
    created_by: studentId
  });

  if (!localList.includes(material.id)) {
    try {
      localStorage.setItem(localKey, JSON.stringify([...localList, material.id]));
    } catch {}
  }

  return { alreadyStudied: false, log };
}

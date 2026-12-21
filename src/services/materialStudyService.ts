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
 * Tải toàn bộ danh sách lượt học sinh đã xem/học học liệu trong lớp
 * (Truy vấn trực tiếp không dùng ambiguous FK embed để tránh lỗi PostgREST PGRST201)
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
        .select('id, class_id, student_id, student_name, reason, created_at')
        .or(`class_id.eq.${classId},class_id.is.null`)
        .ilike('reason', '%Đã học bài giảng:%')
        .order('created_at', { ascending: false })
        .range(from, from + PAGE_SIZE - 1);

      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < PAGE_SIZE) break;
    }
  } catch (err) {
    console.warn('getClassMaterialStudyRecords warning:', err);
  }

  // Tra cứu thông tin họ tên & mã học sinh từ bảng profiles riêng biệt (an toàn 100%)
  const uniqueStudentIds = Array.from(new Set(rows.map(r => r.student_id).filter(Boolean)));
  const profileMap = new Map<string, { full_name?: string; student_code?: string; email?: string; role?: string }>();
  if (uniqueStudentIds.length > 0) {
    try {
      const { data: profs } = await supabaseAdmin
        .from('profiles')
        .select('id, full_name, student_code, email, role')
        .in('id', uniqueStudentIds);
      (profs || []).forEach((p: any) => profileMap.set(p.id, p));
    } catch {}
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

    // Bỏ qua bản ghi thử nghiệm của tài khoản Giáo viên / Quản trị viên để không làm lệch sĩ số 32 học sinh
    const prof = profileMap.get(r.student_id);
    if (prof && (prof.role === 'teacher' || prof.role === 'admin' || prof.email === 'ngocngan091002@gmail.com')) {
      continue;
    }

    const dedupeKey = `${matId}_${r.student_id}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    records.push({
      materialId: matId,
      studentId: r.student_id,
      studentName: prof?.full_name || r.student_name || 'Học sinh',
      studentCode: prof?.student_code,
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
  studentEmail?: string;
  studentCode?: string;
  isTeacherPreview?: boolean;
}): Promise<{ alreadyStudied: boolean; log?: PointLogRecord }> {
  const { classId, material, studentId, studentName, studentEmail, studentCode, isTeacherPreview } = params;
  if (!studentId || !material?.id) return { alreadyStudied: true };

  const localKey = `toan_cung_em_studied_materials_${studentId}`;
  let localList: string[] = [];
  try {
    localList = JSON.parse(localStorage.getItem(localKey) || '[]');
  } catch {}

  // Nếu Giáo viên đang dùng chế độ Xem thử giao diện Học sinh -> chỉ lưu thử nghiệm cục bộ, không cộng điểm vào sĩ số lớp
  if (isTeacherPreview) {
    if (!localList.includes(material.id)) {
      try {
        localStorage.setItem(localKey, JSON.stringify([...localList, material.id]));
      } catch {}
    }
    return { alreadyStudied: false };
  }

  // Chuẩn hóa UUID thật của học sinh trong bảng profiles (theo id, email hoặc student_code)
  const isUuid = (val?: string) => !!val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim());
  let resolvedStudentId = studentId;
  let resolvedName = studentName || 'Học sinh';

  try {
    const orParts: string[] = [];
    if (isUuid(studentId)) orParts.push(`id.eq.${studentId.trim()}`);
    if (studentEmail && studentEmail.trim()) orParts.push(`email.ilike.${studentEmail.trim()}`);
    if (studentCode && studentCode.trim()) orParts.push(`student_code.ilike.${studentCode.trim()}`);

    if (orParts.length > 0) {
      const { data: prof } = await supabaseAdmin
        .from('profiles')
        .select('id, full_name')
        .or(orParts.join(','))
        .maybeSingle();
      if (prof?.id) {
        resolvedStudentId = prof.id;
        if (prof.full_name) resolvedName = prof.full_name;
      }
    }
  } catch {}

  // Kiểm tra trực tiếp trên CSDL để chống cộng trùng sao dù đổi thiết bị
  try {
    const { data: existing } = await supabaseAdmin
      .from('student_points_log')
      .select('id')
      .eq('student_id', resolvedStudentId)
      .ilike('reason', `%[MAT:${material.id}]%`)
      .limit(1);

    if (existing && existing.length > 0) {
      if (!localList.includes(material.id)) {
        try {
          localStorage.setItem(localKey, JSON.stringify([...localList, material.id]));
        } catch {}
      }
      return { alreadyStudied: true };
    }
  } catch (err) {
    if (localList.includes(material.id)) {
      return { alreadyStudied: true };
    }
  }

  const log = await addStudentPointLog({
    class_id: classId || '38546e64-1664-4fed-b1ca-82fbe5e2d194',
    student_id: resolvedStudentId,
    student_name: resolvedName,
    points_change: 1,
    stars_change: 1,
    reason: buildMaterialReason(material),
    icon: ICON_TAG,
    type: 'reward',
    created_by: resolvedStudentId
  });

  if (!localList.includes(material.id)) {
    try {
      localStorage.setItem(localKey, JSON.stringify([...localList, material.id]));
    } catch {}
  }

  return { alreadyStudied: false, log };
}

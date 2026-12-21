import { supabaseAdmin } from './supabase';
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
 * Tra cứu chính xác Profile UUID của học sinh trong bảng profiles
 * (Cùng một cơ chế tuần tự 100% như markTaskCompleted của Nhiệm vụ hằng ngày)
 */
export async function resolveValidStudentProfile(params: {
  studentId?: string;
  email?: string;
  studentCode?: string;
  fullName?: string;
}): Promise<{ id: string; full_name: string; student_code?: string; role?: string } | null> {
  const { studentId, email, studentCode, fullName } = params;
  const isUuid = (id?: string) => !!id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id.trim());

  // 1. Theo UUID trực tiếp trong bảng profiles
  if (isUuid(studentId)) {
    const { data: byId } = await supabaseAdmin
      .from('profiles')
      .select('id, full_name, student_code, role')
      .eq('id', studentId!.trim())
      .maybeSingle();
    if (byId && byId.role === 'student') return byId;
  }

  // 2. Theo Email (khắc phục triệt để trường hợp Auth UUID khác Profile UUID)
  if (email && email.trim()) {
    const cleanEmail = email.trim().toLowerCase();
    const { data: byEmail } = await supabaseAdmin
      .from('profiles')
      .select('id, full_name, student_code, role')
      .ilike('email', cleanEmail)
      .maybeSingle();
    if (byEmail && byEmail.role === 'student') return byEmail;

    // Trường hợp đăng nhập bằng email dạng mã học sinh (hs2026_01@...)
    const codePart = cleanEmail.includes('@') ? cleanEmail.split('@')[0] : cleanEmail;
    if (codePart) {
      const { data: byEmailCode } = await supabaseAdmin
        .from('profiles')
        .select('id, full_name, student_code, role')
        .ilike('student_code', codePart)
        .maybeSingle();
      if (byEmailCode && byEmailCode.role === 'student') return byEmailCode;
    }
  }

  // 3. Theo Mã học sinh (student_code)
  if (studentCode && studentCode.trim()) {
    const { data: byCode } = await supabaseAdmin
      .from('profiles')
      .select('id, full_name, student_code, role')
      .ilike('student_code', studentCode.trim())
      .maybeSingle();
    if (byCode && byCode.role === 'student') return byCode;
  }

  // 4. Theo Họ và Tên học sinh
  if (fullName && fullName.trim()) {
    const { data: byName } = await supabaseAdmin
      .from('profiles')
      .select('id, full_name, student_code, role')
      .eq('role', 'student')
      .ilike('full_name', fullName.trim())
      .maybeSingle();
    if (byName) return byName;
  }

  return null;
}

/**
 * Tải toàn bộ danh sách lượt học sinh đã xem/học học liệu trong lớp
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
 * Ghi nhận học sinh đã xem học liệu (xác nhận CSDL lưu thành công 100% như markTaskCompleted)
 */
export async function recordMaterialStudied(params: {
  classId: string;
  material: LearningMaterial;
  studentId: string;
  studentName?: string;
  studentEmail?: string;
  studentCode?: string;
  isTeacherPreview?: boolean;
}): Promise<{ savedToDb: boolean; alreadyStudied: boolean; log?: PointLogRecord }> {
  const { classId, material, studentId, studentName, studentEmail, studentCode, isTeacherPreview } = params;
  if (!studentId || !material?.id) return { savedToDb: false, alreadyStudied: true };

  if (isTeacherPreview) {
    return { savedToDb: false, alreadyStudied: false };
  }

  // 1. Phân giải chính xác Profile UUID thật của học sinh (y hệt Nhiệm vụ hằng ngày)
  const validProfile = await resolveValidStudentProfile({
    studentId,
    email: studentEmail,
    studentCode,
    fullName: studentName
  });

  if (!validProfile?.id) {
    console.error('recordMaterialStudied: Không tìm thấy hồ sơ học sinh hợp lệ cho', { studentId, studentEmail, studentCode, studentName });
    return { savedToDb: false, alreadyStudied: false };
  }

  // 2. Kiểm tra trực tiếp trên CSDL Supabase (Nguồn sự thật duy nhất - không dùng localStorage để chặn nhầm)
  const { data: existing, error: checkErr } = await supabaseAdmin
    .from('student_points_log')
    .select('id, class_id, student_id, student_name, points_change, stars_change, reason, icon, type, created_at')
    .eq('student_id', validProfile.id)
    .ilike('reason', `%[MAT:${material.id}]%`)
    .limit(1);

  if (!checkErr && existing && existing.length > 0) {
    return { savedToDb: true, alreadyStudied: true, log: existing[0] as PointLogRecord };
  }

  // 3. Chèn trực tiếp vào bảng student_points_log với UUID chuẩn của profiles
  const insertPayload = {
    class_id: classId || '38546e64-1664-4fed-b1ca-82fbe5e2d194',
    student_id: validProfile.id,
    student_name: validProfile.full_name || studentName || 'Học sinh',
    points_change: 1,
    stars_change: 1,
    reason: buildMaterialReason(material),
    icon: ICON_TAG,
    type: 'reward' as const,
    created_by: validProfile.id,
    created_at: new Date().toISOString()
  };

  const { data: inserted, error: insErr } = await supabaseAdmin
    .from('student_points_log')
    .insert([insertPayload])
    .select()
    .single();

  if (insErr || !inserted) {
    console.error('recordMaterialStudied DB insert error:', insErr);
    return { savedToDb: false, alreadyStudied: false };
  }

  return { savedToDb: true, alreadyStudied: false, log: inserted as PointLogRecord };
}

/**
 * Tự động đồng bộ bù các học liệu đã lưu trong localStorage trên máy học sinh lên CSDL Supabase
 * (Giúp khôi phục 100% các lượt học sinh đã bấm xem trước đây lên giao diện Giáo viên mà không bị mất hay trùng)
 */
export async function syncLocalStudiedMaterialsToDb(params: {
  classId: string;
  materials: LearningMaterial[];
  studentId: string;
  studentName?: string;
  studentEmail?: string;
  studentCode?: string;
  existingDbMaterialIds: string[];
  isTeacherPreview?: boolean;
}): Promise<string[]> {
  const {
    classId,
    materials,
    studentId,
    studentName,
    studentEmail,
    studentCode,
    existingDbMaterialIds,
    isTeacherPreview
  } = params;

  if (!studentId || isTeacherPreview || materials.length === 0) {
    return existingDbMaterialIds;
  }

  // Quét tất cả khóa toan_cung_em_studied_materials_* trên thiết bị hiện tại của học sinh
  // (phòng trường hợp trước khi vá lỗi Auth ID và Profile ID khác nhau)
  const localIds = new Set<string>();
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('toan_cung_em_studied_materials_')) {
        const arr = JSON.parse(localStorage.getItem(k) || '[]');
        if (Array.isArray(arr)) {
          arr.forEach((id: string) => id && localIds.add(id));
        }
      }
    }
  } catch {}

  const syncedSet = new Set<string>(existingDbMaterialIds);
  for (const matId of localIds) {
    if (syncedSet.has(matId)) continue;
    const mat = materials.find(m => m.id === matId);
    if (!mat) continue;

    const res = await recordMaterialStudied({
      classId,
      material: mat,
      studentId,
      studentName,
      studentEmail,
      studentCode,
      isTeacherPreview: false
    });

    if (res.savedToDb) {
      syncedSet.add(matId);
    }
  }

  return Array.from(syncedSet);
}

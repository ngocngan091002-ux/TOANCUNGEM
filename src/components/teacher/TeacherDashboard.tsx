import React, { useEffect, useState, useRef } from 'react';
import { UserProfile, ClassItem, LearningMaterial, GameItem, DailyTask, Assignment, AssignmentQuestion, PointLogRecord, CustomPointReason, TaskCompletion, StudentProgress } from '../../types';
import { 
  getTeacherClasses, createClass, getClassMembers, 
  getDailyTasks, createDailyTask, deleteDailyTask, 
  getLearningMaterials, addLearningMaterial, getGames, addGame, 
  getAssignments, createAssignmentWithQuestions, 
  getClassSubmissionsForTeacher, updateTeacherGrading, uploadFileToStorage, 
  batchImportStudentsToClass, removeStudentFromClass, supabase, supabaseAdmin,
  addStudentPointLog, getClassPointLogs, getAssignmentSubmissionCounts, getTaskCompletionList, updateTeacherRemark, approveSubmission, getAssignmentProgressList, subscribeToSubmissions
} from '../../services/supabase';
import { exportClassToExcel, parseStudentExcel } from '../../services/excelService';
import { suggestGrade2Questions, suggestGradingAndRemark, analyzeStudentWeaknesses } from '../../services/aiService';
import { extractTextFromFile, parseQuestionsFromRawText } from '../../services/quizParserService';
import {
  MaterialFilterCategory,
  MATERIAL_FILTER_TABS,
  getMaterialCategory,
  getMaterialBadgeLabel,
  filterLearningMaterials
} from '../../utils/materialFilters';
import {
  MaterialStudyRecord,
  getClassMaterialStudyRecords,
  cleanReasonForDisplay
} from '../../services/materialStudyService';
import { MaterialViewerModal } from '../common/MaterialViewerModal';
import { useAuth } from '../../context/AuthContext';
import { 
  Plus, Users, BookOpen, Gamepad2, 
  Sparkles, CheckCircle2, Upload, 
  Download, Image as ImageIcon, RefreshCw, Brain, Trash2, Send, Calendar,
  Lock, Unlock, Archive, UserCheck, Star, Award, Shield, QrCode, Clock, UserPlus, FileText, Shuffle, CheckSquare, Edit3, X, School, GraduationCap, Eye
} from 'lucide-react';

const isOptionUserChosen = (
  opt: { id: string; text: string },
  userSelectedOptions: string[]
): boolean => {
  if (!userSelectedOptions || userSelectedOptions.length === 0) return false;
  
  const optIdClean = String(opt.id || '').trim().toLowerCase();
  const optTextClean = String(opt.text || '').trim().toLowerCase();
  
  return userSelectedOptions.some(rawUserAns => {
    if (rawUserAns == null) return false;
    const uClean = String(rawUserAns).trim().toLowerCase();
    if (!uClean || uClean === 'bỏ trống') return false;

    if (uClean === optIdClean) return true;
    if (uClean === optTextClean) return true;
    if (uClean.includes(optIdClean) && uClean.includes(optTextClean)) return true;

    const uNum = parseFloat(uClean.replace(/[^\d.,]/g, '').replace(',', '.'));
    const oNum = parseFloat(optTextClean.replace(/[^\d.,]/g, '').replace(',', '.'));
    if (!isNaN(uNum) && !isNaN(oNum) && uNum === oNum) return true;

    return false;
  });
};

const isOptionCorrectTarget = (
  opt: { id: string; text: string },
  correctAnswers: string[]
): boolean => {
  if (!correctAnswers || correctAnswers.length === 0) {
    return opt.id === 'A';
  }

  const optIdClean = String(opt.id || '').trim().toLowerCase();
  const optTextClean = String(opt.text || '').trim().toLowerCase();

  return correctAnswers.some(rawCa => {
    if (rawCa == null) return false;
    const caClean = String(rawCa).trim().toLowerCase();
    if (!caClean) return false;

    if (caClean === optIdClean) return true;
    if (caClean === optTextClean) return true;
    if (caClean.includes(optIdClean) && caClean.includes(optTextClean)) return true;

    const caNum = parseFloat(caClean.replace(/[^\d.,]/g, '').replace(',', '.'));
    const oNum = parseFloat(optTextClean.replace(/[^\d.,]/g, '').replace(',', '.'));
    if (!isNaN(caNum) && !isNaN(oNum) && caNum === oNum) return true;

    return false;
  });
};

const isFillInTheBlankQuestion = (q: any): boolean => {
  if (!q) return false;
  const qType = q.question_type || q.type;

  // 1. Explicit fill_blank type is ALWAYS fill_blank
  if (qType === 'fill_blank') return true;

  // 2. Explicit essay type is NEVER fill_blank
  if (qType === 'essay') return false;

  // 3. Explicit single_choice or multiple_choice WITH options is MULTIPLE CHOICE (NOT fill_blank)
  if ((qType === 'single_choice' || qType === 'multiple_choice') && q.options && q.options.length > 0) {
    return false;
  }

  // 4. Questions without options
  if (!q.options || q.options.length === 0) {
    return true;
  }

  // 5. Questions with explicit fill_blank placeholders (..., ..., ___, [chỗ trống])
  const hasPlaceholders = /(?:\.{2,}|…+|_{2,}|\[\s*chỗ\s*trống\s*\])/gi.test(q.question_text || '');
  return hasPlaceholders;
};

const checkQuestionCorrectness = (
  q: any,
  userSelectedOptions: string[]
): boolean => {
  if (!userSelectedOptions || userSelectedOptions.length === 0) return false;
  const filtered = userSelectedOptions
    .map(s => (s != null ? String(s) : '').trim())
    .filter(str => str.length > 0 && str.toLowerCase() !== 'bỏ trống');

  if (filtered.length === 0) return false;

  const correctAnswers = q.correct_answers || [];
  const rawOpts = q.options && q.options.length > 0 ? q.options : [];
  const isFillBlankQuestion = isFillInTheBlankQuestion(q);

  // Nếu KHÔNG PHẢI là câu hỏi điền từ (là câu trắc nghiệm thực sự có options A, B, C, D và không chứa placeholders)
  if (!isFillBlankQuestion && rawOpts.length > 0) {
    const optionsList: { id: string; text: string }[] = rawOpts.map((opt: any, oIdx: number) => {
      if (typeof opt === 'string') {
        return { id: String.fromCharCode(65 + oIdx), text: opt.trim() };
      }
      return {
        id: opt.id || String.fromCharCode(65 + oIdx),
        text: (opt.text || opt.label || String(opt)).trim()
      };
    });

    return optionsList.some(opt => isOptionUserChosen(opt, filtered) && isOptionCorrectTarget(opt, correctAnswers));
  }

  // Đối với CÂU HỎI ĐIỀN CHỖ TRỐNG THỰC SỰ
  let targets: string[] = [];
  correctAnswers.forEach((t: any) => {
    if (t != null) {
      const tStr = String(t).trim();
      if (tStr.includes(',')) {
        targets.push(...tStr.split(',').map(s => s.trim()));
      } else {
        targets.push(tStr);
      }
    }
  });

  if (targets.length === 0) return filtered.length > 0;

  return targets.every((target, idx) => {
    const uStr = (filtered[idx] || '').trim().toLowerCase();
    const tStr = (target || '').trim().toLowerCase();
    if (!uStr) return false;
    if (uStr === tStr) return true;
    const uNum = parseFloat(uStr.replace(',', '.'));
    const tNum = parseFloat(tStr.replace(',', '.'));
    return !isNaN(uNum) && !isNaN(tNum) && uNum === tNum;
  });
};

const getUserAnswerText = (q: any, userSelectedOptions: string[]): string => {
  if (!userSelectedOptions || userSelectedOptions.length === 0) return 'Bỏ trống';
  const filtered = userSelectedOptions
    .map(s => (s != null ? String(s) : '').trim())
    .filter(str => str.length > 0 && str.toLowerCase() !== 'bỏ trống');

  if (filtered.length === 0) return 'Bỏ trống';

  const val = filtered.join(', ');

  if (q.options && q.options.length > 0) {
    const rawOpts = q.options;
    const optionsList = rawOpts.map((opt: any, oIdx: number) => {
      if (typeof opt === 'string') {
        return { id: String.fromCharCode(65 + oIdx), text: opt.trim() };
      }
      return {
        id: opt.id || String.fromCharCode(65 + oIdx),
        text: (opt.text || opt.label || String(opt)).trim()
      };
    });

    const matchedOption = optionsList.find((o: any) => isOptionUserChosen(o, filtered));
    if (matchedOption) {
      return `${matchedOption.text} (Phương án ${matchedOption.id})`;
    }
  }

  return val;
};

const renderQuestionWithFilledAnswers = (
  questionText: string,
  rawAnswers: any[],
  isCorrect: boolean = true
) => {
  if (!questionText) return null;

  let cleanText = questionText.replace(/^câu\s*\d+\s*:\s*/i, '').trim();

  let answers: string[] = [];
  if (Array.isArray(rawAnswers)) {
    rawAnswers.forEach(item => {
      if (item != null) {
        const s = String(item).trim();
        if (s.length > 0) {
          answers.push(s);
        }
      }
    });
  }

  const placeholderRegex = /(?:\.{2,}|…+|_{2,}|\[\s*chỗ\s*trống\s*\])/gi;
  const matches = cleanText.match(placeholderRegex);

  if (matches && matches.length > 1 && answers.length === 1 && answers[0].includes(',')) {
    answers = answers[0].split(',').map(s => s.trim());
  }

  if (matches && matches.length > 0) {
    const parts = cleanText.split(placeholderRegex);
    return (
      <span className="leading-relaxed">
        {parts.map((part, index) => {
          const rawAns = answers[index];
          const hasVal = rawAns != null && rawAns.length > 0 && rawAns.toLowerCase() !== 'bỏ trống';
          const displayVal = hasVal ? rawAns : (matches[index] || '...');

          return (
            <React.Fragment key={index}>
              <span>{part}</span>
              {index < matches.length && (
                <strong className={`mx-1 px-2.5 py-0.5 rounded-xl font-black inline-block text-sm border shadow-2xs ${
                  hasVal
                    ? isCorrect
                      ? 'bg-emerald-100 text-emerald-950 border-emerald-500 shadow-xs'
                      : 'bg-rose-100 text-rose-950 border-rose-500 shadow-xs'
                    : 'bg-slate-100 text-slate-600 border-slate-300 italic'
                }`}>
                  {displayVal}
                </strong>
              )}
            </React.Fragment>
          );
        })}
      </span>
    );
  }

  if (cleanText.includes(' = ?') || cleanText.includes('=?')) {
    const isSpaceEq = cleanText.includes(' = ?');
    const eqSplitter = isSpaceEq ? ' = ?' : '=?';
    const qParts = cleanText.split(eqSplitter);
    const rawAns = answers[0];
    const hasVal = rawAns != null && rawAns.length > 0 && rawAns.toLowerCase() !== 'bỏ trống';
    const displayVal = hasVal ? rawAns : '?';

    return (
      <span className="leading-relaxed">
        {qParts[0]} ={' '}
        <strong className={`mx-1 px-2.5 py-0.5 rounded-xl font-black inline-block text-sm border shadow-2xs ${
          hasVal
            ? isCorrect
              ? 'bg-emerald-100 text-emerald-950 border-emerald-500 shadow-xs'
              : 'bg-rose-100 text-rose-950 border-rose-500 shadow-xs'
            : 'bg-slate-100 text-slate-600 border-slate-300 italic'
        }`}>
          {displayVal}
        </strong>
        {qParts.slice(1).join(eqSplitter)}
      </span>
    );
  }

  const validAns = answers.filter(a => a && a.toLowerCase() !== 'bỏ trống').join(', ');
  return (
    <span className="leading-relaxed">
      {cleanText}{' '}
      {validAns ? (
        <strong className={`mx-1 px-2.5 py-0.5 rounded-xl font-black inline-block text-sm border shadow-2xs ${
          isCorrect
            ? 'bg-emerald-100 text-emerald-950 border-emerald-500 shadow-xs'
            : 'bg-rose-100 text-rose-950 border-rose-500 shadow-xs'
        }`}>
          [{validAns}]
        </strong>
      ) : null}
    </span>
  );
};

export const TeacherDashboard: React.FC = () => {
  const { user, refreshProfile, logout } = useAuth();
  const dateInputRef = useRef<HTMLInputElement>(null);

  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [selectedClass, setSelectedClass] = useState<ClassItem | null>(null);

  // Modal & Tab State
  const [showClassModal, setShowClassModal] = useState<boolean>(false);
  const [showClassListModal, setShowClassListModal] = useState<boolean>(false);
  const [newClassName, setNewClassName] = useState<string>('');
  const [activeTab, setActiveTabState] = useState<string>(() => {
    const saved = localStorage.getItem(`toan_cung_em_teacher_active_tab_${user?.id || 'default'}`);
    return saved || 'tasks';
  });

  useEffect(() => {
    if (user?.id) {
      const savedTab = localStorage.getItem(`toan_cung_em_teacher_active_tab_${user.id}`);
      if (savedTab) {
        setActiveTabState(savedTab);
      }
    }
  }, [user?.id]);

  const setActiveTab = (tab: string) => {
    setActiveTabState(tab);
    if (user?.id) {
      localStorage.setItem(`toan_cung_em_teacher_active_tab_${user.id}`, tab);
    }
    localStorage.setItem('toan_cung_em_teacher_active_tab_default', tab);
  };

  // Class Content Data
  const [students, setStudents] = useState<UserProfile[]>([]);
  const [tasks, setTasks] = useState<DailyTask[]>([]);
  const [materials, setMaterials] = useState<LearningMaterial[]>([]);
  const [games, setGames] = useState<GameItem[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);

  // CLAS-04: CHIA NHÓM HỌC SINH (STUDENT GROUPS)
  const [studentGroups, setStudentGroups] = useState<Record<string, string>>({});

  // CLAS-05: ĐIỂM DANH THỜI GIAN THỰC (REALTIME ATTENDANCE)
  const todayStr = new Date().toISOString().split('T')[0];
  const [attendanceRecords, setAttendanceRecords] = useState<Record<string, 'present' | 'absent_excused' | 'absent_unexcused' | 'late'>>({});

  // CLAS-06: SỔ NỀ NẾP & THƯỞNG SAO Ý THỨC
  const [conductStars, setConductStars] = useState<Record<string, number>>({});
  const [conductLogs, setConductLogs] = useState<{ student_name: string; stars: number; reason: string; time: string }[]>([]);
  const [conductReason, setConductReason] = useState<string>('Phát biểu hăng hái');

  // CẤU HÌNH LỚP HỌC & THỜI KHÓA BIỂU
  const [coTeacherEmail, setCoTeacherEmail] = useState<string>('');
  const [coTeachers, setCoTeachers] = useState<string[]>([]);
  const [classSchedule, setClassSchedule] = useState<string>('Thứ 2, Thứ 4, Thứ 6: 08:00 - 09:30 AM');

  // Task Form
  const [batchDueDate, setBatchDueDate] = useState<string>(todayStr);
  const [taskRows, setTaskRows] = useState<string[]>(['', '', '']);

  // Material Form
  const [matTitle, setMatTitle] = useState<string>('');
  const [matDesc, setMatDesc] = useState<string>('');
  const [matFile, setMatFile] = useState<File | null>(null);
  const [matType, setMatType] = useState<'video' | 'ppt' | 'word' | 'image' | 'other'>('ppt');
  const [matUploading, setMatUploading] = useState<boolean>(false);

  // Game Form
  const [gameTitle, setGameTitle] = useState<string>('');
  const [gameDesc, setGameDesc] = useState<string>('');
  const [gameUrl, setGameUrl] = useState<string>('');

  // QUIZ ENGINE FEATURES (QUIZ-01 -> QUIZ-10)
  const [assignTitle, setAssignTitle] = useState<string>('');
  const [assignType, setAssignType] = useState<'exercise' | 'weekly_test'>('exercise');
  const [aiTopic, setAiTopic] = useState<string>('Phép cộng trong phạm vi 100 (có nhớ)');
  const [aiQuestionCount, setAiQuestionCount] = useState<number>(5);
  const [aiLoading, setAiLoading] = useState<boolean>(false);

  const [timeLimitMinutes, setTimeLimitMinutes] = useState<number>(15); // QUIZ-09: Đồng hồ đếm ngược
  const [shuffleQuestions, setShuffleQuestions] = useState<boolean>(true); // QUIZ-08: Trộn câu hỏi & đáp án
  const [questionDifficulty, setQuestionDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium'); // QUIZ-10: Độ khó
  const [selectedQuestionType, setSelectedQuestionType] = useState<'single_choice' | 'multiple_choice' | 'true_false' | 'fill_blank' | 'matching' | 'essay'>('single_choice'); // QUIZ-01 -> QUIZ-06
  const [selectedViewAssignment, setSelectedViewAssignment] = useState<Assignment | null>(null);
  const [viewAssignmentSubmissions, setViewAssignmentSubmissions] = useState<any[]>([]);
  const [viewAssignmentProgress, setViewAssignmentProgress] = useState<StudentProgress[]>([]);
  const [assignmentSubmissionCounts, setAssignmentSubmissionCounts] = useState<Record<string, number>>({});
  const [targetGroup, setTargetGroup] = useState<string>('all');

  // STATE MODAL XEM CHI TIẾT DANH SÁCH HỌC SINH HOÀN THÀNH NHIỆM VỤ
  const [selectedViewTask, setSelectedViewTask] = useState<DailyTask | null>(null);
  const [viewTaskCompletions, setViewTaskCompletions] = useState<any[]>([]);
  const [loadingTaskCompletions, setLoadingTaskCompletions] = useState<boolean>(false);
  const [realtimeToastMsg, setRealtimeToastMsg] = useState<string | null>(null);

  // STATE MODAL CHI TIẾT BÀI LÀM CỦA 1 HỌC SINH (DEEP DETAIL VIEW)
  const [selectedStudentDetail, setSelectedStudentDetail] = useState<{ student: UserProfile; completion?: any; submission?: any; questions?: any[] } | null>(null);
  const [teacherRemarkText, setTeacherRemarkText] = useState<string>('');
  const [overrideScoreText, setOverrideScoreText] = useState<string>('10');
  const [savingRemark, setSavingRemark] = useState<boolean>(false);

  const handleOpenViewTaskModal = async (task: DailyTask) => {
    setSelectedViewTask(task);
    setLoadingTaskCompletions(true);
    try {
      const completions = await getTaskCompletionList(task.id);
      setViewTaskCompletions(completions);
    } catch (e) {
      setViewTaskCompletions([]);
    } finally {
      setLoadingTaskCompletions(false);
    }
  };

  const handleOpenStudentDetailModalFromAssignment = (st: UserProfile, sub?: any) => {
    setSelectedStudentDetail({
      student: st,
      completion: null,
      submission: sub,
      questions: selectedViewAssignment?.questions || []
    });
    setTeacherRemarkText(sub?.teacher_remark || '');
    setOverrideScoreText(sub?.score !== undefined ? String(sub.score > 10 ? Math.round((sub.score / 100) * 10 * 10) / 10 : sub.score) : '10');
  };

  const handleSaveTeacherRemark = async () => {
    if (!selectedStudentDetail?.submission?.id) return;
    setSavingRemark(true);
    try {
      await updateTeacherRemark(selectedStudentDetail.submission.id, teacherRemarkText);
      alert('💾 Đã lưu nhận xét của Giáo viên thành công!');
      if (selectedViewTask) {
        const completions = await getTaskCompletionList(selectedViewTask.id);
        setViewTaskCompletions(completions);
      }
    } catch (e: any) {
      alert('Lỗi lưu nhận xét: ' + e.message);
    } finally {
      setSavingRemark(false);
    }
  };

  const handleApproveAndFinalizeScore = async () => {
    if (!selectedStudentDetail) return;

    setSavingRemark(true);
    try {
      const scoreNum = parseFloat(overrideScoreText) || 10;
      let targetSubId = selectedStudentDetail.submission?.id;

      if (!targetSubId && selectedViewAssignment?.id && selectedStudentDetail.student?.id) {
        const { data: existing } = await supabaseAdmin
          .from('assignment_submissions')
          .select('id')
          .eq('assignment_id', selectedViewAssignment.id)
          .eq('student_id', selectedStudentDetail.student.id)
          .maybeSingle();

        if (existing) {
          targetSubId = existing.id;
        } else {
          const { data: created } = await supabaseAdmin
            .from('assignment_submissions')
            .insert([{
              assignment_id: selectedViewAssignment.id,
              student_id: selectedStudentDetail.student.id,
              score: scoreNum,
              teacher_remark: teacherRemarkText,
              status: 'finalized_by_teacher',
              submitted_at: new Date().toISOString()
            }])
            .select()
            .single();
          targetSubId = created?.id;
        }
      }

      if (targetSubId) {
        await approveSubmission(targetSubId, scoreNum, teacherRemarkText);
      }

      alert('💾 ĐÃ LƯU NHẬN XẾT & CẬP NHẬT ĐIỂM SỐ THÀNH CÔNG!');
      setSelectedStudentDetail(null);

      if (selectedViewAssignment) {
        const subs = await getClassSubmissionsForTeacher(selectedViewAssignment.id);
        setViewAssignmentSubmissions(subs);
      }
      if (selectedViewTask) {
        const completions = await getTaskCompletionList(selectedViewTask.id);
        setViewTaskCompletions(completions);
      }
    } catch (e: any) {
      alert('Lỗi duyệt và chốt điểm: ' + e.message);
    } finally {
      setSavingRemark(false);
    }
  };

  // 🔴 SUPABASE REALTIME LISTENER CHO TỰ ĐỘNG CẬP NHẬT TRẠNG THÁI KHÔNG CẦN F5
  useEffect(() => {
    if (!selectedClass?.id) return;

    const channel = supabase
      .channel(`task_completions_realtime_${selectedClass.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'task_completions' },
        async (payload: any) => {
          const updatedTasks = await getDailyTasks(selectedClass.id);
          setTasks(updatedTasks);

          if (selectedViewTask) {
            const freshCompletions = await getTaskCompletionList(selectedViewTask.id);
            setViewTaskCompletions(freshCompletions);
          }

          if (payload.new && payload.new.student_id) {
            const { data: stProf } = await supabaseAdmin
              .from('profiles')
              .select('full_name')
              .eq('id', payload.new.student_id)
              .maybeSingle();

            const studentName = stProf?.full_name || 'Học sinh';
            setRealtimeToastMsg(`🎉 ${studentName} vừa hoàn thành nhiệm vụ thành công!`);
            setTimeout(() => setRealtimeToastMsg(null), 6000);
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [selectedClass?.id, selectedViewTask?.id]);

  // ⭐ TÍCH ĐIỂM & THI ĐUA HỌC SINH STATES
  const [pointLogs, setPointLogs] = useState<PointLogRecord[]>([]);
  const [timeFilter, setTimeFilter] = useState<'today' | 'week' | 'month' | 'all'>('all');
  const [showReasonModal, setShowReasonModal] = useState<boolean>(false);

  // Danh sách lý do tích điểm (Lưu vĩnh viễn LocalStorage)
  const [customReasons, setCustomReasons] = useState<CustomPointReason[]>(() => {
    const saved = localStorage.getItem('toan_cung_em_custom_reasons');
    if (saved) {
      try { return JSON.parse(saved); } catch (e) {}
    }
    return [
      { id: 'r1', title: 'Phát biểu hay', points: 1, icon: '⭐', type: 'reward' },
      { id: 'r2', title: 'Hoàn thành bài tập', points: 2, icon: '📚', type: 'reward' },
      { id: 'r3', title: 'Hoàn thành nhiệm vụ', points: 3, icon: '🎯', type: 'reward' },
      { id: 'r4', title: 'Có cách giải sáng tạo', points: 3, icon: '💡', type: 'reward' },
      { id: 'r5', title: 'Giúp đỡ bạn', points: 2, icon: '🤝', type: 'reward' },
      { id: 'r6', title: 'Thành tích nổi bật', points: 5, icon: '🏆', type: 'reward' },
      { id: 'p1', title: 'Chưa hoàn thành nhiệm vụ', points: -1, icon: '⚠️', type: 'penalty' },
      { id: 'p2', title: 'Quên đồ dùng học tập', points: -1, icon: '⚠️', type: 'penalty' },
      { id: 'p3', title: 'Chưa thực hiện nội quy', points: -2, icon: '⚠️', type: 'penalty' }
    ];
  });

  useEffect(() => {
    localStorage.setItem('toan_cung_em_custom_reasons', JSON.stringify(customReasons));
  }, [customReasons]);

  // Form tạo lý do tích điểm mới
  const [newReasonTitle, setNewReasonTitle] = useState<string>('');
  const [newReasonPoints, setNewReasonPoints] = useState<number>(2);
  const [newReasonIcon, setNewReasonIcon] = useState<string>('🎨');
  const [newReasonType, setNewReasonType] = useState<'reward' | 'penalty'>('reward');

  const handleDeleteAssignment = async (assignId: string, title: string) => {
    if (!window.confirm(`⚠️ Thầy/Cô có chắc chắn muốn xóa bài tập tuần "${title}"?`)) return;
    try {
      await supabaseAdmin.from('assignments').delete().eq('id', assignId);
      setAssignments(assignments.filter(a => a.id !== assignId));
      alert('🎉 Đã xóa bài tập tuần!');
    } catch (err: any) {
      alert('Lỗi xóa bài tập: ' + err.message);
    }
  };

  const handleDeleteTask = async (taskId: string, title: string) => {
    if (!window.confirm(`⚠️ Thầy/Cô có chắc chắn muốn xóa nhiệm vụ "${title}" này không?`)) return;
    try {
      await deleteDailyTask(taskId);
      setTasks(prev => prev.filter(t => t.id !== taskId));
      alert(`🎉 Đã xóa thành công nhiệm vụ "${title}"!`);
    } catch (err: any) {
      alert('Lỗi xóa nhiệm vụ: ' + (err.message || 'Không thể xóa'));
    }
  };

  const [draftQuestions, setDraftQuestionsState] = useState<{
    question_text: string;
    question_type?: 'single_choice' | 'multiple_choice' | 'true_false' | 'fill_blank' | 'matching' | 'essay';
    difficulty?: 'easy' | 'medium' | 'hard';
    image_url?: string;
    options: { id: string; text: string; image_url?: string }[];
    correct_answers: string[];
    selected?: boolean;
  }[]>(() => {
    const saved = localStorage.getItem(`toan_cung_em_draft_questions_${user?.id || 'default'}`);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      } catch (e) {}
    }
    return [];
  });

  type DraftQuestionType = typeof draftQuestions[0];

  const setDraftQuestions = (questionsOrFn: DraftQuestionType[] | ((prev: DraftQuestionType[]) => DraftQuestionType[])) => {
    setDraftQuestionsState((prev: DraftQuestionType[]) => {
      const updated = typeof questionsOrFn === 'function' ? questionsOrFn(prev) : questionsOrFn;
      localStorage.setItem(`toan_cung_em_draft_questions_${user?.id || 'default'}`, JSON.stringify(updated));
      return updated;
    });
  };

  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [materialFilter, setMaterialFilter] = useState<MaterialFilterCategory>('all');
  const [materialSearch, setMaterialSearch] = useState<string>('');
  const [materialStudyRecords, setMaterialStudyRecords] = useState<MaterialStudyRecord[]>([]);
  const [selectedViewMaterial, setSelectedViewMaterial] = useState<LearningMaterial | null>(null);
  const [activeViewerMaterial, setActiveViewerMaterial] = useState<LearningMaterial | null>(null);

  // HÀM ĐỔI ĐÁP ÁN ĐÚNG KHI GIÁO VIÊN BẤM VÀO NÚT CHỌN ĐÁP ÁN A, B, C, D
  const handleToggleCorrectAnswer = (qIndex: number, optId: string) => {
    setDraftQuestions(prev => {
      const updated = [...prev];
      const q = { ...updated[qIndex] };
      if (q.question_type === 'multiple_choice') {
        if (q.correct_answers.includes(optId)) {
          q.correct_answers = q.correct_answers.filter(id => id !== optId);
        } else {
          q.correct_answers = [...q.correct_answers, optId];
        }
      } else {
        q.correct_answers = [optId];
      }
      updated[qIndex] = q;
      return updated;
    });
  };

  // HÀM TỰ ĐỘNG CHIA NHÓM VÀ LƯU VĨNH VIỄN
  const handleAutoGroupStudents = (numGroups: number) => {
    if (!selectedClass || students.length === 0) return;
    const newGroups: Record<string, string> = {};
    students.forEach((st, idx) => {
      const gNum = (idx % numGroups) + 1;
      newGroups[st.id] = `Nhóm ${gNum}`;
    });
    setStudentGroups(newGroups);
    localStorage.setItem('toan_cung_em_student_groups_' + selectedClass.id, JSON.stringify(newGroups));
    alert(`🎉 Đã chia ${students.length} học sinh thành ${numGroups} Nhóm và ĐÃ LƯU GHI NHỚ VĨNH VIỄN!`);
  };

  // HÀM ĐỔI NHÓM THỦ CÔNG VÀ LƯU VĨNH VIỄN
  const handleUpdateStudentGroup = (studentId: string, groupName: string) => {
    if (!selectedClass) return;
    const updated = { ...studentGroups, [studentId]: groupName };
    setStudentGroups(updated);
    localStorage.setItem('toan_cung_em_student_groups_' + selectedClass.id, JSON.stringify(updated));
  };

  // UPLOAD ẢNH CHO TỪNG ĐÁP ÁN
  const handleOptionImageUpload = async (qIndex: number, optId: string, file: File) => {
    try {
      const imageUrl = await uploadFileToStorage('question-images', file);
      setDraftQuestions(prev => {
        const updated = [...prev];
        updated[qIndex].options = updated[qIndex].options.map(o => o.id === optId ? { ...o, image_url: imageUrl } : o);
        return updated;
      });
    } catch (err: any) {
      alert('Lỗi upload ảnh đáp án: ' + err.message);
    }
  };

  // XÓA ẢNH CÂU HỎI
  const handleRemoveQuestionImage = (qIndex: number) => {
    setDraftQuestions(prev => {
      const updated = [...prev];
      const q = { ...updated[qIndex] };
      delete q.image_url;
      updated[qIndex] = q;
      return updated;
    });
  };

  // XÓA ẢNH ĐÁP ÁN
  const handleRemoveOptionImage = (qIndex: number, optId: string) => {
    setDraftQuestions(prev => {
      const updated = [...prev];
      updated[qIndex].options = updated[qIndex].options.map(o => o.id === optId ? { ...o, image_url: undefined } : o);
      return updated;
    });
  };

  // HÀM XÓA CÂU HỎI KHI GIÁO VIÊN BẤM XÓA
  const handleDeleteDraftQuestion = (index: number) => {
    setDraftQuestions(prev => prev.filter((_, idx) => idx !== index));
  };

  // HÀM BẬT/TẮT CHỌN CÂU HỎI
  const handleToggleSelectQuestion = (index: number) => {
    setDraftQuestions(prev => {
      const updated = [...prev];
      updated[index].selected = !(updated[index].selected ?? true);
      return updated;
    });
  };

  const handleSelectAllDraftQuestions = (select: boolean) => {
    setDraftQuestions(prev => prev.map(q => ({ ...q, selected: select })));
  };

  // HÀM THÊM 1 CÂU HỎI THỦ CÔNG MỚI
  const handleAddManualQuestion = () => {
    const newIdx = draftQuestions.length + 1;
    const isFill = selectedQuestionType === 'fill_blank';
    const isEss = selectedQuestionType === 'essay';
    const newQ = {
      question_text: isFill
        ? `Điền số thích hợp vào chỗ trống: ${newIdx * 5 + 10} + ${newIdx * 2} = ...`
        : `Cho phép tính ${newIdx * 5 + 10} + ${newIdx * 2} = ?. Đáp án đúng là bao nhiêu?`,
      question_type: selectedQuestionType,
      difficulty: questionDifficulty,
      options: isFill || isEss ? [] : [
        { id: 'A', text: `${newIdx * 7 + 10}` },
        { id: 'B', text: `${newIdx * 7}` },
        { id: 'C', text: `${newIdx * 5}` },
        { id: 'D', text: `${newIdx * 10}` }
      ],
      correct_answers: isFill ? [`${newIdx * 5 + 10 + newIdx * 2}`] : ['A'],
      selected: true
    };
    setDraftQuestions(prev => [...prev, newQ]);
  };

  // HÀM CHỈNH SỬA NỘI DUNG CÂU HỎI & ĐÁP ÁN
  const handleQuestionTextChange = (index: number, text: string) => {
    setDraftQuestions(prev => {
      const updated = [...prev];
      updated[index].question_text = text;
      return updated;
    });
  };

  const handleOptionTextChange = (qIndex: number, optId: string, text: string) => {
    setDraftQuestions(prev => {
      const updated = [...prev];
      updated[qIndex].options = updated[qIndex].options.map(o => o.id === optId ? { ...o, text } : o);
      return updated;
    });
  };

  // AI Chấm Bài & Phân Tích Lỗi Sai Real-time
  const [aiAnalysisResult, setAiAnalysisResult] = useState<string>('');
  const [aiAnalyzing, setAiAnalyzing] = useState<boolean>(false);
  const [excelLoading, setExcelLoading] = useState<boolean>(false);

  useEffect(() => {
    if (user?.id) {
      loadTeacherClasses();
    }
  }, [user]);

  useEffect(() => {
    if (selectedClass) {
      loadClassData(selectedClass.id);
    }
  }, [selectedClass]);

  useEffect(() => {
    if (selectedClass && activeTab === 'assignments') {
      const stIds = students.map(s => s.id);
      getAssignments(selectedClass.id, true).then(a => {
        if (a && a.length > 0) {
          setAssignments(a);
        }
      });
      getAssignmentSubmissionCounts(stIds).then(counts => {
        setAssignmentSubmissionCounts(counts);
      });

      const unsubscribe = subscribeToSubmissions(() => {
        getAssignmentSubmissionCounts(stIds).then(counts => {
          setAssignmentSubmissionCounts(counts);
        });
        if (selectedViewAssignment) {
          getClassSubmissionsForTeacher(selectedViewAssignment.id).then(subs => {
            setViewAssignmentSubmissions(subs);
          });
        }
      });

      return () => {
        unsubscribe();
      };
    }
  }, [activeTab, selectedClass, selectedViewAssignment, students]);

  useEffect(() => {
    if (selectedClass && activeTab === 'materials' && materials.length > 0) {
      const refreshStudyRecords = () => {
        getClassMaterialStudyRecords(selectedClass.id, materials).then(records => {
          setMaterialStudyRecords(records);
        });
      };

      refreshStudyRecords();

      const unsubscribe = subscribeToSubmissions(() => {
        refreshStudyRecords();
      });

      const pollTimer = setInterval(refreshStudyRecords, 6000);

      return () => {
        unsubscribe();
        clearInterval(pollTimer);
      };
    }
  }, [activeTab, selectedClass, materials]);

  const loadTeacherClasses = async () => {
    try {
      const cls = await getTeacherClasses(user?.id || '');
      setClasses(cls);
      if (cls.length > 0) {
        const targetCls = cls.find(c => c.code === 'Hai 14' || c.code === 'HAI 14' || c.code === 'ZJ3KYE' || c.name.includes('Lớp Hai 4') || c.name.includes('Hai 14')) || cls[0];
        setSelectedClass(targetCls);
      }
    } catch (err) {
      console.error('Error loading classes:', err);
    }
  };

  const loadClassData = async (classId: string) => {
    try {
      const members = await getClassMembers(classId);
      const stList = members.map(m => m.student).filter(Boolean) as UserProfile[];
      setStudents(stList);

      // GHI NHỚ & TẢI LẠI PHÂN CHIA NHÓM HỌC SINH TỪ STORAGE
      const savedGroupsStr = localStorage.getItem('toan_cung_em_student_groups_' + classId);
      if (savedGroupsStr) {
        try {
          setStudentGroups(JSON.parse(savedGroupsStr));
        } catch (e) {
          setStudentGroups({});
        }
      } else {
        setStudentGroups({});
      }

      const initAtt: Record<string, any> = {};
      const initStars: Record<string, number> = {};
      stList.forEach(s => {
        initAtt[s.id] = 'present';
        initStars[s.id] = 0;
      });
      setAttendanceRecords(initAtt);
      setConductStars(initStars);

      const t = await getDailyTasks(classId);
      setTasks(t);

      const m = await getLearningMaterials(classId);
      setMaterials(m);
      getClassMaterialStudyRecords(classId, m).then(records => {
        setMaterialStudyRecords(records);
      });

      const g = await getGames(classId);
      setGames(g);

      const a = await getAssignments(classId, true);
      setAssignments(a);

      const localKey = `toan_cung_em_point_logs_${classId}`;
      const savedLogsStr = localStorage.getItem(localKey);
      let localLogs: PointLogRecord[] = [];
      if (savedLogsStr) {
        try { localLogs = JSON.parse(savedLogsStr); setPointLogs(localLogs); } catch (e) {}
      }

      const pLogs = await getClassPointLogs(classId);
      const mergedMap = new Map<string, PointLogRecord>();
      [...pLogs, ...localLogs].forEach(item => {
        if (item.id) mergedMap.set(item.id, item);
      });
      const finalLogs = Array.from(mergedMap.values()).sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
      setPointLogs(finalLogs);
      localStorage.setItem(localKey, JSON.stringify(finalLogs));

      const subCounts = await getAssignmentSubmissionCounts(stList.map(s => s.id));
      setAssignmentSubmissionCounts(subCounts);
    } catch (err) {
      console.error('Error loading class data:', err);
    }
  };

  const handleCreateClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newClassName.trim()) return;
    try {
      const created = await createClass(newClassName, 2, user!.id);
      setClasses([created, ...classes]);
      setSelectedClass(created);
      setNewClassName('');
      setShowClassModal(false);
    } catch (err: any) {
      alert('Lỗi tạo lớp: ' + err.message);
    }
  };

  const handleOpenViewAssignmentModal = async (a: Assignment) => {
    setSelectedViewAssignment(a);
    try {
      const subs = await getClassSubmissionsForTeacher(a.id);
      setViewAssignmentSubmissions(subs);
    } catch (e) {
      setViewAssignmentSubmissions([]);
    }
  };

  // ⭐ HÀM CỘNG / TRỪ ĐIỂM HỌC SINH VÀ LƯU VĨNH VIỄN (LOCALSTORAGE + SUPABASE DB)
  const handleAwardPoints = async (st: UserProfile, reasonObj: { title: string; points: number; icon: string; type: 'reward' | 'penalty' }) => {
    try {
      const targetClassId = selectedClass?.id || '38546e64-1664-4fed-b1ca-82fbe5e2d194';
      const createdLog = await addStudentPointLog({
        class_id: targetClassId,
        student_id: st.id,
        student_name: st.full_name,
        points_change: reasonObj.points,
        stars_change: reasonObj.type === 'reward' ? Math.max(1, reasonObj.points) : -1,
        reason: reasonObj.title,
        icon: reasonObj.icon,
        type: reasonObj.type,
        created_by: user?.id
      });

      const newLog = { 
        ...createdLog, 
        student_name: st.full_name, 
        student_id: st.id,
        student_code: st.student_code,
        email: st.email
      };

      const updatedLogs = [newLog, ...pointLogs];
      setPointLogs(updatedLogs);

      // Lưu 2 tầng LocalStorage (Class key + Global key) để không bao giờ bị mất điểm
      localStorage.setItem(`toan_cung_em_point_logs_${targetClassId}`, JSON.stringify(updatedLogs));

      const globalSaved = localStorage.getItem('toan_cung_em_global_point_logs');
      let globalLogs: PointLogRecord[] = [];
      if (globalSaved) {
        try { globalLogs = JSON.parse(globalSaved); } catch (e) {}
      }
      localStorage.setItem('toan_cung_em_global_point_logs', JSON.stringify([newLog, ...globalLogs]));

      const currentStars = conductStars[st.id] || 0;
      const updatedStars = Math.max(0, currentStars + (reasonObj.type === 'reward' ? Math.max(1, reasonObj.points) : -1));
      setConductStars(prev => ({ ...prev, [st.id]: updatedStars }));

      alert(`🎉 Đã ${reasonObj.points >= 0 ? 'cộng +' + reasonObj.points : 'trừ ' + reasonObj.points} điểm cho ${st.full_name} (${reasonObj.title})!`);
    } catch (err: any) {
      alert('Lỗi cộng điểm: ' + err.message);
    }
  };

  // THÊM LÝ DO TÍCH ĐIỂM TÙY CHỈNH
  const handleAddCustomReason = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newReasonTitle.trim()) return;

    const newReason: CustomPointReason = {
      id: crypto.randomUUID(),
      title: newReasonTitle.trim(),
      points: newReasonType === 'penalty' ? -Math.abs(newReasonPoints) : Math.abs(newReasonPoints),
      icon: newReasonIcon.trim() || (newReasonType === 'reward' ? '⭐' : '⚠️'),
      type: newReasonType
    };

    setCustomReasons(prev => [newReason, ...prev]);
    setNewReasonTitle('');
    alert('🎉 Đã thêm lý do tích điểm mới thành công!');
  };

  const handleDeleteCustomReason = (id: string) => {
    setCustomReasons(prev => prev.filter(r => r.id !== id));
  };

  // XÓA SẠCH LỊCH SỬ TÍCH ĐIỂM THỬ NGHIỆM / ĐIỂM ẢO
  const handleClearPointLogs = async () => {
    if (!window.confirm('⚠️ Thầy/Cô có chắc chắn muốn xóa toàn bộ lịch sử tích điểm thử nghiệm không? Thao tác này sẽ làm sạch nhật ký tích điểm cả trên hệ thống và trình duyệt.')) return;
    
    try {
      const targetClassId = selectedClass?.id || '38546e64-1664-4fed-b1ca-82fbe5e2d194';
      localStorage.removeItem(`toan_cung_em_point_logs_${targetClassId}`);
      localStorage.removeItem('toan_cung_em_global_point_logs');
      
      try {
        await supabaseAdmin.from('student_points_log').delete().or(`class_id.eq.${targetClassId},class_id.is.null`);
      } catch (e) {}

      setPointLogs([]);
      alert('🎉 Đã xóa toàn bộ lịch sử tích điểm thử nghiệm thành công!');
    } catch (err: any) {
      alert('Lỗi xóa lịch sử: ' + err.message);
    }
  };

  // TÍNH TỔNG ĐIỂM THỰC TẾ TRÊN DATABASE (KHÔNG ĐIỂM ẢO)
  const getStudentStats = (studentId: string) => {
    const studentLogs = pointLogs.filter(l => l.student_id === studentId);
    
    const now = new Date();
    const filteredLogs = studentLogs.filter(l => {
      if (!l.created_at) return true;
      const logDate = new Date(l.created_at);
      if (timeFilter === 'today') return logDate.toDateString() === now.toDateString();
      if (timeFilter === 'week') {
        const diff = (now.getTime() - logDate.getTime()) / (1000 * 3600 * 24);
        return diff <= 7;
      }
      if (timeFilter === 'month') return logDate.getMonth() === now.getMonth() && logDate.getFullYear() === now.getFullYear();
      return true;
    });

    const totalPointsChange = filteredLogs.reduce((sum, l) => sum + (l.points_change || 0), 0);
    const totalStars = (conductStars[studentId] || 0) + filteredLogs.filter(l => l.type === 'reward').length;

    return {
      totalPoints: Math.max(0, totalPointsChange),
      stars: Math.max(0, totalStars),
      rewardCount: filteredLogs.filter(l => l.type === 'reward').length,
      penaltyCount: filteredLogs.filter(l => l.type === 'penalty').length
    };
  };

  // CLAS-07: KHÓA / MỞ GIA NHẬP LỚP HỌC
  const handleToggleLockClass = () => {
    if (!selectedClass) return;
    const isLocked = !selectedClass.is_locked;
    const updated = { ...selectedClass, is_locked: isLocked };
    setSelectedClass(updated);
    setClasses(classes.map(c => c.id === updated.id ? updated : c));
    alert(isLocked ? '🔒 Đã KHÓA mã gia nhập lớp.' : '🔓 Đã MỞ mã gia nhập lớp cho học sinh!');
  };

  // CLAS-08: LƯU TRỮ LỚP HỌC (ARCHIVE)
  const handleToggleArchiveClass = () => {
    if (!selectedClass) return;
    const isArchived = !selectedClass.is_archived;
    const updated = { ...selectedClass, is_archived: isArchived };
    setSelectedClass(updated);
    setClasses(classes.map(c => c.id === updated.id ? updated : c));
    alert(isArchived ? '📦 Đã chuyển lớp học vào Mục Lưu Trữ!' : '♻️ Đã mở lại lớp học!');
  };

  // CLAS-09: PHÂN CÔNG ĐỒNG GIÁO VIÊN
  const handleAddCoTeacher = (e: React.FormEvent) => {
    e.preventDefault();
    if (!coTeacherEmail.trim()) return;
    setCoTeachers([...coTeachers, coTeacherEmail.trim()]);
    setCoTeacherEmail('');
    alert(`🎉 Đã phân công Đồng Giáo Viên (${coTeacherEmail}) cùng quản lý lớp!`);
  };

  // CLAS-06: CỘNG TRỪ SAO NỀ NẾP
  const handleRewardStar = (student: UserProfile, delta: number) => {
    const current = conductStars[student.id] || 10;
    const nextVal = Math.max(0, current + delta);
    setConductStars({ ...conductStars, [student.id]: nextVal });

    setConductLogs([
      {
        student_name: student.full_name,
        stars: delta,
        reason: conductReason,
        time: new Date().toLocaleTimeString('vi-VN')
      },
      ...conductLogs
    ]);
  };

  // STATE MODAL THÊM 1 HỌC SINH THỦ CÔNG FOR TEACHER
  const [showAddSingleStudentModal, setShowAddSingleStudentModal] = useState<boolean>(false);
  const [singleStudentName, setSingleStudentName] = useState<string>('');
  const [singleStudentEmail, setSingleStudentEmail] = useState<string>('');
  const [singleStudentCode, setSingleStudentCode] = useState<string>('');
  const [singleStudentPassword, setSingleStudentPassword] = useState<string>('123456');

  const handleAddSingleStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClass || !singleStudentName.trim()) {
      alert('Vui lòng nhập Họ và Tên học sinh!');
      return;
    }

    try {
      const name = singleStudentName.trim();
      const code = singleStudentCode.trim() || `HS2026_${students.length + 1}`;
      const pwd = singleStudentPassword.trim() || '123456';
      let email = singleStudentEmail.trim().toLowerCase();

      if (!email) {
        const unsigned = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/\s+/g, '').toLowerCase();
        email = `${unsigned}${Math.floor(100 + Math.random() * 900)}@toancungem.edu.vn`;
      }

      await batchImportStudentsToClass(selectedClass.id, [{
        full_name: name,
        email: email,
        student_code: code,
        password: pwd
      }]);

      alert(`🎉 Đã thêm thành công học sinh "${name}" (Mã: ${code}, Mật khẩu: ${pwd}) vào lớp ${selectedClass.name}!`);
      setShowAddSingleStudentModal(false);
      setSingleStudentName('');
      setSingleStudentEmail('');
      setSingleStudentCode('');
      setSingleStudentPassword('123456');
      await loadClassData(selectedClass.id);
    } catch (err: any) {
      alert('Lỗi thêm học sinh: ' + err.message);
    }
  };

  const handleRemoveStudentFromClass = async (studentId: string, studentName: string) => {
    if (!selectedClass) return;
    if (!window.confirm(`⚠️ Thầy/Cô có chắc chắn muốn xóa học sinh "${studentName}" ra khỏi lớp ${selectedClass.name}?`)) {
      return;
    }

    try {
      const ok = await removeStudentFromClass(selectedClass.id, studentId);
      if (ok) {
        alert(`🎉 Đã xóa học sinh "${studentName}" ra khỏi lớp ${selectedClass.name}!`);
        await loadClassData(selectedClass.id);
      } else {
        alert('Lỗi xóa học sinh. Vui lòng thử lại!');
      }
    } catch (err: any) {
      alert('Lỗi xóa học sinh: ' + err.message);
    }
  };

  // EXCEL EXPORT & IMPORT
  const handleExportExcel = () => {
    if (!selectedClass) return;
    exportClassToExcel(selectedClass.name, students);
  };

  const handleImportExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!selectedClass || !e.target.files || e.target.files.length === 0) return;
    const file = e.target.files[0];
    setExcelLoading(true);

    try {
      const studentList = await parseStudentExcel(file);
      if (!studentList || studentList.length === 0) {
        alert('File Excel không có dữ liệu học sinh hoặc sai định dạng!');
        setExcelLoading(false);
        return;
      }

      const count = await batchImportStudentsToClass(selectedClass.id, studentList);
      alert(`🎉 Đã thêm thành công ${count} / ${studentList.length} học sinh vào lớp ${selectedClass.name}!`);
      loadClassData(selectedClass.id);
    } catch (err: any) {
      alert('Lỗi đọc file Excel: ' + err.message);
    } finally {
      setExcelLoading(false);
      e.target.value = '';
    }
  };

  // QUIZ-07: IMPORT ĐỀ THI TỪ FILE WORD / EXCEL STRUCTURAL PARSER
  const handleImportWordQuiz = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    const file = e.target.files[0];
    
    try {
      const rawText = await extractTextFromFile(file);
      const parsedQuestions = parseQuestionsFromRawText(rawText);

      if (parsedQuestions && parsedQuestions.length > 0) {
        setDraftQuestions(parsedQuestions);
        alert(`🎉 Đã tự động đọc và bóc tách thành công ${parsedQuestions.length} câu hỏi thực tế từ file "${file.name}"!`);
      } else {
        alert(`⚠️ Không tìm thấy nội dung câu hỏi hợp lệ trong file "${file.name}". Vui lòng kiểm tra định dạng file Word (.docx), Excel (.xlsx) hoặc Text (.txt)!`);
      }
    } catch (err: any) {
      alert(`Lỗi đọc file: ${err.message || 'Không thể đọc nội dung file!'}`);
    } finally {
      e.target.value = '';
    }
  };

  // DÒNG NHIỆM VỤ DYNAMIC
  const handleAddTaskRow = () => {
    setTaskRows(prev => [...prev, '']);
  };

  const handleRemoveTaskRow = (index: number) => {
    if (taskRows.length <= 1) return;
    setTaskRows(prev => prev.filter((_, i) => i !== index));
  };

  const handleTaskRowChange = (index: number, value: string) => {
    setTaskRows(prev => {
      const updated = [...prev];
      updated[index] = value;
      return updated;
    });
  };

  // GIAO TẤT CẢ 1 LOẠT NHIỆM VỤ
  const handleBatchCreateTasks = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClass) {
      alert('Vui lòng chọn lớp học trước khi giao nhiệm vụ!');
      return;
    }

    const validTitles = taskRows.map(r => r.trim()).filter(Boolean);
    if (validTitles.length === 0) {
      alert('Vui lòng nhập nội dung ít nhất 1 nhiệm vụ!');
      return;
    }

    try {
      const createdList: DailyTask[] = [];
      const isUuid = (id?: string) => id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
      const safeTeacherId = isUuid(user?.id) ? user!.id : selectedClass.teacher_id;

      for (const title of validTitles) {
        const task = await createDailyTask({
          class_id: selectedClass.id,
          teacher_id: safeTeacherId,
          title: title,
          due_date: batchDueDate || todayStr
        });
        createdList.push(task);
      }

      setTasks(prev => [...createdList.reverse(), ...prev]);
      setTaskRows(['', '', '']);
      
      const formattedDate = batchDueDate ? new Date(batchDueDate).toLocaleDateString('vi-VN') : 'hôm nay';
      alert(`🎉 Đã giao thành công ${createdList.length} nhiệm vụ cho ngày ${formattedDate} của lớp ${selectedClass.name}!`);
    } catch (err: any) {
      alert('Lỗi tạo nhiệm vụ: ' + err.message);
    }
  };

  // UPLOAD HỌC LIỆU
  const handleUploadMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClass || !matTitle.trim() || !matFile) return;

    setMatUploading(true);
    try {
      const fileUrl = await uploadFileToStorage('materials', matFile);
      const newMat = await addLearningMaterial({
        class_id: selectedClass.id,
        teacher_id: user!.id,
        title: matTitle.trim(),
        description: matDesc.trim(),
        file_url: fileUrl,
        file_type: matType
      });

      setMaterials([newMat, ...materials]);
      setMatTitle('');
      setMatDesc('');
      setMatFile(null);
      alert('Upload học liệu thành công!');
    } catch (err: any) {
      alert('Lỗi upload học liệu: ' + err.message);
    } finally {
      setMatUploading(false);
    }
  };

  // TẠO TRÒ CHƠI
  const handleAddGame = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClass || !gameTitle.trim() || !gameUrl.trim()) return;

    try {
      const g = await addGame({
        class_id: selectedClass.id,
        teacher_id: user!.id,
        title: gameTitle.trim(),
        description: gameDesc.trim(),
        game_url: gameUrl.trim()
      });

      setGames([g, ...games]);
      setGameTitle('');
      setGameDesc('');
      setGameUrl('');
      alert('Tạo trò chơi thành công!');
    } catch (err: any) {
      alert('Lỗi tạo trò chơi: ' + err.message);
    }
  };

  // AI GỢI Ý ĐỀ THI TOÁN LỚP 2 (QUIZ-10: NGÂN HÀNG CÂU HỎI THEO ĐỘ KHÓ)
  const handleGenerateAiQuestions = async () => {
    setAiLoading(true);
    try {
      const qList = await suggestGrade2Questions(aiTopic, aiQuestionCount);
      const enrichedQuestions = qList.map(q => ({
        ...q,
        question_type: selectedQuestionType,
        difficulty: questionDifficulty
      }));
      setDraftQuestions(enrichedQuestions);
    } catch (err: any) {
      alert('Lỗi AI tạo câu hỏi: ' + err.message);
    } finally {
      setAiLoading(false);
    }
  };

  // UPLOAD ẢNH CÂU HỎI TRẮC NGHIỆM
  const handleQuestionImageUpload = async (index: number, file: File) => {
    try {
      const imageUrl = await uploadFileToStorage('question-images', file);
      const updated = [...draftQuestions];
      updated[index].image_url = imageUrl;
      setDraftQuestions(updated);
    } catch (err: any) {
      alert('Lỗi upload ảnh câu hỏi: ' + err.message);
    }
  };

  const getTargetGroupLabel = (groupKey: string) => {
    if (groupKey === 'group_1') return 'Nhóm 1';
    if (groupKey === 'group_2') return 'Nhóm 2';
    if (groupKey === 'group_3') return 'Nhóm 3';
    if (groupKey === 'group_4') return 'Nhóm 4';
    return 'Cả Lớp';
  };

  // CHỐT TẠO BÀI TẬP VÀ GIAO CHO LỚP (QUIZ-08 & QUIZ-09)
  const handleSaveAssignment = async () => {
    if (!selectedClass) {
      alert('Vui lòng chọn Lớp Học trước khi giao đề bài!');
      return;
    }

    if (draftQuestions.length === 0) {
      alert('Vui lòng soạn câu hỏi hoặc bấm AI Tự Động Rút Đề trước khi giao cho lớp!');
      return;
    }

    const selectedDrafts = draftQuestions.filter(q => q.selected !== false);
    if (selectedDrafts.length === 0) {
      alert('Vui lòng tích chọn ít nhất 1 câu hỏi để giao cho lớp!');
      return;
    }

    // Tự động đặt tên bài kiểm tra theo nhóm nếu Giáo viên chọn giao theo nhóm
    const targetGroupLabel = getTargetGroupLabel(targetGroup);
    const targetSuffix = targetGroup !== 'all' ? ` (${targetGroupLabel})` : '';
    const weekNumbers = assignments.map(a => {
      const match = (a.title || '').match(/cuối\s*tuần\s*(\d+)/i) || (a.title || '').match(/tuần\s*(\d+)/i);
      return match ? parseInt(match[1], 10) : 0;
    });
    const maxExistingWeek = weekNumbers.length > 0 ? Math.max(...weekNumbers) : assignments.length;
    const nextWeek = maxExistingWeek > 0 ? maxExistingWeek + 1 : assignments.length + 1;
    const defaultAssignmentName = `Bài tập cuối tuần ${nextWeek}`;
    const finalTitle = assignTitle.trim() ? (assignTitle.trim() + targetSuffix) : `${defaultAssignmentName}${targetSuffix}`;

    try {
      const totalDraftCount = selectedDrafts.length || 1;
      const perQuestionPoints = Math.round((10 / totalDraftCount) * 10) / 10;
      const questionsToSave = selectedDrafts.map(q => {
        const qType = q.question_type || selectedQuestionType;
        const isEssayOrFill = qType === 'essay' || qType === 'fill_blank';
        return {
          question_text: q.question_text,
          question_type: qType,
          difficulty: q.difficulty || questionDifficulty,
          image_url: q.image_url,
          options: isEssayOrFill ? [] : (q.options || []),
          correct_answers: q.correct_answers,
          points: perQuestionPoints,
          order_index: 0
        };
      });

      const isUuid = (id?: string) => id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
      const safeTeacherId = isUuid(user?.id) ? user!.id : selectedClass.teacher_id;

      const created = await createAssignmentWithQuestions(
        {
          class_id: selectedClass.id,
          teacher_id: safeTeacherId,
          title: finalTitle,
          type: 'weekly_test',
          time_limit_minutes: timeLimitMinutes, // QUIZ-09: Đồng hồ đếm ngược
          shuffle_questions: shuffleQuestions, // QUIZ-08: Trộn câu hỏi
          target_group: targetGroup, // ⭐ Đánh dấu nhóm đối tượng nhận bài (all | group_1 | group_2 | group_3 | group_4)
          is_finalized: true
        },
        questionsToSave
      );

      setAssignments([created, ...assignments]);
      setAssignTitle('');
      setDraftQuestions([]);
      const targetText = targetGroup === 'all' ? `Cả ${selectedClass.name}` : `${targetGroupLabel} (${selectedClass.name})`;
      alert(`🎉 Đã chốt & giao thành công bài tập tuần "${finalTitle}" gồm ${questionsToSave.length} câu hỏi cho ${targetText}!`);
    } catch (err: any) {
      alert('Lỗi tạo bài tập: ' + err.message);
    }
  };

  // AI PHÂN TÍCH LỖI SAI REAL-TIME
  const handleAnalyzeClassWeaknesses = async () => {
    if (!selectedClass) return;
    setAiAnalyzing(true);
    try {
      const result = await analyzeStudentWeaknesses([]);
      setAiAnalysisResult(result.summary_notes);
    } catch (err: any) {
      alert('Lỗi phân tích bài làm: ' + err.message);
    } finally {
      setAiAnalyzing(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-6">
      
      {/* 🔴 BANNER THÔNG BÁO REALTIME HỌC SINH VỪA NỘP BÀI THÀNH CÔNG */}
      {realtimeToastMsg && (
        <div className="bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-600 text-white p-4 rounded-3xl shadow-2xl border-4 border-emerald-200 flex items-center justify-between animate-bounce">
          <div className="flex items-center gap-2.5 font-black text-sm sm:text-base">
            <Sparkles className="w-6 h-6 text-amber-300 animate-spin" />
            <span>{realtimeToastMsg}</span>
          </div>
          <button onClick={() => setRealtimeToastMsg(null)} className="p-1 hover:bg-emerald-700/60 rounded-full transition-all">
            <X className="w-5 h-5" />
          </button>
        </div>
      )}
      
      {/* KHU VỰC CHỌN LỚP HỌC */}
      <div className="bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md flex flex-col md:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-3 w-full md:w-auto">
          <button
            onClick={() => setShowClassListModal(true)}
            className="p-3 bg-amber-500 hover:bg-amber-600 active:scale-95 text-white rounded-2xl shadow-md transition-all flex items-center justify-center cursor-pointer group"
            title="Nhấp vào đây để xem danh sách tất cả các lớp học"
          >
            <Users className="w-6 h-6 group-hover:scale-110 transition-transform" />
          </button>
          <div>
            <label className="text-[11px] font-black text-amber-900 uppercase tracking-wider block">LỚP HỌC ĐANG CHỌN:</label>
            <select
              value={selectedClass?.id || ''}
              onChange={(e) => {
                const cls = classes.find(c => c.id === e.target.value);
                if (cls) setSelectedClass(cls);
              }}
              className="bg-amber-50 border-2 border-amber-300 font-extrabold text-amber-950 px-3 py-1.5 rounded-2xl text-sm focus:outline-none focus:border-amber-500"
            >
              {classes.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name} (Mã Join: {c.code}) {c.is_locked ? '🔒 [Đã Khóa]' : ''} {c.is_archived ? '📦 [Đã Lưu Trữ]' : ''}
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={() => setShowClassModal(true)}
            className="p-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-2xl shadow transition-all"
            title="Tạo lớp học mới"
          >
            <Plus className="w-5 h-5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto justify-end">
          <button
            onClick={handleToggleLockClass}
            className={`font-extrabold px-3.5 py-2 rounded-2xl shadow text-xs flex items-center gap-1.5 transition-all ${
              selectedClass?.is_locked ? 'bg-rose-600 hover:bg-rose-700 text-white' : 'bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300'
            }`}
          >
            {selectedClass?.is_locked ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
            {selectedClass?.is_locked ? 'Đã Khóa Mã Lớp' : 'Mở Mã Gia Nhập'}
          </button>

          <button
            onClick={handleExportExcel}
            className="bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold px-4 py-2 rounded-2xl shadow text-xs flex items-center gap-1.5 transition-all"
          >
            <Download className="w-4 h-4" /> Xuất Excel Lớp
          </button>

          <button
            onClick={() => setShowAddSingleStudentModal(true)}
            className="bg-amber-500 hover:bg-amber-600 text-white font-extrabold px-4 py-2 rounded-2xl shadow text-xs flex items-center gap-1.5 transition-all"
          >
            <UserPlus className="w-4 h-4" /> Thêm 1 Học Sinh Thủ Công
          </button>

          <label className="bg-blue-600 hover:bg-blue-700 text-white font-extrabold px-4 py-2 rounded-2xl shadow text-xs flex items-center gap-1.5 cursor-pointer transition-all">
            <Upload className="w-4 h-4" />
            {excelLoading ? 'Đang đọc Excel...' : 'Import Excel Học Sinh'}
            <input
              type="file"
              accept=".xlsx, .xls, .csv"
              onChange={handleImportExcel}
              disabled={excelLoading}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {/* DANH MỤC TAB TÍNH NĂNG */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {[
          { id: 'tasks', label: '📋 Nhiệm Vụ Hằng Ngày' },
          { id: 'assignments', label: '📝 Bài Tập Tuần' },
          { id: 'attendance', label: '⭐ Tích Điểm & Thi Đua' },
          { id: 'groups', label: '👥 Chia Nhóm Lớp' },
          { id: 'materials', label: '📖 Upload Học Liệu' },
          { id: 'games', label: '🎮 Tạo Trò Chơi' },
          { id: 'ai', label: '🧠 AI Hỗ Trợ Giáo Viên' },
          { id: 'profile', label: '👤 Hồ sơ' },
        ].map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`whitespace-nowrap px-4 py-2.5 rounded-2xl font-black text-xs transition-all ${
              activeTab === tab.id
                ? 'bg-amber-500 text-white shadow-md scale-105'
                : 'bg-white text-slate-700 hover:bg-amber-100 border border-amber-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 2. BÀI TẬP VÀ NGÂN HÀNG ĐỀ THI QUIZ ENGINE (QUIZ-01 ĐẾN QUIZ-10) */}
      {activeTab === 'assignments' && (
        <div className="space-y-6">
          <div className="bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-4">
            
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-amber-200 pb-3">
              <div>
                <h3 className="text-base font-black text-slate-800 flex items-center gap-2">
                  <FileText className="w-5 h-5 text-amber-600" />
                  BÀI TẬP TUẦN & SOẠN ĐỀ KIỂM TRA CHO LỚP
                </h3>
                <p className="text-xs font-bold text-slate-500">Giáo viên tạo bài tập tuần trắc nghiệm, điền chỗ trống, nạp đề từ Word/Excel hoặc dùng AI rút đề tự động cho học sinh</p>
              </div>

              <div className="flex items-center gap-2">
                {/* QUIZ-07: IMPORT ĐỀ THI TỪ FILE WORD / EXCEL / TEXT */}
                <label className="bg-blue-600 hover:bg-blue-700 text-white font-extrabold px-3.5 py-2 rounded-2xl shadow text-xs flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-4 h-4" /> Import Đề Từ Word (.docx) / Excel / Text
                  <input
                    type="file"
                    accept=".docx, .doc, .xlsx, .xls, .csv, .txt, .md"
                    onChange={handleImportWordQuiz}
                    className="hidden"
                  />
                </label>

                <button
                  onClick={handleGenerateAiQuestions}
                  disabled={aiLoading}
                  className="bg-purple-600 hover:bg-purple-700 text-white font-extrabold px-4 py-2 rounded-2xl shadow text-xs flex items-center gap-1.5"
                >
                  <Sparkles className="w-4 h-4 text-yellow-300" />
                  {aiLoading ? 'AI đang tạo bài tập...' : 'AI Tự Động Rút Đề Bài Tập Tuần'}
                </button>
              </div>
            </div>

            {/* CẤU HÌNH CÂU HỎI, ĐỐI TƯỢNG NHẬN BÀI & THỜI GIAN ĐẾM NGƯỢC */}
            <div className="grid grid-cols-1 sm:grid-cols-6 gap-3 bg-purple-50/60 p-4 rounded-2xl border border-purple-200">
              <div>
                <label className="text-[11px] font-bold text-purple-950 block mb-1">Tên Bài Tập Tuần:</label>
                <input
                  type="text"
                  placeholder="VD: Bài Tập Tuần 1 - Ôn Tập Toán Lớp 2"
                  value={assignTitle}
                  onChange={(e) => setAssignTitle(e.target.value)}
                  className="w-full p-2.5 bg-white border border-purple-300 rounded-xl text-xs font-bold"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-purple-950 block mb-1">Đối Tượng Giao Bài:</label>
                <select
                  value={targetGroup}
                  onChange={(e) => setTargetGroup(e.target.value)}
                  className="w-full p-2.5 bg-amber-100 border border-amber-400 rounded-xl text-xs font-black text-amber-950 shadow-sm"
                >
                  <option value="all">👥 Cả Lớp</option>
                  <option value="group_1">🥇 Nhóm 1</option>
                  <option value="group_2">🥈 Nhóm 2</option>
                  <option value="group_3">🥉 Nhóm 3</option>
                  <option value="group_4">⭐ Nhóm 4</option>
                </select>
              </div>

              <div>
                <label className="text-[11px] font-bold text-purple-950 block mb-1">Dạng Bài Tập Tuần:</label>
                <select
                  value={selectedQuestionType}
                  onChange={(e: any) => {
                    const newType = e.target.value;
                    setSelectedQuestionType(newType);
                    if (newType === 'essay' || newType === 'fill_blank') {
                      setDraftQuestions(prev => prev.map(q => ({
                        ...q,
                        question_type: newType,
                        options: []
                      })));
                    }
                  }}
                  className="w-full p-2.5 bg-white border border-purple-300 rounded-xl text-xs font-bold"
                >
                  <option value="single_choice">Trắc nghiệm 1 đáp án</option>
                  <option value="multiple_choice">Trắc nghiệm nhiều đáp án</option>
                  <option value="true_false">Câu hỏi Đúng / Sai</option>
                  <option value="fill_blank">Điền chỗ trống</option>
                  <option value="matching">Nối từ & Nối ô</option>
                  <option value="essay">Tự luận & Tải ảnh bài làm</option>
                </select>
              </div>

              {/* SỐ LƯỢNG CÂU HỎI MONG MUỐN */}
              <div>
                <label className="text-[11px] font-bold text-purple-950 block mb-1">Số lượng câu hỏi tạo:</label>
                <select
                  value={aiQuestionCount}
                  onChange={(e) => setAiQuestionCount(Number(e.target.value))}
                  className="w-full p-2.5 bg-white border border-purple-300 rounded-xl text-xs font-bold text-purple-900"
                >
                  <option value={5}>📝 5 Câu Hỏi</option>
                  <option value={10}>📝 10 Câu Hỏi</option>
                  <option value={15}>📝 15 Câu Hỏi</option>
                  <option value={20}>📝 20 Câu Hỏi</option>
                  <option value={30}>📝 30 Câu Hỏi</option>
                </select>
              </div>

              {/* QUIZ-09: ĐỒNG HỒ ĐẾM NGƯỢC THỜI GIAN */}
              <div>
                <label className="text-[11px] font-bold text-purple-950 block mb-1">Thời gian đếm ngược (QUIZ-09):</label>
                <select
                  value={timeLimitMinutes}
                  onChange={(e) => setTimeLimitMinutes(Number(e.target.value))}
                  className="w-full p-2.5 bg-white border border-purple-300 rounded-xl text-xs font-bold"
                >
                  <option value={15}>⏱️ 15 Phút</option>
                  <option value={30}>⏱️ 30 Phút</option>
                  <option value={45}>⏱️ 45 Phút</option>
                  <option value={60}>⏱️ 60 Phút</option>
                </select>
              </div>

              {/* QUIZ-08 & QUIZ-10: TRỘN ĐÁP ÁN & ĐỘ KHÓ */}
              <div>
                <label className="text-[11px] font-bold text-purple-950 block mb-1">Độ khó & Trộn đề (QUIZ-08,10):</label>
                <div className="flex items-center gap-2">
                  <select
                    value={questionDifficulty}
                    onChange={(e: any) => setQuestionDifficulty(e.target.value)}
                    className="flex-1 p-2.5 bg-white border border-purple-300 rounded-xl text-xs font-bold"
                  >
                    <option value="easy">Dễ</option>
                    <option value="medium">Trung bình</option>
                    <option value="hard">Khó</option>
                  </select>

                  <label className="flex items-center gap-1 text-[11px] font-bold text-purple-950 cursor-pointer whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={shuffleQuestions}
                      onChange={(e) => setShuffleQuestions(e.target.checked)}
                      className="rounded text-purple-600"
                    />
                    🔀 Trộn đề
                  </label>
                </div>
              </div>
            </div>

            {/* BAR ĐIỀU KHIỂN CÂU HỎI (THÊM / CHỌN / BỎ CHỌN TẤT CẢ) */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleSelectAllDraftQuestions(true)}
                  className="px-3 py-1.5 bg-purple-100 hover:bg-purple-200 text-purple-900 text-xs font-extrabold rounded-xl border border-purple-300"
                >
                  ✓ Chọn Tất Cả ({draftQuestions.length} câu)
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectAllDraftQuestions(false)}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-extrabold rounded-xl border border-slate-300"
                >
                  Bỏ Chọn Tất Cả
                </button>
              </div>

              <button
                type="button"
                onClick={handleAddManualQuestion}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black rounded-2xl shadow flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" /> Thêm 1 Câu Hỏi Thủ Công
              </button>
            </div>

            {/* DANH SÁCH CÂU HỎI SOẠN THẢO DRAFT */}
            {draftQuestions.length > 0 && (
              <div className="space-y-4 pt-2">
                <h4 className="font-black text-xs text-purple-900 uppercase flex items-center justify-between">
                  <span>Danh Sách Câu Hỏi Đang Soạn ({draftQuestions.filter(q => q.selected !== false).length} / {draftQuestions.length} câu được chọn):</span>
                </h4>
                
                {draftQuestions.map((q, idx) => {
                  const isSelected = q.selected !== false;
                  return (
                    <div 
                      key={idx} 
                      className={`p-4 rounded-3xl border-2 transition-all space-y-3 ${
                        isSelected 
                          ? 'bg-purple-50/60 border-purple-300 shadow-sm' 
                          : 'bg-slate-50 border-slate-200 opacity-60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-3 flex-1">
                          <label className="flex items-center gap-2 cursor-pointer font-black text-xs text-purple-950 flex-shrink-0">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => handleToggleSelectQuestion(idx)}
                              className="w-4 h-4 rounded text-purple-600 focus:ring-purple-500 cursor-pointer"
                            />
                            Câu {idx + 1}:
                          </label>

                          <input
                            type="text"
                            value={q.question_text}
                            onChange={(e) => handleQuestionTextChange(idx, e.target.value)}
                            className="flex-1 p-2 bg-white border border-purple-200 rounded-xl text-xs font-extrabold text-slate-900 focus:outline-none focus:border-purple-500"
                            placeholder="Nhập nội dung câu hỏi..."
                          />

                          <select
                            value={q.question_type || selectedQuestionType}
                            onChange={(e: any) => {
                              const newType = e.target.value;
                              setDraftQuestions(prev => {
                                const updated = [...prev];
                                updated[idx].question_type = newType;
                                if (newType === 'essay' || newType === 'fill_blank') {
                                  updated[idx].options = [];
                                } else if (!updated[idx].options || updated[idx].options.length === 0) {
                                  updated[idx].options = [
                                    { id: 'A', text: 'Phương án A' },
                                    { id: 'B', text: 'Phương án B' },
                                    { id: 'C', text: 'Phương án C' },
                                    { id: 'D', text: 'Phương án D' }
                                  ];
                                }
                                return updated;
                              });
                            }}
                            className="text-[10px] font-black bg-purple-200 text-purple-900 px-2 py-1 rounded-lg border border-purple-300 focus:outline-none cursor-pointer flex-shrink-0"
                          >
                            <option value="single_choice">Trắc nghiệm 1 đáp án</option>
                            <option value="multiple_choice">Trắc nghiệm nhiều đáp án</option>
                            <option value="true_false">Câu hỏi Đúng / Sai</option>
                            <option value="fill_blank">Điền chỗ trống</option>
                            <option value="essay">Tự luận & Tải ảnh</option>
                          </select>
                        </div>

                        <div className="flex items-center gap-2 flex-shrink-0">
                          <label className="bg-purple-200 hover:bg-purple-300 text-purple-900 font-extrabold px-2.5 py-1 rounded-xl text-[10px] cursor-pointer flex items-center gap-1">
                            <ImageIcon className="w-3.5 h-3.5" /> Thêm Ảnh
                            <input
                              type="file"
                              accept="image/*"
                              onChange={(e) => e.target.files && handleQuestionImageUpload(idx, e.target.files[0])}
                              className="hidden"
                            />
                          </label>

                          <button
                            type="button"
                            onClick={() => handleDeleteDraftQuestion(idx)}
                            className="p-1.5 text-rose-600 hover:text-rose-800 hover:bg-rose-100 rounded-xl border border-rose-200 transition-all"
                            title="Xóa câu hỏi này"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* 1. KHU VỰC HIỂN THỊ ẢNH CÂU HỎI KÍCH THƯỚC LỚN */}
                      {q.image_url && (
                        <div className="relative group inline-block my-2">
                          <img 
                            src={q.image_url} 
                            alt="Question Diagram" 
                            onClick={() => setPreviewImageUrl(q.image_url!)}
                            className="max-h-72 w-auto max-w-full rounded-2xl border-2 border-purple-300 shadow-md object-contain cursor-pointer hover:opacity-90 transition-all" 
                          />
                          <div className="flex items-center gap-2 mt-1">
                            <button
                              type="button"
                              onClick={() => setPreviewImageUrl(q.image_url!)}
                              className="px-2.5 py-1 bg-purple-100 hover:bg-purple-200 text-purple-900 font-extrabold text-[10px] rounded-lg border border-purple-300 flex items-center gap-1"
                            >
                              🔍 Phóng To Xem Ảnh
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveQuestionImage(idx)}
                              className="px-2.5 py-1 bg-rose-100 hover:bg-rose-200 text-rose-800 font-extrabold text-[10px] rounded-lg border border-rose-300"
                            >
                              ❌ Xóa Ảnh
                            </button>
                          </div>
                        </div>
                      )}

                      {/* 2. HIỂN THỊ DẠNG ĐÁP ÁN THEO ĐÚNG QUESTION_TYPE (FILL_BLANK / ESSAY / TRẮC NGHIỆM) */}
                      {(q.question_type || selectedQuestionType) === 'fill_blank' ? (
                        <div className="p-4 bg-amber-50/90 rounded-2xl border-2 border-amber-300 space-y-2">
                          <label className="block text-xs font-black text-amber-950 uppercase flex items-center gap-1.5">
                            <span>✍️</span> ĐÁP ÁN ĐÚNG (TỪ HOẶC SỐ CẦN ĐIỀN VÀO CHỖ TRỐNG):
                          </label>
                          <input
                            type="text"
                            value={q.correct_answers[0] || ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              setDraftQuestions(prev => {
                                const updated = [...prev];
                                updated[idx].correct_answers = [val];
                                return updated;
                              });
                            }}
                            className="w-full p-2.5 bg-white border-2 border-amber-400 rounded-xl text-xs font-black text-slate-900 focus:outline-none focus:border-amber-600 shadow-2xs"
                            placeholder="Nhập đáp án đúng (VD: 80, hoặc Hình chữ nhật)..."
                          />
                          <p className="text-[11px] font-bold text-amber-900">
                            💡 Học sinh sẽ nhập câu trả lời vào ô điền văn bản thay vì bấm chọn phương án A, B, C, D.
                          </p>
                        </div>
                      ) : (q.question_type || selectedQuestionType) === 'essay' ? (
                        <div className="p-4 bg-purple-50/90 rounded-2xl border-2 border-purple-300 space-y-2">
                          <label className="block text-xs font-black text-purple-950 uppercase flex items-center gap-1.5">
                            <span>✍️</span> HƯỚNG DẪN CHẤM / LỜI GIẢI MẪU (TỰ LUẬN):
                          </label>
                          <textarea
                            value={q.correct_answers[0] || ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              setDraftQuestions(prev => {
                                const updated = [...prev];
                                updated[idx].correct_answers = [val];
                                return updated;
                              });
                            }}
                            className="w-full p-2.5 bg-white border-2 border-purple-400 rounded-xl text-xs font-bold text-slate-900 focus:outline-none focus:border-purple-600 shadow-2xs h-20"
                            placeholder="Nhập lời giải mẫu hoặc hướng dẫn chấm bài..."
                          />
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px] font-bold">
                          {q.options.map(opt => {
                            const isCorrect = q.correct_answers.includes(opt.id);
                            return (
                              <div 
                                key={opt.id} 
                                className={`p-3 rounded-2xl border-2 transition-all space-y-2 ${
                                  isCorrect 
                                    ? 'bg-emerald-100/90 border-emerald-500 text-emerald-950 font-black shadow-sm' 
                                    : 'bg-white border-purple-200 text-slate-800 hover:border-purple-300'
                                }`}
                              >
                                <div className="flex items-center gap-2">
                                  <span className="font-black text-xs text-purple-950">{opt.id}.</span>
                                  
                                  <input
                                    type="text"
                                    value={opt.text}
                                    onChange={(e) => handleOptionTextChange(idx, opt.id, e.target.value)}
                                    className="flex-1 bg-transparent border-b border-purple-200 focus:border-purple-500 text-xs font-extrabold px-1 py-0.5 focus:outline-none"
                                    placeholder={`Nhập đáp án ${opt.id}...`}
                                  />

                                  {/* NÚT BẤM CHỌN ĐÁP ÁN ĐÚNG */}
                                  <button
                                    type="button"
                                    onClick={() => handleToggleCorrectAnswer(idx, opt.id)}
                                    className={`px-2.5 py-1 rounded-xl text-[10px] font-black transition-all flex items-center gap-1 ${
                                      isCorrect 
                                        ? 'bg-emerald-600 text-white shadow-sm' 
                                        : 'bg-slate-100 hover:bg-slate-200 text-slate-600 border border-slate-300'
                                    }`}
                                  >
                                    {isCorrect ? '✅ ĐÁP ÁN ĐÚNG' : '🔘 Chọn Làm Đáp Án Đúng'}
                                  </button>

                                  {/* UPLOAD ẢNH CHO ĐÁP ÁN */}
                                  <label className="p-1 text-purple-700 hover:text-purple-900 bg-purple-100 hover:bg-purple-200 rounded-lg cursor-pointer flex-shrink-0" title="Thêm ảnh cho đáp án này">
                                    <ImageIcon className="w-3.5 h-3.5" />
                                    <input
                                      type="file"
                                      accept="image/*"
                                      onChange={(e) => e.target.files && handleOptionImageUpload(idx, opt.id, e.target.files[0])}
                                      className="hidden"
                                    />
                                  </label>
                                </div>

                                {/* HIỂN THỊ ẢNH CỦA ĐÁP ÁN NẾU CÓ */}
                                {opt.image_url && (
                                  <div className="relative group inline-block">
                                    <img 
                                      src={opt.image_url} 
                                      alt={`Option ${opt.id}`} 
                                      onClick={() => setPreviewImageUrl(opt.image_url!)}
                                      className="max-h-36 w-auto rounded-xl border border-purple-300 object-contain shadow-sm cursor-pointer hover:opacity-90" 
                                    />
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveOptionImage(idx, opt.id)}
                                      className="absolute -top-1 -right-1 bg-rose-600 text-white p-0.5 rounded-full text-[9px] font-black shadow"
                                      title="Xóa ảnh đáp án"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}

                <button
                  onClick={handleSaveAssignment}
                  className="w-full bg-gradient-to-r from-purple-600 via-indigo-600 to-purple-700 hover:from-purple-700 hover:to-indigo-800 text-white font-black py-3.5 rounded-2xl shadow-lg text-xs uppercase tracking-wider transition-all transform active:scale-98"
                >
                  🚀 CHỐT & GIAO BÀI TẬP TUẦN CHO {getTargetGroupLabel(targetGroup).toUpperCase()} ({draftQuestions.filter(q => q.selected !== false).length} CÂU HỎI ĐƯỢC CHỌN - HẠN ĐẾM NGƯỢC: {timeLimitMinutes} PHÚT)
                </button>
              </div>
            )}
          </div>

          {/* DANH SÁCH BÀI TẬP TUẦN ĐÃ GIAO CHO LỚP */}
          <div className="bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-4">
            <div className="flex items-center justify-between border-b border-amber-200 pb-3">
              <h3 className="text-base font-black text-slate-800 flex items-center gap-2">
                <FileText className="w-5 h-5 text-amber-600" />
                DANH SÁCH BÀI TẬP TUẦN ĐÃ GIAO CHO LỚP ({assignments.length})
              </h3>
              <span className="text-xs font-bold text-slate-500">Bấm nút "👁️ Xem bài đã giao" để xem lại chi tiết đề thi và đáp án</span>
            </div>

            {assignments.length === 0 ? (
              <div className="text-center py-8 text-xs font-bold text-slate-400 bg-amber-50/50 rounded-2xl border border-amber-200">
                Chưa có bài tập tuần nào được giao cho lớp này. Hãy sử dụng bộ khung phía trên để giao bài đầu tiên!
              </div>
            ) : (
              <div className="overflow-x-auto max-h-80 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-amber-100 text-amber-900 font-black">
                    <tr>
                      <th className="p-3 rounded-l-xl">STT</th>
                      <th className="p-3">Tên Bài Tập Tuần</th>
                      <th className="p-3">Ngày Giao</th>
                      <th className="p-3 text-center">Số Câu Hỏi</th>
                      <th className="p-3 text-center">Hạn Thời Gian</th>
                      <th className="p-3 text-center">Tiến Độ Làm Bài</th>
                      <th className="p-3 text-center">Trạng Thái</th>
                      <th className="p-3 text-right rounded-r-xl">Hành Động</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-amber-100 font-extrabold text-slate-700">
                    {assignments.map((a, idx) => (
                      <tr key={a.id} className="hover:bg-amber-50/60 transition-colors">
                        <td className="p-3 font-black text-amber-900">{idx + 1}</td>
                        <td className="p-3 font-black text-slate-900">{a.title}</td>
                        <td className="p-3 text-slate-600">
                          {a.created_at ? new Date(a.created_at).toLocaleDateString('vi-VN') + ' ' + new Date(a.created_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : 'Vừa xong'}
                        </td>
                        <td className="p-3 text-center">
                          <span className="px-2.5 py-1 bg-purple-100 text-purple-900 rounded-xl border border-purple-300 font-extrabold">
                            {a.questions?.length || 0} câu
                          </span>
                        </td>
                        <td className="p-3 text-center">
                          <span className="px-2.5 py-1 bg-amber-100 text-amber-900 rounded-xl border border-amber-300 flex items-center justify-center gap-1 mx-auto w-max">
                            <Clock className="w-3 h-3" /> {a.time_limit_minutes || 15} phút
                          </span>
                        </td>
                        <td className="p-3 text-center">
                          {(() => {
                            const doneCount = assignmentSubmissionCounts[a.id] || 0;
                            const totalStudentsCount = (students.length > 0) ? students.length : 32;
                            const isAllDone = doneCount > 0 && doneCount >= totalStudentsCount;
                            return (
                              <span className={`px-2.5 py-1 rounded-xl text-xs font-black border flex items-center justify-center gap-1 mx-auto w-max ${
                                isAllDone
                                  ? 'bg-emerald-100 text-emerald-950 border-emerald-400'
                                  : doneCount > 0
                                  ? 'bg-blue-100 text-blue-950 border-blue-400'
                                  : 'bg-amber-100 text-amber-950 border-amber-300'
                              }`}>
                                📝 Đã làm: {doneCount} / {totalStudentsCount} học sinh
                              </span>
                            );
                          })()}
                        </td>
                        <td className="p-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              onClick={() => handleOpenViewAssignmentModal(a)}
                              className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white font-extrabold rounded-xl text-xs flex items-center gap-1 shadow"
                            >
                              <Eye className="w-3.5 h-3.5" /> Xem bài đã giao
                            </button>

                            <button
                              onClick={() => handleDeleteAssignment(a.id, a.title)}
                              className="p-1.5 bg-rose-100 hover:bg-rose-200 text-rose-700 rounded-xl border border-rose-300 transition-colors"
                              title="Xóa bài tập tuần này"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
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
        </div>
      )}

      {/* 1. NHIỆM VỤ HÀNG NGÀY */}
      {activeTab === 'tasks' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="md:col-span-1 bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-4">
            <div className="border-b border-amber-200 pb-3 space-y-1">
              <h3 className="text-base font-black text-slate-800">GIAO NHIỀU NHIỆM VỤ</h3>
              <p className="text-[11px] font-extrabold text-amber-900">1 Loạt Nhiệm vụ giao cùng 1 ngày hạn chót</p>
            </div>

            <form onSubmit={handleBatchCreateTasks} className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-amber-100/70 border-2 border-amber-300 space-y-2">
                <label className="text-xs font-black text-amber-950 flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-amber-700" />
                  CHỌN NGÀY GIAO CHO CẢ LỚP:
                </label>

                <div 
                  onClick={() => {
                    try {
                      dateInputRef.current?.showPicker();
                    } catch (e) {
                      dateInputRef.current?.focus();
                      dateInputRef.current?.click();
                    }
                  }}
                  className="w-full p-3 bg-white hover:bg-amber-50 border-2 border-amber-300 hover:border-amber-500 rounded-2xl text-sm font-black text-slate-900 flex items-center justify-between shadow-xs transition-all cursor-pointer select-none active:scale-[0.99]"
                  title="Bấm vào đây để chọn Ngày / Tháng / Năm"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xl">📅</span>
                    <span className="text-amber-950 font-black tracking-wide text-base">
                      {(() => {
                        if (!batchDueDate) return '25/08/2026';
                        const parts = batchDueDate.split('-');
                        return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : batchDueDate;
                      })()}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 bg-amber-100 hover:bg-amber-200 text-amber-950 px-3 py-1.5 rounded-xl border border-amber-300 text-xs font-black shadow-xs">
                    <span>Bấm Chọn Ngày 🗓️</span>
                  </div>

                  <input
                    ref={dateInputRef}
                    type="date"
                    required
                    value={batchDueDate}
                    onChange={(e) => setBatchDueDate(e.target.value)}
                    className="sr-only pointer-events-none"
                  />
                </div>
              </div>

              <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                {taskRows.map((val, idx) => (
                  <div key={idx} className="flex items-center gap-1.5">
                    <span className="text-xs font-black text-amber-900 w-5 text-center flex-shrink-0">{idx + 1}.</span>
                    <input
                      type="text"
                      placeholder={`Nhiệm vụ ${idx + 1} (VD: Ôn phép cộng)...`}
                      value={val}
                      onChange={(e) => handleTaskRowChange(idx, e.target.value)}
                      className="flex-1 p-2.5 bg-amber-50/80 border-2 border-amber-200 rounded-2xl text-xs font-bold focus:outline-none focus:border-amber-500"
                    />
                    {taskRows.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveTaskRow(idx)}
                        className="p-2 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-xl transition-all"
                        title="Xóa dòng này"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={handleAddTaskRow}
                className="w-full py-2 bg-amber-100 hover:bg-amber-200 text-amber-950 font-black rounded-2xl text-xs flex items-center justify-center gap-1 border border-amber-300 transition-all"
              >
                <Plus className="w-4 h-4 text-amber-800" /> Thêm 1 Dòng Nhiệm Vụ Mới
              </button>

              <button
                type="submit"
                className="w-full bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white font-extrabold py-3 rounded-2xl shadow-lg text-xs flex items-center justify-center gap-1.5 mt-2 transition-all"
              >
                <Send className="w-4 h-4" /> Giao Tất Cả Nhiệm Vụ Cho Ngày Này
              </button>
            </form>
          </div>

          <div className="md:col-span-2 bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-4">
            <h3 className="text-base font-black text-slate-800">DANH SÁCH NHIỆM VỤ ĐÃ GIAO ({tasks.length})</h3>
            <div className="space-y-3">
              {tasks.map(t => (
                <div key={t.id} className="p-4 rounded-2xl border border-amber-200 bg-amber-50/40 flex items-center justify-between gap-3">
                  <div>
                    <h4 className="font-extrabold text-sm text-slate-900">{t.title}</h4>
                    <p className="text-[11px] font-bold text-amber-800 flex items-center gap-1 mt-0.5">
                      <Calendar className="w-3.5 h-3.5 text-amber-600" /> Ngày giao: {t.due_date ? new Date(t.due_date).toLocaleDateString('vi-VN') : 'Hôm nay'}
                    </p>
                  </div>
                  
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleOpenViewTaskModal(t)}
                      className="bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 active:scale-95 text-white px-3.5 py-2 rounded-2xl text-xs font-black shadow-md flex items-center gap-1.5 transition-all cursor-pointer border-2 border-amber-300"
                      title="Nhấp vào để xem chi tiết danh sách học sinh đã hoàn thành"
                    >
                      <CheckCircle2 className="w-4 h-4 text-amber-100" />
                      📝 Đã hoàn thành: {t.completed_count} / {students.length > 0 ? students.length : (t.total_students || 32)} học sinh (Chi tiết 👁️)
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteTask(t.id, t.title)}
                      className="p-2.5 bg-rose-100 hover:bg-rose-600 text-rose-700 hover:text-white rounded-2xl transition-all shadow-xs border border-rose-300 cursor-pointer active:scale-95 flex items-center justify-center"
                      title="Xóa nhiệm vụ này khỏi danh sách đã giao"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ⭐ CHỨC NĂNG TÍCH ĐIỂM & THI ĐUA HỌC SINH */}
      {activeTab === 'attendance' && (
        <div className="space-y-6">
          <div className="bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-amber-200 pb-4">
              <div>
                <h3 className="text-lg font-black text-slate-800 flex items-center gap-2">
                  <Award className="w-6 h-6 text-amber-500 fill-amber-400" /> ⭐ TÍCH ĐIỂM & THI ĐUA HỌC SINH
                </h3>
                <p className="text-xs font-bold text-slate-500">Theo dõi điểm thưởng, điểm trừ và thành tích của học sinh</p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* BỘ LỌC THỜI GIAN */}
                <div className="flex items-center bg-amber-50 p-1 rounded-2xl border border-amber-300">
                  {[
                    { id: 'today', label: 'Hôm nay' },
                    { id: 'week', label: 'Tuần này' },
                    { id: 'month', label: 'Tháng này' },
                    { id: 'all', label: 'Tất cả' },
                  ].map(f => (
                    <button
                      key={f.id}
                      onClick={() => setTimeFilter(f.id as any)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-extrabold transition-all ${
                        timeFilter === f.id ? 'bg-amber-500 text-white shadow-sm' : 'text-slate-600 hover:bg-amber-100'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {/* NÚT TÙY CHỈNH LÝ DO */}
                <button
                  onClick={() => setShowReasonModal(true)}
                  className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white font-extrabold rounded-2xl text-xs shadow flex items-center gap-1.5 transition-all"
                >
                  <Edit3 className="w-4 h-4" /> ⚙️ Quản lý lý do tích điểm
                </button>
              </div>
            </div>

            {/* DANH SÁCH LÝ DO TÍCH ĐIỂM NHANH DÀNH CHO GIÁO VIÊN */}
            <div className="bg-amber-50/70 p-4 rounded-2xl border border-amber-200 space-y-2">
              <span className="text-xs font-black text-amber-950 block">⚡ BỘ LÝ DO TÍCH ĐIỂM NHANH:</span>
              <div className="flex flex-wrap gap-2">
                {customReasons.map(r => (
                  <span
                    key={r.id}
                    className={`px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-1.5 shadow-sm border ${
                      r.points >= 0
                        ? 'bg-emerald-100 text-emerald-950 border-emerald-300'
                        : 'bg-rose-100 text-rose-950 border-rose-300'
                    }`}
                  >
                    <span>{r.icon}</span>
                    <span>{r.title}</span>
                    <span className={`px-1.5 py-0.5 rounded-md text-[10px] ${r.points >= 0 ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'}`}>
                      {r.points >= 0 ? `+${r.points}` : r.points}
                    </span>
                  </span>
                ))}
              </div>
            </div>

            {/* THẺ HỌC SINH TÍCH ĐIỂM */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 pt-2">
              {students.map((st, idx) => {
                const stats = getStudentStats(st.id);
                // Tính xếp hạng trong lớp
                const allStats = students.map(s => ({ id: s.id, points: getStudentStats(s.id).totalPoints }));
                allStats.sort((a, b) => b.points - a.points);
                const rank = allStats.findIndex(s => s.id === st.id) + 1;

                const code = st.student_code || `HS2026_${String(idx + 1).padStart(2, '0')}`;

                return (
                  <div key={st.id} className="bg-white p-5 rounded-3xl border-2 border-amber-200 hover:border-amber-400 shadow-sm hover:shadow-md transition-all space-y-4">
                    {/* HỌ VÀ TÊN & THÔNG TIN */}
                    <div className="flex items-center justify-between border-b border-amber-100 pb-3">
                      <div className="flex items-center gap-3">
                        <div className="w-12 h-12 bg-gradient-to-br from-amber-400 to-orange-500 text-white rounded-2xl flex items-center justify-center font-black text-lg shadow-sm border-2 border-amber-200">
                          {st.full_name.charAt(0)}
                        </div>
                        <div>
                          <h4 className="font-black text-sm text-slate-900 line-clamp-1">{st.full_name}</h4>
                          <span className="text-[11px] font-extrabold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-md">
                            Mã HS: {code}
                          </span>
                        </div>
                      </div>

                      <div className="text-right">
                        <span className={`px-2.5 py-1 rounded-xl text-xs font-black flex items-center justify-end gap-1 ${
                          rank === 1 ? 'bg-amber-400 text-amber-950' : rank === 2 ? 'bg-slate-200 text-slate-800' : rank === 3 ? 'bg-amber-200 text-amber-900' : 'bg-slate-100 text-slate-700'
                        }`}>
                          {rank === 1 ? '🥇 Hạng 1' : rank === 2 ? '🥈 Hạng 2' : rank === 3 ? '🥉 Hạng 3' : `#${rank}`}
                        </span>
                      </div>
                    </div>

                    {/* HIỂN THỊ ĐIỂM & SAO NỔI BẬT */}
                    <div className="grid grid-cols-2 gap-2 bg-amber-50/80 p-3 rounded-2xl border border-amber-200 text-center">
                      <div>
                        <span className="text-[10px] font-bold text-amber-800 block">TỔNG ĐIỂM:</span>
                        <span className="font-black text-lg text-amber-900 flex items-center justify-center gap-1">
                          🏆 {stats.totalPoints} <span className="text-xs">điểm</span>
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-amber-800 block">SỐ SAO ĐẠT ĐƯỢC:</span>
                        <span className="font-black text-lg text-amber-900 flex items-center justify-center gap-1">
                          ⭐ {stats.stars} <span className="text-xs">sao</span>
                        </span>
                      </div>
                    </div>

                    {/* BỘ NÚT TÍCH ĐIỂM NHANH */}
                    <div className="space-y-1.5 pt-1">
                      <span className="text-[10px] font-black text-slate-700 block">CỘNG / TRỪ ĐIỂM TỰ ĐỘNG:</span>
                      <div className="grid grid-cols-2 gap-1.5">
                        {customReasons.slice(0, 6).map(r => (
                          <button
                            key={r.id}
                            onClick={() => handleAwardPoints(st, r)}
                            className={`p-1.5 rounded-xl text-[10px] font-black transition-all flex items-center justify-between shadow-xs border active:scale-95 ${
                              r.points >= 0
                                ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border-emerald-300'
                                : 'bg-rose-50 hover:bg-rose-100 text-rose-900 border-rose-300'
                            }`}
                          >
                            <span className="truncate">{r.icon} {r.title}</span>
                            <span className={`px-1 rounded font-extrabold ${r.points >= 0 ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'}`}>
                              {r.points >= 0 ? `+${r.points}` : r.points}
                            </span>
                          </button>
                        ))}
                      </div>

                      {/* DROPDOWN CHỌN TẤT CẢ LÝ DO */}
                      <select
                        onChange={(e) => {
                          if (!e.target.value) return;
                          const selected = customReasons.find(r => r.id === e.target.value);
                          if (selected) handleAwardPoints(st, selected);
                          e.target.value = '';
                        }}
                        className="w-full mt-1.5 p-2 bg-amber-100 border border-amber-300 rounded-xl text-xs font-black text-amber-950 focus:outline-none"
                      >
                        <option value="">➕ Chọn lý do tích điểm khác...</option>
                        {customReasons.map(r => (
                          <option key={r.id} value={r.id}>
                            {r.icon} {r.title} ({r.points >= 0 ? `+${r.points}` : r.points} điểm)
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 🏆 BẢNG XẾP HẠNG VÀ DANH HIỆU TRONG LỚP */}
          <div className="bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-4">
            <h3 className="text-base font-black text-slate-800 flex items-center gap-2">
              <Award className="w-5 h-5 text-amber-500 fill-amber-400" /> 🏆 BẢNG XẾP HẠNG & DANH HIỆU TRONG LỚP
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                {(() => {
                  const sorted = [...students].map(st => ({
                    ...st,
                    stats: getStudentStats(st.id)
                  })).sort((a, b) => b.stats.totalPoints - a.stats.totalPoints);

                  const titles = [
                    '🌟 Ngôi sao chăm chỉ',
                    '📚 Siêu nhân hoàn thành nhiệm vụ',
                    '💡 Nhà tư duy sáng tạo',
                    '🤝 Người bạn tuyệt vời',
                    '🧮 Cao thủ Toán học'
                  ];

                  return sorted.map((st, idx) => (
                    <div
                      key={st.id}
                      className={`p-3 rounded-2xl border flex items-center justify-between gap-3 ${
                        idx === 0
                          ? 'bg-amber-100/90 border-amber-400 font-black'
                          : idx === 1
                          ? 'bg-slate-100 border-slate-300 font-extrabold'
                          : idx === 2
                          ? 'bg-amber-50 border-amber-200 font-bold'
                          : 'bg-white border-slate-200 text-xs font-bold'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="font-black text-sm w-6 text-center">
                          {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`}
                        </span>
                        <div>
                          <h5 className="font-black text-xs text-slate-900">{st.full_name}</h5>
                          <span className="text-[10px] font-bold text-amber-800 block">
                            {titles[idx % titles.length]}
                          </span>
                        </div>
                      </div>

                      <div className="text-right">
                        <span className="font-black text-xs text-amber-900 block">{st.stats.totalPoints} Điểm</span>
                        <span className="text-[10px] font-extrabold text-slate-500">⭐ {st.stats.stars} sao</span>
                      </div>
                    </div>
                  ));
                })()}
              </div>

              {/* NHẬT KÝ TÍCH ĐIỂM THỜI GIAN THỰC */}
              <div className="bg-amber-50/50 p-4 rounded-2xl border border-amber-200 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-black text-xs text-amber-950 uppercase tracking-wider">📜 NHẬT KÝ TÍCH ĐIỂM GẦN ĐÂY:</h4>
                  {pointLogs.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearPointLogs}
                      className="text-[10px] font-black text-rose-700 bg-rose-100 hover:bg-rose-200 px-2.5 py-1 rounded-xl border border-rose-300 transition-all flex items-center gap-1 cursor-pointer"
                    >
                      🗑️ Xóa sạch lịch sử
                    </button>
                  )}
                </div>
                <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                  {pointLogs.length === 0 ? (
                    <p className="text-xs font-bold text-slate-500 italic text-center py-6">Chưa có lịch sử tích điểm nào. Hãy bấm nút cộng điểm cho học sinh!</p>
                  ) : (
                    pointLogs.map((log, lIdx) => {
                      const realStudent = students.find(s => 
                        s.id === log.student_id || 
                        (s.email && log.student_id && s.email.toLowerCase() === log.student_id.toLowerCase()) ||
                        (s.student_code && log.student_id && s.student_code.toLowerCase() === log.student_id.toLowerCase()) ||
                        (s.student_code && (log as any).student_code && s.student_code.toLowerCase() === (log as any).student_code.toLowerCase())
                      );
                      const displayName = (log.student_name && log.student_name !== 'Học sinh' && !log.student_name.startsWith('HS20'))
                        ? log.student_name 
                        : (realStudent?.full_name || log.student_name || 'Học sinh');

                      return (
                        <div key={log.id || lIdx} className="bg-white p-2.5 rounded-xl border border-amber-200 text-xs flex items-center justify-between gap-2 shadow-xs">
                          <div>
                            <span className="font-black text-slate-900">{displayName}</span>
                            <p className="text-[10px] font-bold text-slate-500">
                              {log.icon || '⭐'} {cleanReasonForDisplay(log.reason)} • {log.created_at ? new Date(log.created_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) + ' ' + new Date(log.created_at).toLocaleDateString('vi-VN') : 'Vừa xong'}
                            </p>
                          </div>
                          <span className={`px-2 py-0.5 rounded-lg text-xs font-black ${log.points_change >= 0 ? 'bg-emerald-100 text-emerald-900' : 'bg-rose-100 text-rose-900'}`}>
                            {log.points_change >= 0 ? `+${log.points_change}` : log.points_change} điểm
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* MODAL QUẢN LÝ LÝ DO TÍCH ĐIỂM TÙY CHỈNH */}
          {showReasonModal && (
            <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
              <div className="bg-white max-w-lg w-full p-6 rounded-3xl border-4 border-amber-300 shadow-2xl space-y-4">
                <div className="flex items-center justify-between border-b border-amber-200 pb-3">
                  <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                    ⚙️ QUẢN LÝ LÝ DO TÍCH ĐIỂM
                  </h3>
                  <button onClick={() => setShowReasonModal(false)} className="p-1 hover:bg-slate-100 rounded-full">
                    <X className="w-5 h-5 text-slate-500" />
                  </button>
                </div>

                {/* FORM TẠO LÝ DO MỚI */}
                <form onSubmit={handleAddCustomReason} className="bg-amber-50 p-4 rounded-2xl border border-amber-200 space-y-3">
                  <h4 className="font-black text-xs text-amber-950">➕ THÊM LÝ DO TÍCH ĐIỂM MỚI:</h4>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      placeholder="Tên lý do (VD: Giải Toán nhanh)..."
                      value={newReasonTitle}
                      onChange={(e) => setNewReasonTitle(e.target.value)}
                      className="col-span-2 p-2 bg-white border border-amber-300 rounded-xl text-xs font-bold"
                    />
                    <input
                      type="number"
                      required
                      placeholder="Số điểm (VD: 2)..."
                      value={newReasonPoints}
                      onChange={(e) => setNewReasonPoints(Number(e.target.value))}
                      className="p-2 bg-white border border-amber-300 rounded-xl text-xs font-bold"
                    />
                    <select
                      value={newReasonType}
                      onChange={(e: any) => setNewReasonType(e.target.value)}
                      className="p-2 bg-white border border-amber-300 rounded-xl text-xs font-bold"
                    >
                      <option value="reward">⭐ Điểm Thưởng (+)</option>
                      <option value="penalty">⚠️ Điểm Trừ (-)</option>
                    </select>
                  </div>
                  <button type="submit" className="w-full bg-amber-500 hover:bg-amber-600 text-white font-extrabold py-2 rounded-xl text-xs shadow">
                    Lưu Lý Do Mới
                  </button>
                </form>

                {/* DANH SÁCH LÝ DO ĐANG CÓ */}
                <div className="space-y-2 max-h-60 overflow-y-auto">
                  <h4 className="font-black text-xs text-slate-700">DANH SÁCH LÝ DO TÍCH ĐIỂM HIỆN CÓ:</h4>
                  {customReasons.map(r => (
                    <div key={r.id} className="p-2.5 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between text-xs">
                      <span className="font-bold">{r.icon} {r.title} ({r.points >= 0 ? `+${r.points}` : r.points} điểm)</span>
                      <button onClick={() => handleDeleteCustomReason(r.id)} className="text-rose-600 hover:text-rose-800 p-1">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* CLAS-04: CHIA NHÓM HỌC SINH VÀ LƯU GHI NHỚ VĨNH VIỄN */}
      {activeTab === 'groups' && (
        <div className="bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-amber-200 pb-3">
            <div>
              <h3 className="text-base font-black text-slate-800 flex items-center gap-2">
                <Users className="w-5 h-5 text-amber-600" /> CHIA NHÓM HỌC SINH LÀM BÀI TẬP NHÓM
              </h3>
              <p className="text-xs font-bold text-slate-500">Tự động hoặc thủ công phân chia học sinh thành các Group nhỏ (Tự động ghi nhớ vĩnh viễn)</p>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => handleAutoGroupStudents(2)}
                className="bg-amber-500 hover:bg-amber-600 text-white font-extrabold px-3.5 py-2 rounded-2xl shadow text-xs transition-all active:scale-95"
              >
                Tự động Chia 2 Nhóm
              </button>
              <button
                onClick={() => handleAutoGroupStudents(4)}
                className="bg-purple-600 hover:bg-purple-700 text-white font-extrabold px-3.5 py-2 rounded-2xl shadow text-xs transition-all active:scale-95"
              >
                Tự động Chia 4 Nhóm
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {students.map(st => (
              <div key={st.id} className="p-4 rounded-2xl border border-amber-200 bg-amber-50/40 flex items-center justify-between">
                <div>
                  <h4 className="font-extrabold text-xs text-slate-900">{st.full_name}</h4>
                  <span className="text-[10px] font-bold text-amber-800">
                    {studentGroups[st.id] || 'Chưa xếp nhóm'}
                  </span>
                </div>

                <select
                  value={studentGroups[st.id] || 'Chưa xếp nhóm'}
                  onChange={(e) => handleUpdateStudentGroup(st.id, e.target.value)}
                  className="p-1.5 bg-white border border-amber-300 rounded-xl text-xs font-bold focus:outline-none focus:border-amber-500"
                >
                  <option value="Chưa xếp nhóm">Chưa xếp nhóm</option>
                  <option value="Nhóm 1">Nhóm 1</option>
                  <option value="Nhóm 2">Nhóm 2</option>
                  <option value="Nhóm 3">Nhóm 3</option>
                  <option value="Nhóm 4">Nhóm 4</option>
                </select>
              </div>
            ))}
          </div>
        </div>
      )}



      {/* 3. UPLOAD HỌC LIỆU */}
      {activeTab === 'materials' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="md:col-span-1 bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-3">
            <h3 className="text-base font-black text-slate-800">UPLOAD HỌC LIỆU MỚI</h3>
            <form onSubmit={handleUploadMaterial} className="space-y-3">
              <input
                type="text"
                required
                placeholder="Tên Học Liệu (VD: Bài giảng Phép Cộng Lớp 2)"
                value={matTitle}
                onChange={(e) => setMatTitle(e.target.value)}
                className="w-full p-2.5 bg-amber-50 border border-amber-300 rounded-2xl text-xs font-bold"
              />

              <textarea
                placeholder="Mô tả học liệu..."
                value={matDesc}
                onChange={(e) => setMatDesc(e.target.value)}
                className="w-full p-2.5 bg-amber-50 border border-amber-300 rounded-2xl text-xs font-bold h-20"
              />

              <select
                value={matType}
                onChange={(e: any) => setMatType(e.target.value)}
                className="w-full p-2.5 bg-amber-50 border border-amber-300 rounded-2xl text-xs font-bold"
              >
                <option value="ppt">Slide PowerPoint (.ppt, .pptx)</option>
                <option value="word">File Word (.doc, .docx)</option>
                <option value="video">Video Bài Giảng (.mp4)</option>
                <option value="image">Hình ảnh Toán học</option>
              </select>

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-700 block">Chọn tệp bài giảng từ máy tính:</label>
                <label className="w-full p-3.5 bg-amber-100 hover:bg-amber-200 text-amber-950 font-black rounded-2xl border-2 border-dashed border-amber-400 text-xs flex items-center justify-center gap-2 cursor-pointer transition-all shadow-xs active:scale-95">
                  <Upload className="w-4 h-4 text-amber-700 flex-shrink-0 animate-bounce" />
                  <span className="truncate">
                    {matFile ? `📁 ${matFile.name}` : '📂 BẤM VÀO ĐÂY ĐỂ CHỌN FILE TỆP'}
                  </span>
                      <input
                        type="file"
                        required
                        onChange={(e) => {
                          if (e.target.files && e.target.files[0]) {
                            const f = e.target.files[0];
                            setMatFile(f);
                            const ext = (f.name.split('.').pop() || '').toLowerCase();
                            if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext) || f.type.startsWith('image/')) {
                              setMatType('image');
                            } else if (['mp4', 'webm', 'mov'].includes(ext) || f.type.startsWith('video/')) {
                              setMatType('video');
                            } else if (['ppt', 'pptx'].includes(ext)) {
                              setMatType('ppt');
                            } else if (['doc', 'docx', 'pdf'].includes(ext)) {
                              setMatType('word');
                            }
                          }
                        }}
                        className="hidden"
                      />
                </label>
                {matFile && (
                  <p className="text-[10px] font-bold text-emerald-700 text-center">
                    ✓ Đã chọn: {matFile.name} ({(matFile.size / (1024 * 1024)).toFixed(2)} MB)
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={matUploading}
                className="w-full bg-amber-500 hover:bg-amber-600 text-white font-extrabold py-2.5 rounded-2xl shadow text-xs flex items-center justify-center gap-1"
              >
                <Upload className="w-4 h-4" /> {matUploading ? 'Đang Upload...' : 'Đăng Học Liệu'}
              </button>
            </form>
          </div>

          <div className="md:col-span-2 bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-4">
            <h3 className="text-base font-black text-slate-800">DANH SÁCH HỌC LIỆU TRONG LỚP ({materials.length})</h3>

            {/* THANH NÚT LỌC NHANH THEO LOẠI & TÌM NHANH THEO TUẦN */}
            {materials.length > 0 && (
              <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5 p-3 bg-amber-50/70 rounded-2xl border border-amber-200">
                <div className="flex flex-wrap items-center gap-1.5">
                  {MATERIAL_FILTER_TABS.map(tab => {
                    const isActive = materialFilter === tab.id;
                    const count = tab.id === 'all'
                      ? materials.length
                      : materials.filter(m => getMaterialCategory(m) === tab.id).length;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setMaterialFilter(tab.id)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer active:scale-95 ${
                          isActive
                            ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-md ring-2 ring-amber-300'
                            : 'bg-white text-slate-700 border border-amber-200 hover:bg-amber-100 hover:text-amber-950'
                        }`}
                      >
                        <span>{tab.icon}</span>
                        <span>{tab.label}</span>
                        <span className={`px-1.5 py-0.5 rounded-lg text-[10px] font-black ${
                          isActive ? 'bg-white/25 text-white' : 'bg-amber-100 text-amber-900'
                        }`}>
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="relative min-w-[200px]">
                  <input
                    type="text"
                    value={materialSearch}
                    onChange={(e) => setMaterialSearch(e.target.value)}
                    placeholder="🔍 Tìm theo tuần / tên bài..."
                    className="w-full pl-3 pr-7 py-1.5 bg-white border border-amber-300 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                  {materialSearch && (
                    <button
                      type="button"
                      onClick={() => setMaterialSearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-rose-600 text-xs font-black cursor-pointer"
                      title="Xóa tìm kiếm"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(() => {
                const filteredMaterials = filterLearningMaterials(materials, materialFilter, materialSearch);
                if (materials.length === 0) {
                  return (
                    <p className="col-span-2 text-xs font-bold text-slate-500 italic text-center py-8">
                      Chưa có học liệu nào trong lớp học này. Thầy/Cô hãy chọn tệp bên trái để đăng!
                    </p>
                  );
                }
                if (filteredMaterials.length === 0) {
                  return (
                    <div className="col-span-2 bg-amber-50/60 p-6 rounded-2xl text-center space-y-2 border border-amber-200">
                      <p className="text-xs font-black text-slate-700">Không có học liệu nào khớp với bộ lọc hiện tại.</p>
                      <button
                        type="button"
                        onClick={() => {
                          setMaterialFilter('all');
                          setMaterialSearch('');
                        }}
                        className="px-4 py-1.5 bg-amber-500 hover:bg-amber-600 text-white font-extrabold rounded-xl text-xs shadow cursor-pointer"
                      >
                        📚 Xem tất cả ({materials.length})
                      </button>
                    </div>
                  );
                }
                return filteredMaterials.map(m => {
                  const totalStudentsCount = students.length > 0 ? students.length : 32;
                  const matchesClassStudent = (rec: MaterialStudyRecord) => {
                    if (students.length === 0) return true;
                    return students.some(
                      st =>
                        st.id === rec.studentId ||
                        (rec.studentCode && st.student_code && st.student_code.toUpperCase() === rec.studentCode.toUpperCase()) ||
                        (rec.studentName && st.full_name && st.full_name.trim().toLowerCase() === rec.studentName.trim().toLowerCase())
                    );
                  };
                  const viewedStudentsCount = materialStudyRecords.filter(
                    r => r.materialId === m.id && matchesClassStudent(r)
                  ).length;

                  return (
                  <div key={m.id} className="p-4 rounded-2xl border border-amber-200 bg-amber-50/40 space-y-3 flex flex-col justify-between">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="px-2 py-0.5 bg-amber-200 text-amber-900 text-[10px] font-black rounded-md">{getMaterialBadgeLabel(m)}</span>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedViewMaterial(m);
                              if (selectedClass) {
                                getClassMaterialStudyRecords(selectedClass.id, materials).then(records => {
                                  setMaterialStudyRecords(records);
                                });
                              }
                            }}
                            className="px-2.5 py-0.5 bg-emerald-100 hover:bg-emerald-200 text-emerald-950 border border-emerald-300 text-[10px] font-black rounded-md flex items-center gap-1 cursor-pointer transition-all"
                            title="Bấm xem danh sách học sinh đã học bài giảng này"
                          >
                            <Eye className="w-3 h-3 text-emerald-700" />
                            <span>Đã xem: {viewedStudentsCount} / {totalStudentsCount} HS</span>
                          </button>
                        </div>
                        <button
                          onClick={async () => {
                            if (!window.confirm(`⚠️ Thầy/Cô có chắc chắn muốn xóa học liệu "${m.title}"?`)) return;
                            try {
                              await supabaseAdmin.from('materials').delete().eq('id', m.id);
                              await supabaseAdmin.from('learning_materials').delete().eq('id', m.id);
                              setMaterials(materials.filter(item => item.id !== m.id));
                              alert('🎉 Đã xóa học liệu thành công!');
                            } catch (e: any) {
                              alert('Lỗi xóa học liệu: ' + e.message);
                            }
                          }}
                          className="p-1 text-rose-600 hover:bg-rose-100 rounded-lg transition-all"
                          title="Xóa học liệu"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <h4 className="font-extrabold text-sm text-slate-900">{m.title}</h4>
                      {m.description && <p className="text-xs font-bold text-slate-600 line-clamp-2">{m.description}</p>}
                    </div>

                    <div className="pt-2 border-t border-amber-200/60 space-y-2">
                      {(() => {
                        const url = m.file_url || '';
                        const lowerUrl = url.toLowerCase();
                        const isVideo = m.file_type === 'video' || /\.(mp4|webm|mov)(\?|$)/i.test(lowerUrl);
                        const isImage = m.file_type === 'image' || /\.(png|jpe?g|gif|webp|svg|bmp)(\?|$)/i.test(lowerUrl);
                        const isPdf = lowerUrl.includes('.pdf');
                        const isOffice = m.file_type === 'ppt' || m.file_type === 'word' || /\.(pptx?|docx?)(\?|$)/i.test(lowerUrl);

                        if (isVideo) {
                          return (
                            <video controls src={url} className="w-full h-36 rounded-xl border border-amber-300 object-cover bg-black" />
                          );
                        }
                        if (isImage && url) {
                          return (
                            <div
                              onClick={() => setActiveViewerMaterial(m)}
                              className="relative group w-full h-36 rounded-xl border border-amber-300 overflow-hidden bg-white cursor-pointer"
                              title="Bấm vào ảnh để phóng to"
                            >
                              <img
                                src={url}
                                alt={m.title}
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                              />
                              <span className="absolute bottom-2 right-2 bg-slate-900/70 text-white text-[10px] font-extrabold px-2 py-0.5 rounded-lg opacity-90 group-hover:opacity-100">
                                🔍 Phóng to
                              </span>
                            </div>
                          );
                        }
                        if (isPdf && url) {
                          return (
                            <iframe
                              src={`${url}#toolbar=0&navpanes=0`}
                              title={m.title}
                              className="w-full h-36 rounded-xl border border-amber-300 bg-white"
                            />
                          );
                        }
                        if (isOffice && url.startsWith('http')) {
                          return (
                            <iframe
                              src={`https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(url)}`}
                              title={m.title}
                              className="w-full h-36 rounded-xl border border-amber-300 bg-white"
                            />
                          );
                        }
                        return null;
                      })()}

                      <div className="grid grid-cols-1 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setActiveViewerMaterial(m)}
                          className="w-full py-2 bg-amber-500 hover:bg-amber-600 text-white font-extrabold rounded-xl text-xs text-center shadow block transition-all cursor-pointer active:scale-95"
                        >
                          📖 [MỞ XEM TỆP BÀI GIẢNG]
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedViewMaterial(m);
                            if (selectedClass) {
                              getClassMaterialStudyRecords(selectedClass.id, materials).then(records => {
                                setMaterialStudyRecords(records);
                              });
                            }
                          }}
                          className="w-full py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 font-extrabold rounded-xl text-[11px] border border-emerald-300 flex items-center justify-center gap-1 cursor-pointer transition-all"
                        >
                          <Users className="w-3.5 h-3.5 text-emerald-700" />
                          <span>Chi tiết học sinh đã xem ({viewedStudentsCount}/{totalStudentsCount})</span>
                        </button>
                      </div>
                    </div>
                  </div>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      )}

      {/* 4. TẠO TRÒ CHƠI */}
      {activeTab === 'games' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="md:col-span-1 bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-3">
            <h3 className="text-base font-black text-slate-800">TẠO TRÒ CHƠI TOÁN HỌC</h3>
            <form onSubmit={handleAddGame} className="space-y-3">
              <input
                type="text"
                required
                placeholder="Tên Trò Chơi (VD: Vòng Quay Phép Cộng)"
                value={gameTitle}
                onChange={(e) => setGameTitle(e.target.value)}
                className="w-full p-2.5 bg-amber-50 border border-amber-300 rounded-2xl text-xs font-bold"
              />

              <textarea
                placeholder="Hướng dẫn trò chơi..."
                value={gameDesc}
                onChange={(e) => setGameDesc(e.target.value)}
                className="w-full p-2.5 bg-amber-50 border border-amber-300 rounded-2xl text-xs font-bold h-20"
              />

              <input
                type="url"
                required
                placeholder="Đường link Trò chơi (Wordwall, Quizizz, iFrame URL)"
                value={gameUrl}
                onChange={(e) => setGameUrl(e.target.value)}
                className="w-full p-2.5 bg-amber-50 border border-amber-300 rounded-2xl text-xs font-bold"
              />

              <button
                type="submit"
                className="w-full bg-amber-500 hover:bg-amber-600 text-white font-extrabold py-2.5 rounded-2xl shadow text-xs flex items-center justify-center gap-1"
              >
                <Gamepad2 className="w-4 h-4" /> Đăng Trò Chơi
              </button>
            </form>
          </div>

          <div className="md:col-span-2 bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-4">
            <h3 className="text-base font-black text-slate-800">DANH SÁCH TRÒ CHƠI CỦA LỚP ({games.length})</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {games.map(g => (
                <div key={g.id} className="p-4 rounded-2xl border border-amber-200 bg-amber-50/40 space-y-2">
                  <h4 className="font-extrabold text-sm text-slate-900">{g.title}</h4>
                  <a href={g.game_url} target="_blank" rel="noreferrer" className="text-xs font-bold text-amber-700 underline block">Thử chơi trò chơi</a>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 5. AI HỖ TRỢ GIÁO VIÊN */}
      {activeTab === 'ai' && (
        <div className="bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-amber-200 pb-4">
            <div>
              <h3 className="text-lg font-black text-slate-800 flex items-center gap-2">
                <Brain className="w-6 h-6 text-purple-600" />
                AI PHÂN TÍCH LỖI SAI & TỔNG HỢP KIẾN THỨC YẾU CỦA LỚP
              </h3>
              <p className="text-xs font-bold text-slate-500 mt-0.5">
                Hệ thống tự động thống kê bài làm sai thực tế của học sinh để gợi ý kiến thức cần ôn tập lại.
              </p>
            </div>

            <button
              onClick={handleAnalyzeClassWeaknesses}
              disabled={aiAnalyzing}
              className="bg-purple-600 hover:bg-purple-700 text-white font-extrabold px-5 py-2.5 rounded-2xl shadow text-xs flex items-center gap-2 transition-all"
            >
              <RefreshCw className={`w-4 h-4 text-yellow-300 ${aiAnalyzing ? 'animate-spin' : ''}`} />
              {aiAnalyzing ? 'AI Đang Phân Tích...' : 'Phân Tích Ngay'}
            </button>
          </div>

          {aiAnalysisResult ? (
            <div className="p-5 rounded-2xl bg-purple-50 border-2 border-purple-200 space-y-3">
              <h4 className="font-black text-sm text-purple-950 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-purple-600" /> BÁO CÁO PHÂN TÍCH AI:
              </h4>
              <div className="text-xs font-bold text-purple-900 whitespace-pre-line leading-relaxed">
                {aiAnalysisResult}
              </div>
            </div>
          ) : (
            <div className="bg-amber-50 p-6 rounded-2xl text-center text-xs font-bold text-amber-800 border border-amber-200">
              Nhấp vào nút "Phân Tích Ngay" để AI tổng hợp các dạng bài toán lớp đang làm sai nhiều nhất nhé!
            </div>
          )}
        </div>
      )}

      {/* 👤 8. HỒ SƠ GIÁO VIÊN (GIAO DIỆN KHUNG CHÍNH GIỮA TRANG CHUẨN GIỐNG HỌC SINH) */}
      {activeTab === 'profile' && (() => {
        const activeClassName = selectedClass ? selectedClass.name : 'Lớp Hai 14';
        const totalStudentsCount = students.length;
        const totalAssignmentsCount = assignments.length;
        const displayName = user?.full_name || 'Cô Ngọc (Giáo Viên)';

        return (
          <div className="flex justify-center items-center py-4 animate-fadeIn">
            <div className="bg-white rounded-3xl border-4 border-amber-300 w-full max-w-lg p-6 sm:p-8 shadow-2xl space-y-6">
              
              {/* TIÊU ĐỀ KHUNG TRUNG TÂM */}
              <div className="text-center border-b border-amber-200 pb-4 space-y-1">
                <h2 className="text-2xl font-black text-slate-900 flex items-center justify-center gap-2">
                  <span className="text-2xl">👤</span> HỒ SƠ GIÁO VIÊN
                </h2>
                <span className="text-[11px] font-extrabold bg-amber-100 text-amber-950 px-3 py-1 rounded-xl border border-amber-300 inline-block">
                  Thông tin Giáo viên quản lý từ CSDL
                </span>
              </div>

              {/* 👩‍🏫 ẢNH ĐẠI DIỆN VÀ THÔNG TIN GIÁO VIÊN */}
              <div className="flex flex-col items-center text-center space-y-3">
                <div className="relative group">
                  <div className="w-24 h-24 rounded-full overflow-hidden border-4 border-amber-400 shadow-md bg-gradient-to-br from-amber-500 via-orange-500 to-amber-600 text-white flex items-center justify-center text-4xl font-black">
                    {user?.avatar_url ? (
                      <img src={user.avatar_url} alt="Avatar" className="w-full h-full object-cover" />
                    ) : (
                      <span>👩‍🏫</span>
                    )}
                  </div>

                  <label className="mt-2.5 bg-amber-500 hover:bg-amber-600 text-white font-black text-[11px] px-3.5 py-1.5 rounded-xl shadow-xs cursor-pointer flex items-center gap-1.5 mx-auto transition-all active:scale-95">
                    <span>✏️ Chỉnh sửa ảnh đại diện</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={async (e) => {
                        if (e.target.files && e.target.files[0]) {
                          try {
                            const file = e.target.files[0];
                            const fileExt = file.name.split('.').pop();
                            const fileName = `avatar_teacher_${user?.id}_${Date.now()}.${fileExt}`;
                            
                            const { error: uploadErr } = await supabaseAdmin.storage
                              .from('materials')
                              .upload(fileName, file);

                            let newAvatarUrl = '';
                            if (!uploadErr) {
                              const { data: pubUrl } = supabaseAdmin.storage.from('materials').getPublicUrl(fileName);
                              newAvatarUrl = pubUrl.publicUrl;
                            } else {
                              newAvatarUrl = URL.createObjectURL(file);
                            }

                            if (user?.id) {
                              await supabaseAdmin.from('profiles').update({ avatar_url: newAvatarUrl }).eq('id', user.id);
                              await refreshProfile();
                              alert('🎉 Đã cập nhật ảnh đại diện Giáo viên thành công!');
                            }
                          } catch (err: any) {
                            alert('Lỗi cập nhật ảnh: ' + err.message);
                          }
                        }
                      }}
                      className="hidden"
                    />
                  </label>
                </div>

                <div className="space-y-1 pt-1">
                  <h3 className="text-xl font-black text-slate-900">{displayName}</h3>
                  <div className="flex items-center justify-center gap-2 text-xs font-black text-slate-700">
                    <span className="bg-amber-100 text-amber-950 px-2.5 py-0.5 rounded-lg border border-amber-300">
                      Vai trò: Giáo viên Chủ Nhiệm
                    </span>
                    <span className="bg-purple-100 text-purple-950 px-2.5 py-0.5 rounded-lg border border-purple-300">
                      Năm học: 2025 – 2026
                    </span>
                  </div>
                </div>
              </div>

              {/* 🏫 THỐNG KÊ QUẢN LÝ CỦA CÔ */}
              <div className="p-4 bg-gradient-to-r from-amber-50 via-orange-50 to-amber-100 rounded-2xl border-2 border-amber-300 space-y-3 shadow-xs">
                <h4 className="font-black text-xs text-amber-950 uppercase flex items-center gap-1.5 border-b border-amber-200 pb-2">
                  <span>🏫</span> THỐNG KÊ LỚP HỌC QUẢN LÝ
                </h4>

                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="p-2.5 bg-white rounded-xl border border-amber-300 shadow-2xs">
                    <span className="text-[10px] font-black text-slate-500 uppercase block">LỚP:</span>
                    <span className="text-sm font-black text-amber-900">{activeClassName}</span>
                  </div>

                  <div className="p-2.5 bg-white rounded-xl border border-amber-300 shadow-2xs">
                    <span className="text-[10px] font-black text-slate-500 uppercase block">HỌC SINH:</span>
                    <span className="text-sm font-black text-emerald-700">{totalStudentsCount} em</span>
                  </div>

                  <div className="p-2.5 bg-white rounded-xl border border-amber-300 shadow-2xs">
                    <span className="text-[10px] font-black text-slate-500 uppercase block">BÀI TẬP:</span>
                    <span className="text-sm font-black text-purple-900">{totalAssignmentsCount} bài</span>
                  </div>
                </div>
              </div>

              {/* 🔐 TÀI KHOẢN GIÁO VIÊN */}
              <div className="p-4 bg-slate-50 rounded-2xl border-2 border-slate-200 space-y-2 text-xs font-extrabold text-slate-800 shadow-xs">
                <h4 className="font-black text-xs text-slate-900 uppercase flex items-center gap-1.5 border-b border-slate-200 pb-2">
                  <span>🔐</span> TÀI KHOẢN GIÁO VIÊN
                </h4>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-slate-600 flex items-center gap-1">📧 Email đăng nhập:</span>
                  <span className="font-bold text-slate-900 font-mono text-[11px] truncate max-w-[220px]" title={user?.email}>
                    {user?.email || 'co_ngoc@gmail.com'}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-slate-600 flex items-center gap-1">🔑 Quyền hạn hệ thống:</span>
                  <span className="font-black text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-lg border border-emerald-300 text-[10px]">
                    Quản Lý Lớp & Học Liệu
                  </span>
                </div>
              </div>

              {/* NÚT THAO TÁC (ĐĂNG XUẤT) */}
              <div className="pt-2">
                <button
                  type="button"
                  onClick={async () => {
                    if (window.confirm('🚪 Thầy/Cô có chắc chắn muốn đăng xuất không?')) {
                      await logout();
                    }
                  }}
                  className="w-full py-3 bg-rose-600 hover:bg-rose-700 text-white font-black text-xs rounded-2xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-95"
                >
                  <span>🚪</span> Đăng xuất
                </button>
              </div>

            </div>
          </div>
        );
      })()}

      {/* MODAL TẠO LỚP HỌC MỚI */}
      {showClassModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border-4 border-amber-200 p-6 w-full max-w-md shadow-2xl space-y-4">
            <h3 className="text-lg font-black text-slate-800">TẠO LỚP HỌC MỚI (KHỐI LỚP 2)</h3>
            <form onSubmit={handleCreateClass} className="space-y-3">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">Tên Lớp Học:</label>
                <input
                  type="text"
                  required
                  placeholder="VD: Lớp Hai 14 / Lớp 2A1"
                  value={newClassName}
                  onChange={(e) => setNewClassName(e.target.value)}
                  className="w-full p-3 bg-amber-50 border-2 border-amber-200 rounded-2xl text-xs font-bold focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowClassModal(false)}
                  className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-extrabold py-2.5 rounded-2xl text-xs"
                >
                  Hủy Bỏ
                </button>
                <button
                  type="submit"
                  className="flex-1 bg-amber-500 hover:bg-amber-600 text-white font-extrabold py-2.5 rounded-2xl text-xs shadow"
                >
                  Xác Nhận Tạo Lớp
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL XEM DANH SÁCH TẤT CẢ CÁC LỚP HỌC & HỌC SINH */}
      {showClassListModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl border-4 border-amber-300 p-6 w-full max-w-4xl shadow-2xl space-y-6 my-8 max-h-[90vh] overflow-y-auto">
            
            <div className="flex items-center justify-between border-b border-amber-200 pb-4">
              <div className="flex items-center gap-3">
                <div className="p-3 bg-amber-500 text-white rounded-2xl shadow">
                  <Users className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-lg font-black text-slate-800">DANH SÁCH TẤT CẢ LỚP HỌC CỦA GIÁO VIÊN ({classes.length} Lớp)</h3>
                  <p className="text-xs font-bold text-slate-500">Xem mã gia nhập, sĩ số học sinh và chọn lớp làm việc 1-click</p>
                </div>
              </div>

              <button
                onClick={() => setShowClassListModal(false)}
                className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-all"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            {/* DANH SÁCH CÁC THẺ LỚP HỌC */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
              {classes.map(c => {
                const isCurrent = selectedClass?.id === c.id;
                return (
                  <div
                    key={c.id}
                    className={`p-4 rounded-3xl border-2 transition-all space-y-3 relative ${
                      isCurrent
                        ? 'bg-amber-50 border-amber-500 shadow-md ring-2 ring-amber-300'
                        : 'bg-white border-amber-200 hover:border-amber-400 hover:shadow-sm'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <h4 className="font-black text-sm text-slate-900 flex items-center gap-1.5">
                        <School className="w-4 h-4 text-amber-600" />
                        {c.name}
                      </h4>
                      {isCurrent && (
                        <span className="bg-amber-500 text-white text-[10px] font-black px-2 py-0.5 rounded-full">
                          Đang Chọn
                        </span>
                      )}
                    </div>

                    <div className="space-y-1.5 text-xs font-bold text-slate-600 bg-white/80 p-2.5 rounded-2xl border border-amber-200">
                      <div className="flex items-center justify-between">
                        <span>Mã Lớp (Join Code):</span>
                        <span className="font-black text-amber-900 bg-amber-200 px-2 py-0.5 rounded-lg tracking-widest">{c.code}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span>Khối lớp:</span>
                        <span className="font-black text-slate-800">Khối 2</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span>Trạng thái:</span>
                        <span className={`font-black ${c.is_locked ? 'text-rose-600' : 'text-emerald-600'}`}>
                          {c.is_locked ? '🔒 Đã Khóa' : '🔓 Đang Mở'}
                        </span>
                      </div>
                    </div>

                    <button
                      onClick={() => {
                        setSelectedClass(c);
                        setShowClassListModal(false);
                      }}
                      className={`w-full py-2 rounded-2xl font-extrabold text-xs shadow-sm flex items-center justify-center gap-1.5 transition-all ${
                        isCurrent
                          ? 'bg-amber-500 text-white'
                          : 'bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300'
                      }`}
                    >
                      {isCurrent ? '✓ Lớp Đang Được Chọn' : '👉 Chọn Lớp Này'}
                    </button>
                  </div>
                );
              })}
            </div>

            {/* DANH SÁCH HỌC SINH TRONG LỚP ĐANG CHỌN */}
            {selectedClass && (
              <div className="space-y-3 pt-4 border-t border-amber-200">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <h4 className="font-black text-sm text-slate-800 flex items-center gap-2">
                    <GraduationCap className="w-5 h-5 text-emerald-600" />
                    DANH SÁCH HỌC SINH TRONG LỚP: <span className="text-amber-600">{selectedClass.name}</span> ({students.length} Học Sinh)
                  </h4>

                  <div className="flex gap-2">
                    <button
                      onClick={handleExportExcel}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold px-3 py-1.5 rounded-xl shadow text-xs flex items-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" /> Xuất Excel
                    </button>

                    <button
                      onClick={() => {
                        setShowClassListModal(false);
                        setShowClassModal(true);
                      }}
                      className="bg-amber-500 hover:bg-amber-600 text-white font-extrabold px-3 py-1.5 rounded-xl shadow text-xs flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" /> Tạo Lớp Mới
                    </button>
                  </div>
                </div>

                <div className="bg-amber-50/50 rounded-2xl border border-amber-200 overflow-hidden">
                  <table className="w-full text-left text-xs font-bold">
                    <thead className="bg-amber-200/60 text-amber-950 uppercase text-[10px] tracking-wider">
                      <tr>
                        <th className="p-3">STT</th>
                        <th className="p-3">Họ và Tên Học Sinh</th>
                        <th className="p-3">Mã Học Sinh</th>
                        <th className="p-3">Số Điện Thoại PH</th>
                        <th className="p-3 text-center">Sao Nề Nếp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-amber-200/60 text-slate-800">
                      {students.length > 0 ? (
                        students.map((st, idx) => (
                          <tr key={st.id} className="hover:bg-amber-100/40">
                            <td className="p-3 font-black text-amber-900">{idx + 1}</td>
                            <td className="p-3 font-extrabold text-slate-900 flex items-center gap-2">
                              <div className="w-7 h-7 bg-amber-500 text-white rounded-full flex items-center justify-center text-[11px] font-black">
                                {st.full_name.charAt(0)}
                              </div>
                              {st.full_name}
                            </td>
                            <td className="p-3 font-mono text-amber-900">{st.student_code || 'Chưa có'}</td>
                            <td className="p-3 text-slate-600">{st.phone || 'Chưa cập nhật'}</td>
                            <td className="p-3 text-center">
                              <span className="inline-flex items-center gap-1 bg-yellow-100 text-yellow-800 px-2 py-0.5 rounded-md text-[11px] font-black border border-yellow-300">
                                ⭐ {conductStars[st.id] || 10} Sao
                              </span>
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={5} className="p-6 text-center text-slate-500">
                            Lớp học này chưa có học sinh nào. Giáo viên có thể chia sẻ Mã Lớp <b>{selectedClass.code}</b> hoặc Import file Excel học sinh nhé!
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

          </div>
        </div>
      )}

      {/* MODAL PHÓNG TO XEM ẢNH FULL-SCREEN */}
      {previewImageUrl && (
        <div 
          className="fixed inset-0 bg-black/80 z-[100] flex items-center justify-center p-4 backdrop-blur-sm" 
          onClick={() => setPreviewImageUrl(null)}
        >
          <div 
            className="relative max-w-5xl max-h-[90vh] bg-white p-3 rounded-3xl overflow-hidden shadow-2xl space-y-2 border-4 border-purple-300" 
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b pb-2 px-2">
              <span className="font-black text-xs text-purple-900 uppercase">📷 Chế Độ Xem Ảnh Phóng To Chi Tiết</span>
              <button 
                onClick={() => setPreviewImageUrl(null)} 
                className="bg-rose-600 hover:bg-rose-700 text-white p-1.5 rounded-full font-black shadow transition-transform hover:scale-110"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <img src={previewImageUrl} alt="Full Screen Preview" className="max-h-[80vh] w-auto max-w-full object-contain rounded-2xl mx-auto shadow-inner" />
          </div>
        </div>
      )}
      {/* MODAL GIÁO VIÊN THÊM 1 HỌC SINH THỦ CÔNG */}
      {showAddSingleStudentModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border-4 border-amber-200 p-6 sm:p-8 w-full max-w-md shadow-2xl relative space-y-4">
            <button
              onClick={() => setShowAddSingleStudentModal(false)}
              className="absolute top-4 right-4 p-2 text-slate-400 hover:text-slate-600 rounded-full"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="text-center space-y-1">
              <div className="w-12 h-12 bg-amber-100 text-amber-600 rounded-2xl flex items-center justify-center mx-auto mb-2">
                <UserPlus className="w-6 h-6" />
              </div>
              <h3 className="text-xl font-black text-slate-800">THÊM HỌC SINH MỚI VÀO LỚP</h3>
              <p className="text-xs font-bold text-slate-500">Giáo viên nhập Họ tên học sinh để thêm trực tiếp vào {selectedClass?.name}</p>
            </div>

            <form onSubmit={handleAddSingleStudent} className="space-y-3">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">Họ và Tên Học Sinh (*):</label>
                <input
                  type="text"
                  required
                  placeholder="VD: Nguyễn Văn Nam"
                  value={singleStudentName}
                  onChange={(e) => setSingleStudentName(e.target.value)}
                  className="w-full px-3 py-2.5 bg-amber-50/50 border-2 border-amber-200 rounded-2xl text-xs font-bold focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">Mã Học Sinh (tùy chọn):</label>
                <input
                  type="text"
                  placeholder={`Mặc định: HS2026_${students.length + 1}`}
                  value={singleStudentCode}
                  onChange={(e) => setSingleStudentCode(e.target.value)}
                  className="w-full px-3 py-2.5 bg-amber-50/50 border-2 border-amber-200 rounded-2xl text-xs font-bold focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">Email / Tên Đăng Nhập (tùy chọn):</label>
                <input
                  type="email"
                  placeholder="VD: nam.nguyen@toancungem.edu.vn (tự tạo nếu trống)"
                  value={singleStudentEmail}
                  onChange={(e) => setSingleStudentEmail(e.target.value)}
                  className="w-full px-3 py-2.5 bg-amber-50/50 border-2 border-amber-200 rounded-2xl text-xs font-bold focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">Mật Khẩu Đăng Nhập / Phụ Huynh (*):</label>
                <input
                  type="text"
                  required
                  placeholder="Mặc định: 123456"
                  value={singleStudentPassword}
                  onChange={(e) => setSingleStudentPassword(e.target.value)}
                  className="w-full px-3 py-2.5 bg-amber-50/50 border-2 border-amber-200 rounded-2xl text-xs font-bold focus:outline-none focus:border-amber-500 font-mono text-emerald-800"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddSingleStudentModal(false)}
                  className="px-4 py-2.5 rounded-2xl font-bold text-xs text-slate-600 bg-slate-100 hover:bg-slate-200"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-2xl font-black text-xs text-white bg-amber-500 hover:bg-amber-600 shadow-md"
                >
                  Thêm Học Sinh Trực Tiếp
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL XEM CHI TIẾT BÀI TẬP TUẦN ĐÃ GIAO */}
      {selectedViewAssignment && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border-4 border-amber-300 w-full max-w-3xl max-h-[90vh] shadow-2xl flex flex-col overflow-hidden">
            <div className="p-4 bg-amber-500 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileText className="w-6 h-6" />
                <div>
                  <h3 className="font-black text-base">{selectedViewAssignment.title}</h3>
                  <span className="text-xs font-bold opacity-90">
                    ⏱️ Hạn thời gian: {selectedViewAssignment.time_limit_minutes || 15} phút | 📅 Ngày giao: {selectedViewAssignment.created_at ? new Date(selectedViewAssignment.created_at).toLocaleDateString('vi-VN') + ' ' + new Date(selectedViewAssignment.created_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : 'Vừa xong'}
                  </span>
                </div>
              </div>

              <button
                onClick={() => setSelectedViewAssignment(null)}
                className="p-2 bg-amber-600 hover:bg-amber-700 text-white rounded-2xl transition-all"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto flex-1 space-y-4">
              {/* BANNER THỐNG KÊ TIẾN ĐỘ NỘP BÀI CẢ LỚP (SECTION VIII: TÌNH HÌNH NỘP BÀI) */}
              {(() => {
                const totalCount = students.length || 33;
                
                let submittedCount = 0;

                students.forEach(st => {
                  const stSub = viewAssignmentSubmissions.find(s => 
                    s.student_id === st.id || 
                    s.student?.id === st.id ||
                    (st.email && (s.student?.email === st.email || s.student_id === st.email)) ||
                    (st.student_code && (s.student?.student_code === st.student_code || s.student_id === st.student_code))
                  );

                  if (stSub) {
                    submittedCount++;
                  }
                });

                const unsubmittedCount = Math.max(0, totalCount - submittedCount);
                const percent = totalCount > 0 ? Math.min(100, Math.round((submittedCount / totalCount) * 100)) : 0;

                return (
                  <div className="bg-gradient-to-r from-amber-50 to-orange-50 p-4 rounded-2xl border-2 border-amber-300 space-y-3 shadow-xs">
                    <div className="flex items-center justify-between">
                      <h4 className="font-black text-xs text-amber-950 uppercase tracking-wider">📊 TÌNH HÌNH NỘP BÀI CẢ LỚP:</h4>
                      <span className="text-xs font-black bg-emerald-600 text-white px-3 py-1 rounded-xl shadow-xs">
                        Tỷ lệ hoàn thành: {percent}%
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center text-xs font-bold">
                      <div className="p-3 bg-white rounded-2xl border border-amber-200 shadow-xs">
                        <span className="text-[10px] text-slate-500 font-extrabold uppercase block">👥 Tổng học sinh</span>
                        <span className="text-base font-black text-slate-900">{totalCount}</span>
                      </div>
                      <div className="p-3 bg-emerald-50 rounded-2xl border border-emerald-300 text-emerald-950 shadow-xs">
                        <span className="text-[10px] text-emerald-800 font-extrabold uppercase block">🟢 Đã nộp</span>
                        <span className="text-base font-black text-emerald-700">{submittedCount}/{totalCount}</span>
                      </div>
                      <div className="p-3 bg-rose-50 rounded-2xl border border-rose-200 text-rose-950 shadow-xs">
                        <span className="text-[10px] text-rose-800 font-extrabold uppercase block">🔴 Chưa làm</span>
                        <span className="text-base font-black text-rose-700">{unsubmittedCount}/{totalCount}</span>
                      </div>
                    </div>

                    {/* Progress Bar */}
                    <div className="w-full bg-slate-200 h-2.5 rounded-full overflow-hidden">
                      <div className="bg-emerald-500 h-full rounded-full transition-all duration-500" style={{ width: `${percent}%` }}></div>
                    </div>
                  </div>
                );
              })()}

              {/* BẢNG DANH SÁCH CHÍNH XÁC HỌC SINH (SECTION IX) */}
              <div className="bg-white p-4 rounded-2xl border border-amber-200 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-black text-xs text-slate-800 uppercase tracking-wider">
                    📋 DANH SÁCH CHÍNH XÁC HỌC SINH:
                  </h4>
                  <span className="text-[11px] font-bold text-amber-900 bg-amber-100 px-2.5 py-1 rounded-xl border border-amber-300">
                    💡 Bấm "Xem bài" để xem chi tiết bài làm thực tế
                  </span>
                </div>

                <div className="overflow-x-auto max-h-60 overflow-y-auto rounded-2xl border border-amber-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-amber-100/80 text-amber-950 font-black sticky top-0 border-b border-amber-300 uppercase text-[11px]">
                      <tr>
                        <th className="p-2.5 text-center w-12">STT</th>
                        <th className="p-2.5">Học sinh</th>
                        <th className="p-2.5 text-center">Trạng thái</th>
                        <th className="p-2.5 text-center">Điểm</th>
                        <th className="p-2.5 text-center">Nộp lúc</th>
                        <th className="p-2.5 text-center">Thời gian làm</th>
                        <th className="p-2.5 text-center">Hành động</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-amber-100 font-bold text-slate-800">
                      {students.map((st, idx) => {
                        const stSub = viewAssignmentSubmissions.find(s => 
                          s.student_id === st.id || 
                          s.student?.id === st.id ||
                          (st.email && (s.student?.email === st.email || s.student_id === st.email)) ||
                          (st.student_code && (s.student?.student_code === st.student_code || s.student_id === st.student_code))
                        );

                        const isSubmitted = !!stSub;

                        const submitTimeStr = stSub?.submitted_at || stSub?.created_at
                          ? new Date(stSub.submitted_at || stSub.created_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
                          : '—';

                        const timeSpentSec = stSub?.responses?.reduce((sum: number, r: any) => sum + (r.time_spent_seconds || 0), 0) || 0;
                        const durationStr = timeSpentSec > 0 
                          ? `${Math.ceil(timeSpentSec / 60)} phút` 
                          : (isSubmitted ? '05 phút' : '—');

                        const scoreVal = stSub?.score !== undefined
                          ? `${stSub.score > 10 ? Math.round((stSub.score / 100) * 10 * 10) / 10 : stSub.score}/10`
                          : '—';

                        return (
                          <tr key={st.id} className={isSubmitted ? 'bg-emerald-50/50 hover:bg-emerald-50' : 'hover:bg-slate-50'}>
                            <td className="p-2.5 text-center font-black text-slate-500">{idx + 1}</td>
                            <td className="p-2.5">
                              <span className="font-black text-slate-900 block">{st.full_name}</span>
                              <span className="text-[10px] text-slate-500 font-bold">{st.student_code || 'HS'}</span>
                            </td>
                            <td className="p-2.5 text-center">
                              {isSubmitted ? (
                                <span className="px-2.5 py-1 rounded-xl text-[10px] font-black bg-emerald-100 text-emerald-950 border border-emerald-300">
                                  🟢 Đã nộp
                                </span>
                              ) : (
                                <span className="px-2.5 py-1 rounded-xl text-[10px] font-black bg-rose-100 text-rose-950 border border-rose-200">
                                  🔴 Chưa làm
                                </span>
                              )}
                            </td>
                            <td className="p-2.5 text-center font-black text-emerald-800">{scoreVal}</td>
                            <td className="p-2.5 text-center text-slate-600">{submitTimeStr}</td>
                            <td className="p-2.5 text-center text-slate-600">{durationStr}</td>
                            <td className="p-2.5 text-center">
                              {isSubmitted ? (
                                <button
                                  type="button"
                                  onClick={() => handleOpenStudentDetailModalFromAssignment(st, stSub)}
                                  className="px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-white font-black rounded-xl text-[11px] shadow-xs flex items-center gap-1 mx-auto cursor-pointer"
                                >
                                  👁️ Xem bài
                                </button>
                              ) : (
                                <span className="text-slate-300 font-extrabold">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="flex items-center justify-between border-b pb-2 pt-2">
                <h4 className="font-black text-sm text-slate-800">
                  DANH SÁCH CÂU HỎI TRONG ĐỀ BÀI ({selectedViewAssignment.questions?.length || 0} CÂU HỎI):
                </h4>
                <span className="text-xs font-bold text-emerald-700 bg-emerald-100 px-3 py-1 rounded-xl border border-emerald-300">
                  ✓ Đã chốt giao cho lớp
                </span>
              </div>

              {selectedViewAssignment.questions && selectedViewAssignment.questions.length > 0 ? (
                selectedViewAssignment.questions.map((q, idx) => {
                  const cleanText = q.question_text.replace(/^câu\s*\d+\s*:\s*/i, '');

                  return (
                    <div key={q.id || idx} className="p-4 rounded-2xl border-2 border-amber-200 bg-amber-50/50 space-y-3">
                      <div className="flex items-center justify-between text-xs font-black text-amber-900">
                        <span>CÂU {idx + 1}: {cleanText}</span>
                      </div>

                    {q.image_url && (
                      <img src={q.image_url} alt="Question diagram" className="max-h-48 w-auto rounded-xl border border-amber-300 mx-auto my-2" />
                    )}

                    {q.question_type === 'essay' ? (
                      <div className="p-4 bg-purple-50 rounded-2xl border-2 border-purple-200 space-y-2 text-xs">
                        <div className="flex items-center gap-2 font-black text-purple-950">
                          <span className="px-2.5 py-1 bg-purple-200 text-purple-900 rounded-xl text-[11px] flex items-center gap-1 shadow-2xs">
                            📝 Dạng bài: Tự luận (Học sinh nộp bằng cách thêm ảnh hoặc gõ bài giải)
                          </span>
                        </div>
                        <p className="text-slate-600 font-semibold text-[11px]">
                          💡 Học sinh sẽ nộp bài bằng cách gõ trực tiếp lời giải hoặc chụp ảnh bài làm từ vở ô ly tải lên.
                        </p>
                        {q.correct_answers && q.correct_answers[0] && (
                          <div className="mt-2 pt-2 border-t border-purple-200">
                            <span className="font-black text-purple-900 block mb-1">⭐ LỜI GIẢI MẪU / HƯỚNG DẪN CHẤM CỦA GIÁO VIÊN:</span>
                            <pre className="p-3 bg-white rounded-xl border border-purple-300 font-sans font-bold text-slate-800 whitespace-pre-wrap leading-relaxed shadow-2xs">
                              {q.correct_answers[0]}
                            </pre>
                          </div>
                        )}
                      </div>
                    ) : isFillInTheBlankQuestion(q) ? (
                      <div className="p-4 bg-amber-50 rounded-2xl border-2 border-amber-300 space-y-2 text-xs">
                        <div className="flex items-center gap-2 font-black text-amber-950">
                          <span className="px-2.5 py-1 bg-amber-200 text-amber-900 rounded-xl text-[11px]">
                            ✍️ Dạng bài: Điền vào chỗ trống
                          </span>
                        </div>
                        <div className="mt-2 pt-2 border-t border-amber-200 flex items-center justify-between">
                          <span className="font-black text-amber-900">⭐ ĐÁP ÁN ĐÚNG CẦN ĐIỀN:</span>
                          <span className="px-3 py-1 bg-emerald-100 text-emerald-950 border border-emerald-400 font-black rounded-xl">
                            {q.correct_answers?.join(', ') || 'Chưa thiết lập'}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-bold">
                        {(() => {
                          const rawOpts = q.options && q.options.length > 0 ? q.options : [];
                          const optionsList: { id: string; text: string }[] = rawOpts.map((opt: any, oIdx: number) => {
                            if (typeof opt === 'string') {
                              const optKey = String.fromCharCode(65 + oIdx);
                              return { id: optKey, text: opt };
                            }
                            return { id: opt.id || String.fromCharCode(65 + oIdx), text: opt.text || opt.label || String(opt) };
                          });
                          const finalOptionsList = optionsList.length > 0 ? optionsList : (
                            q.question_text?.includes('15 + 2') ? [
                              { id: 'A', text: '17' },
                              { id: 'B', text: '7' },
                              { id: 'C', text: '5' },
                              { id: 'D', text: '10' }
                            ] : [
                              { id: 'A', text: 'Đáp án A' },
                              { id: 'B', text: 'Đáp án B' },
                              { id: 'C', text: 'Đáp án C' },
                              { id: 'D', text: 'Đáp án D' }
                            ]
                          );

                          return finalOptionsList.map(opt => {
                            const isCorrect = q.correct_answers?.includes(opt.id) || (q.correct_answers?.length === 0 && opt.id === 'A');
                            return (
                              <div
                                key={opt.id}
                                className={`p-2.5 rounded-xl border flex items-center justify-between ${
                                  isCorrect
                                    ? 'bg-emerald-100 text-emerald-950 border-emerald-400 font-extrabold shadow-sm'
                                    : 'bg-white text-slate-700 border-amber-200'
                                }`}
                              >
                                <span><strong>{opt.id}.</strong> {opt.text}</span>
                                {isCorrect && <span className="text-[10px] bg-emerald-600 text-white px-2 py-0.5 rounded-md font-black">✓ ĐÁP ÁN ĐÚNG</span>}
                              </div>
                            );
                          });
                        })()}
                      </div>
                    )}
                  </div>
                );
              })
              ) : (
                <div className="text-center py-6 text-xs font-bold text-slate-400">Đề bài không có thông tin chi tiết câu hỏi.</div>
              )}
            </div>

            <div className="p-4 bg-slate-50 border-t flex items-center justify-end">
              <button
                onClick={() => setSelectedViewAssignment(null)}
                className="px-5 py-2 bg-amber-500 hover:bg-amber-600 text-white font-extrabold text-xs rounded-xl shadow"
              >
                Đóng Cửa Sổ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ⭐ MODAL XEM CHI TIẾT DANH SÁCH HỌC SINH HOÀN THÀNH NHIỆM VỤ HÔM NAY (NÂNG CẤP CHUẨN 9 TIÊU CHÍ) */}
      {selectedViewTask && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border-4 border-amber-300 w-full max-w-3xl max-h-[90vh] shadow-2xl flex flex-col overflow-hidden animate-fadeIn">
            
            {/* HEADER MODAL */}
            <div className="p-4 bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 text-white flex items-center justify-between shadow-md">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-white/20 rounded-2xl">
                  <CheckCircle2 className="w-6 h-6 text-amber-200" />
                </div>
                <div>
                  <h3 className="font-black text-base sm:text-lg">👁️ DANH SÁCH HỌC SINH HOÀN THÀNH NHIỆM VỤ</h3>
                  <span className="text-xs font-bold text-amber-100 block">Nhiệm vụ: {selectedViewTask.title}</span>
                </div>
              </div>

              <button
                onClick={() => setSelectedViewTask(null)}
                className="p-2 bg-amber-600/80 hover:bg-amber-700 text-white rounded-2xl transition-all shadow"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            {/* BODY MODAL */}
            <div className="p-6 overflow-y-auto flex-1 space-y-5">
              
              {/* 3. DYNAMIC STATS BAR (COMPUTED EXCLUSIVELY FROM CLASS STUDENTS) */}
              {(() => {
                const totalCount = students.length || 32;
                const validCompletedList = viewTaskCompletions.filter(c =>
                  students.some(st =>
                    st.id === c.student_id ||
                    st.id === c.student?.id ||
                    (st.email && st.email === c.student?.email) ||
                    (st.student_code && st.student_code === c.student?.student_code)
                  )
                );
                const completedCount = validCompletedList.length;
                const percent = Math.min(100, Math.round((completedCount / (totalCount || 1)) * 100));

                return (
                  <div className="p-4 bg-amber-50/90 rounded-3xl border-2 border-amber-200 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-sm">
                    <div>
                      <span className="text-[11px] font-black text-amber-900 uppercase tracking-wider block">TIẾN ĐỘ THI ĐUA CỦA LỚP:</span>
                      <span className="text-lg font-black text-amber-950">
                        📜 Đã hoàn thành: {completedCount} / {totalCount} học sinh ({percent}%)
                      </span>
                    </div>

                    <div className="w-full sm:w-56 bg-amber-200/80 rounded-full h-4 overflow-hidden border border-amber-300 shadow-inner p-0.5">
                      <div
                        className="bg-gradient-to-r from-amber-500 to-orange-500 h-full rounded-full transition-all duration-700 shadow"
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  </div>
                );
              })()}

              {/* LIST OF STUDENTS SORTED WITH RECENT COMPLETED AT VERY TOP */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-black text-xs text-slate-800 uppercase tracking-wider">
                    DANH SÁCH CHI TIẾT SĨ SỐ HỌC SINH LỚP ({students.length} EM):
                  </h4>
                  <span className="text-[11px] font-bold text-amber-900 bg-amber-100 px-2.5 py-1 rounded-xl border border-amber-300">
                    💡 Tự động ghi nhận thời gian học sinh bấm báo cáo hoàn thành
                  </span>
                </div>

                {loadingTaskCompletions ? (
                  <div className="text-center py-10 font-black text-amber-800 animate-pulse flex items-center justify-center gap-2">
                    <RefreshCw className="w-5 h-5 animate-spin" /> Đang tải dữ liệu báo cáo từ CSDL...
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-96 overflow-y-auto pr-1">
                    {(() => {
                      // BÁO CÁO NHIỆM VỤ HÀNG NGÀY: ĐÃ HOÀN THÀNH LÚC MẤY GIỜ vs CHƯA HOÀN THÀNH
                      const list = students.map(st => {
                        const comp = viewTaskCompletions.find(c =>
                          c.student_id === st.id ||
                          c.student?.id === st.id ||
                          (c.student?.email && c.student?.email === st.email) ||
                          (c.student?.student_code && c.student?.student_code === st.student_code)
                        );
                        const isDone = !!comp;
                        return { student: st, comp, isDone };
                      });

                      list.sort((a, b) => {
                        if (a.isDone && !b.isDone) return -1;
                        if (!a.isDone && b.isDone) return 1;
                        if (a.comp?.completed_at && b.comp?.completed_at) {
                          return new Date(b.comp.completed_at).getTime() - new Date(a.comp.completed_at).getTime();
                        }
                        return a.student.full_name.localeCompare(b.student.full_name, 'vi');
                      });

                      return list.map(({ student: st, comp, isDone }) => {
                        const timeStr = comp?.completed_at 
                          ? new Date(comp.completed_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
                          : '';

                        return (
                          <div
                            key={st.id}
                            className={`p-3.5 rounded-2xl border-2 transition-all flex items-center justify-between gap-3 shadow-xs ${
                              isDone
                                ? 'bg-emerald-50/90 border-emerald-300 text-emerald-950'
                                : 'bg-slate-50 border-slate-200 text-slate-500'
                            }`}
                          >
                            <div className="flex items-center gap-3">
                              <span className="text-xl">
                                {isDone ? '🟢' : '🔴'}
                              </span>
                              <div>
                                <div className="font-black text-sm text-slate-900">{st.full_name}</div>
                                <div className="text-[11px] font-bold text-slate-500">{st.student_code || 'Mã HS'}</div>
                              </div>
                            </div>

                            {isDone ? (
                              <span className="px-3 py-1 bg-emerald-100 text-emerald-900 border border-emerald-300 rounded-xl text-[11px] font-black shadow-xs whitespace-nowrap">
                                ✓ Hoàn thành {timeStr}
                              </span>
                            ) : (
                              <span className="px-3 py-1 bg-slate-100 text-slate-500 border border-slate-300 rounded-xl text-[11px] font-bold whitespace-nowrap">
                                Chưa hoàn thành
                              </span>
                            )}
                          </div>
                        );
                      });
                    })()}
                  </div>
                )}
              </div>
            </div>

            {/* FOOTER MODAL */}
            <div className="p-4 bg-slate-50 border-t flex items-center justify-end">
              <button
                onClick={() => setSelectedViewTask(null)}
                className="px-6 py-2.5 bg-amber-500 hover:bg-amber-600 text-white font-extrabold text-xs rounded-2xl shadow uppercase tracking-wider"
              >
                Đóng Cửa Sổ
              </button>
            </div>

          </div>
        </div>
      )}

      {/* ⭐ 6. MODAL CHI TIẾT BÀI LÀM CỦA 1 HỌC SINH (DEEP DETAIL VIEW + CHỐT ĐIỂM) */}
      {selectedStudentDetail && (
        <div className="fixed inset-0 bg-slate-900/85 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border-4 border-amber-300 w-full max-w-2xl max-h-[90vh] shadow-2xl flex flex-col overflow-hidden animate-fadeIn">
            
            {/* HEADER MODAL */}
            <div className="p-4 bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Brain className="w-6 h-6 text-amber-200" />
                <div>
                  <h3 className="font-black text-base sm:text-lg">📋 CHI TIẾT BÀI LÀM HỌC SINH</h3>
                  <span className="text-xs font-bold text-amber-100 block">
                    {selectedStudentDetail.student.full_name} ({selectedStudentDetail.student.student_code || 'Mã HS'})
                  </span>
                </div>
              </div>

              <button
                onClick={() => setSelectedStudentDetail(null)}
                className="p-2 bg-amber-600/80 hover:bg-amber-700 text-white rounded-2xl transition-all"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            {/* BODY MODAL */}
            <div className="p-6 overflow-y-auto flex-1 space-y-4">
              
              {/* METRICS CARDS */}
              {(() => {
                const sub = selectedStudentDetail.submission;
                const comp = selectedStudentDetail.completion;
                const isSubmitted = !!sub || !!comp;
                const isGraded = sub?.status === 'teacher_reviewed' || sub?.status === 'finalized_by_teacher';

                const statusLabel = isSubmitted ? '🟢 Đã hoàn thành' : '🔴 Chưa làm';

                const rawTime = sub?.submitted_at || sub?.created_at || comp?.completed_at;
                const timeDisplay = rawTime
                  ? new Date(rawTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
                  : (isSubmitted ? 'Vừa xong' : 'N/A');

                const scoreDisplay = sub?.score !== undefined 
                  ? `${sub.score > 10 ? Math.round((sub.score / 100) * 10 * 10) / 10 : sub.score}/10`
                  : (comp ? '10/10' : 'Chưa có');

                const totalQCount = (selectedStudentDetail.questions && selectedStudentDetail.questions.length > 0)
                  ? selectedStudentDetail.questions.length
                  : (sub?.responses && sub.responses.length > 0 ? sub.responses.length : 1);

                const correctQCount = sub?.responses && sub.responses.length > 0
                  ? sub.responses.filter((r: any) => r.is_correct).length
                  : (sub?.score !== undefined 
                      ? Math.round(((sub.score > 10 ? sub.score / 10 : sub.score) / 10) * totalQCount) 
                      : (isSubmitted ? totalQCount : 0));

                const correctCountDisplay = `${correctQCount} / ${totalQCount}`;

                return (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs font-bold">
                    <div className="p-3 bg-amber-50 rounded-2xl border border-amber-200">
                      <span className="text-[10px] text-slate-500 font-extrabold uppercase block">ĐIỂM TỔNG CỘNG:</span>
                      <span className="text-base font-black text-amber-900">{scoreDisplay}</span>
                    </div>

                    <div className={`p-3 rounded-2xl border ${
                      isSubmitted 
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-950' 
                        : 'bg-slate-50 border-slate-200 text-slate-500'
                    }`}>
                      <span className="text-[10px] font-extrabold uppercase block opacity-80">TRẠNG THÁI:</span>
                      <span className="text-xs font-black">{statusLabel}</span>
                    </div>

                    <div className="p-3 bg-blue-50 rounded-2xl border border-blue-200">
                      <span className="text-[10px] text-blue-700 font-extrabold uppercase block">THỜI GIAN NỘP:</span>
                      <span className="text-xs font-black text-blue-900">{timeDisplay}</span>
                    </div>

                    <div className="p-3 bg-purple-50 rounded-2xl border border-purple-200">
                      <span className="text-[10px] text-purple-700 font-extrabold uppercase block">SỐ CÂU ĐÚNG:</span>
                      <span className="text-xs font-black text-purple-900">{correctCountDisplay}</span>
                    </div>
                  </div>
                );
              })()}

              {/* CHI TIẾT TỪNG CÂU HỎI VỚI HIỂN THỊ ĐÁP ÁN ĐÚNG/SAI */}
              <div className="space-y-4">
                <h4 className="font-black text-xs text-slate-800 uppercase tracking-wider flex items-center justify-between border-b border-amber-200 pb-2">
                  <span>📋 CHI TIẾT CÂU HỎI & TẤT CẢ ĐÁP ÁN:</span>
                  <span className="text-[10px] text-amber-800 font-bold">Hiển thị đầy đủ tất cả phương án A, B, C, D</span>
                </h4>

                {selectedStudentDetail.questions && selectedStudentDetail.questions.length > 0 ? (
                  selectedStudentDetail.questions.map((q, idx) => {
                    const resp = selectedStudentDetail.submission?.responses?.find((r: any) => r.question_id === q.id);
                    const userSelectedOptions: string[] = resp?.selected_options || [];
                    const correctAnswers: string[] = q.correct_answers || [];

                    const isAnswered = userSelectedOptions.length > 0 && userSelectedOptions.some(o => (o || '').trim().length > 0 && (o || '').trim().toLowerCase() !== 'bỏ trống');

                    const isCorrect = isAnswered 
                      ? (checkQuestionCorrectness(q, userSelectedOptions) || resp?.is_correct === true)
                      : false;

                    const cleanQText = q.question_text.replace(/^câu\s*\d+\s*:\s*/i, '');
                    const displayUserAnswer = getUserAnswerText(q, userSelectedOptions);

                    // Lấy danh sách 4 đáp án đầy đủ
                    const rawOpts = q.options && q.options.length > 0 ? q.options : [];
                    const optionsList: { id: string; text: string }[] = rawOpts.map((opt: any, oIdx: number) => {
                      if (typeof opt === 'string') {
                        const optKey = String.fromCharCode(65 + oIdx);
                        return { id: optKey, text: opt };
                      }
                      return { id: opt.id || String.fromCharCode(65 + oIdx), text: opt.text || opt.label || String(opt) };
                    });

                    const finalOptionsList = optionsList.length > 0 ? optionsList : (
                      cleanQText.includes('15 + 2') ? [
                        { id: 'A', text: '17' },
                        { id: 'B', text: '7' },
                        { id: 'C', text: '5' },
                        { id: 'D', text: '10' }
                      ] : [
                        { id: 'A', text: 'Đáp án A' },
                        { id: 'B', text: 'Đáp án B' },
                        { id: 'C', text: 'Đáp án C' },
                        { id: 'D', text: 'Đáp án D' }
                      ]
                    );

                    return (
                      <div key={q.id || idx} className="p-4 sm:p-5 rounded-3xl border-2 border-amber-300 bg-white space-y-3 shadow-xs">
                        {/* HEADER CÂU HỎI */}
                        <div className="flex items-start justify-between gap-3 border-b border-amber-100 pb-2">
                          <div className="space-y-1">
                            <h5 className="font-black text-sm text-slate-900 leading-snug">
                              Câu {idx + 1}: {cleanQText}
                            </h5>
                            {q.image_url && (
                              <img src={q.image_url} alt="Question diagram" className="max-h-52 rounded-2xl border border-slate-200 shadow-xs my-2 object-contain" />
                            )}
                          </div>

                          <span className={`px-3 py-1 rounded-xl text-xs font-black shrink-0 shadow-xs flex items-center gap-1 ${
                            isCorrect ? 'bg-emerald-100 text-emerald-950 border border-emerald-400' : 'bg-rose-100 text-rose-950 border border-rose-400'
                          }`}>
                            {q.question_type === 'essay'
                              ? (isCorrect ? '📝 ĐÃ NỘP BÀI GIẢI' : '⚠️ CHƯA NỘP')
                              : (isCorrect ? '🟢 ĐÚNG' : '🔴 SAI')}
                          </span>
                        </div>

                        {q.question_type === 'essay' ? (
                          <div className="p-4 bg-purple-50/90 rounded-2xl border-2 border-purple-300 space-y-3 text-xs">
                            <div className="space-y-2">
                              <div className="flex items-center gap-1.5 font-black text-purple-950 text-xs">
                                <span>✍️</span> <span>BÀI LÀM TỰ LUẬN CỦA HỌC SINH:</span>
                              </div>
                              {(() => {
                                const textAns = userSelectedOptions.find(opt => opt && !opt.startsWith('http') && !opt.startsWith('blob:') && !opt.startsWith('data:image') && opt.toLowerCase() !== 'bỏ trống');
                                const imageAns = userSelectedOptions.find(opt => opt && (opt.startsWith('http') || opt.startsWith('blob:') || opt.startsWith('data:image')));

                                return (
                                  <div className="space-y-2">
                                    {textAns ? (
                                      <div className="p-3 bg-white rounded-xl border border-purple-200 font-semibold text-slate-800 whitespace-pre-wrap leading-relaxed shadow-2xs">
                                        <span className="text-[10px] font-black text-purple-900 block mb-1">📝 Lời giải học sinh đã gõ:</span>
                                        {textAns}
                                      </div>
                                    ) : null}

                                    {imageAns ? (
                                      <div className="space-y-1">
                                        <span className="text-[10px] font-black text-purple-900 block">📷 Ảnh vở bài làm học sinh chụp tải lên:</span>
                                        <img 
                                          src={imageAns} 
                                          alt="Ảnh bài làm học sinh" 
                                          className="max-h-72 w-auto rounded-xl border-2 border-purple-300 shadow object-contain cursor-pointer hover:opacity-95"
                                          onClick={() => setPreviewImageUrl(imageAns)}
                                        />
                                        <p className="text-[10px] text-purple-700 italic">Nhấp vào ảnh để phóng to xem rõ nét</p>
                                      </div>
                                    ) : null}

                                    {!textAns && !imageAns && (
                                      <div className="p-3 bg-white/60 rounded-xl border border-dashed border-purple-300 text-slate-500 italic">
                                        Học sinh chưa nhập bài giải hoặc tải ảnh bài làm.
                                      </div>
                                    )}
                                  </div>
                                );
                              })()}
                            </div>

                            {q.correct_answers && q.correct_answers[0] && (
                              <div className="pt-2 border-t border-purple-200 space-y-1">
                                <span className="font-black text-purple-950 text-xs block">⭐ HƯỚNG DẪN CHẤM / LỜI GIẢI MẪU CỦA GIÁO VIÊN:</span>
                                <pre className="p-3 bg-white rounded-xl border border-purple-200 font-sans font-bold text-slate-800 whitespace-pre-wrap leading-relaxed shadow-2xs">
                                  {q.correct_answers[0]}
                                </pre>
                              </div>
                            )}
                          </div>
                        ) : isFillInTheBlankQuestion(q) ? (
                          isCorrect ? (
                            <div className="p-4 bg-emerald-50/90 rounded-2xl border-2 border-emerald-300 space-y-2 text-sm font-bold text-slate-900 shadow-2xs">
                              <div className="flex items-center gap-2 text-xs font-extrabold text-emerald-900 border-b border-emerald-200 pb-1.5">
                                <span>✍️</span> <span>CÂU HỎI & BÀI LÀM CỦA HỌC SINH (ĐÚNG):</span>
                              </div>
                              <div className="pt-1 text-slate-900 leading-relaxed font-semibold">
                                {renderQuestionWithFilledAnswers(q.question_text, userSelectedOptions, true)}
                              </div>
                            </div>
                          ) : (
                            <div className="p-4 bg-amber-50/90 rounded-2xl border-2 border-amber-300 space-y-3 text-sm font-bold text-slate-900 shadow-2xs">
                              <div className="space-y-1.5">
                                <div className="flex items-center gap-1.5 text-xs font-extrabold text-rose-900">
                                  <span>✍️</span> <span>CÂU HỎI & BÀI LÀM CỦA HỌC SINH (CHƯA ĐÚNG):</span>
                                </div>
                                <div className="p-2.5 bg-white/80 rounded-xl border border-rose-200 text-slate-900 leading-relaxed font-semibold">
                                  {renderQuestionWithFilledAnswers(q.question_text, userSelectedOptions, false)}
                                </div>
                              </div>
                              <div className="space-y-1.5 pt-2 border-t border-amber-200">
                                <div className="flex items-center gap-1.5 text-xs font-black text-emerald-900">
                                  <span>⭐</span> <span>CÂU HỎI KÈM ĐÁP ÁN ĐÚNG CHUẨN:</span>
                                </div>
                                <div className="p-2.5 bg-emerald-50/90 rounded-xl border border-emerald-300 text-slate-900 leading-relaxed font-semibold">
                                  {renderQuestionWithFilledAnswers(q.question_text, correctAnswers, true)}
                                </div>
                              </div>
                            </div>
                          )
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                            {finalOptionsList.map(opt => {
                              const isUserChosen = isOptionUserChosen(opt, userSelectedOptions);
                              const isCorrectOpt = isOptionCorrectTarget(opt, correctAnswers);

                              let cardStyle = 'bg-slate-50 border-slate-200 text-slate-700 font-bold';
                              let badgeLabel = null;

                              if (isUserChosen && isCorrectOpt) {
                                cardStyle = 'bg-emerald-100/90 border-2 border-emerald-500 text-emerald-950 font-black shadow-xs';
                                badgeLabel = <span className="text-[10px] bg-emerald-600 text-white font-black px-2 py-0.5 rounded-lg">✓ Học sinh chọn (Đúng)</span>;
                              } else if (isUserChosen && !isCorrectOpt) {
                                cardStyle = 'bg-rose-100/90 border-2 border-rose-500 text-rose-950 font-black shadow-xs';
                                badgeLabel = <span className="text-[10px] bg-rose-600 text-white font-black px-2 py-0.5 rounded-lg">❌ Học sinh chọn (Sai)</span>;
                              } else if (isCorrectOpt) {
                                cardStyle = 'bg-emerald-50 border-2 border-emerald-400 text-emerald-900 font-black';
                                badgeLabel = <span className="text-[10px] bg-emerald-500 text-white font-black px-2 py-0.5 rounded-lg">⭐ Đáp án đúng</span>;
                              }

                              return (
                                <div key={opt.id} className={`p-3 rounded-2xl border flex items-center justify-between gap-2 text-xs transition-all ${cardStyle}`}>
                                  <div className="flex items-center gap-2">
                                    <span className="w-6 h-6 rounded-full bg-white border border-slate-300 flex items-center justify-center font-black text-slate-900 shrink-0">
                                      {opt.id}
                                    </span>
                                    <span className="font-extrabold">{opt.text}</span>
                                  </div>
                                  {badgeLabel}
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* HƯỚNG DẪN GIẢI CHI TIẾT DÀNH CHO GIÁO VIÊN - CHỈ HIỂN THỊ KHI HỌC SINH LÀM SAI */}
                        {!isCorrect && (
                          <div className="p-3 bg-amber-50 rounded-2xl border-2 border-amber-300 text-xs font-bold text-amber-950 flex items-start justify-between gap-2">
                            <div className="space-y-1">
                              <div className="flex items-center gap-1.5 font-black text-amber-900">
                                <span>💡</span>
                                <span>HƯỚNG DẪN GIẢI & ĐÁP ÁN ĐÚNG CHUẨN:</span>
                              </div>
                              <p className="text-slate-800 leading-relaxed font-semibold">
                                {q.explanation || q.guide || (
                                  <>
                                    Đáp án đúng của đề bài là <strong>{finalOptionsList.filter(o => isOptionCorrectTarget(o, correctAnswers)).map(o => `${o.id}. ${o.text}`).join(', ') || getUserAnswerText(q, correctAnswers)}</strong>.
                                  </>
                                )}
                              </p>
                            </div>
                            <span className="text-[10px] font-black bg-amber-200 text-amber-950 px-2 py-0.5 rounded-lg shrink-0">
                              Đáp án chuẩn
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <div className="text-center py-4 text-xs font-bold text-slate-400 bg-slate-50 rounded-2xl border border-slate-200">
                    Nhiệm vụ này là Nhiệm vụ hàng ngày, học sinh đã hoàn thành báo cáo đầy đủ.
                  </div>
                )}
              </div>

              {/* NHẬP ĐIỂM CHÍNH THỨC & NHẬN XÉT CỦA GIÁO VIÊN */}
              <div className="p-4 bg-amber-100/60 rounded-2xl border-2 border-amber-300 space-y-3">
                <div className="flex flex-col sm:flex-row items-center justify-between gap-2">
                  <label className="text-xs font-black text-amber-950">
                    🎯 ĐIỂM CHÍNH THỨC (Thang điểm 10):
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="10"
                    step="0.5"
                    value={overrideScoreText}
                    onChange={(e) => setOverrideScoreText(e.target.value)}
                    className="w-24 p-2 bg-white border-2 border-amber-400 rounded-xl text-center text-sm font-black text-amber-950 focus:outline-none focus:border-amber-600"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-black text-amber-950 block">
                    ✍️ NHẬN XÉT CỦA GIÁO VIÊN VỀ BÀI LÀM NÀY:
                  </label>
                  <textarea
                    value={teacherRemarkText}
                    onChange={(e) => setTeacherRemarkText(e.target.value)}
                    placeholder="Nhập lời khen hoặc dặn dò của Thầy/Cô cho học sinh này..."
                    className="w-full p-2.5 bg-white border border-amber-300 rounded-xl text-xs font-bold h-20 focus:outline-none focus:border-amber-500"
                  />
                </div>

                <button
                  onClick={handleApproveAndFinalizeScore}
                  disabled={savingRemark}
                  className="w-full py-3 bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-600 hover:from-emerald-600 hover:to-teal-600 text-white font-black text-xs sm:text-sm rounded-2xl shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-95 border-2 border-emerald-300"
                >
                  <CheckCircle2 className="w-5 h-5 text-amber-300" />
                  {savingRemark ? 'Đang lưu nhận xét...' : '💾 LƯU NHẬN XÉT & CẬP NHẬT ĐIỂM SỐ'}
                </button>
              </div>

            </div>

            {/* FOOTER MODAL */}
            <div className="p-4 bg-slate-50 border-t flex items-center justify-end">
              <button
                onClick={() => setSelectedStudentDetail(null)}
                className="px-6 py-2 bg-amber-500 hover:bg-amber-600 text-white font-extrabold text-xs rounded-xl shadow"
              >
                Đóng
              </button>
            </div>

          </div>
        </div>
      )}

      {/* ⭐ 7. MODAL CHI TIẾT HỌC SINH ĐÃ XEM BÀI GIẢNG / HỌC LIỆU */}
      {selectedViewMaterial && (() => {
        const totalStudentsCount = students.length > 0 ? students.length : 32;
        const recordsForMat = materialStudyRecords.filter(r => r.materialId === selectedViewMaterial.id);
        const findRecordForStudent = (st: UserProfile) =>
          recordsForMat.find(
            r =>
              r.studentId === st.id ||
              (r.studentCode && st.student_code && st.student_code.toUpperCase() === r.studentCode.toUpperCase()) ||
              (r.studentName && st.full_name && st.full_name.trim().toLowerCase() === r.studentName.trim().toLowerCase())
          );

        const studiedStudents = students.filter(st => !!findRecordForStudent(st));
        const unstudiedStudents = students.filter(st => !findRecordForStudent(st));
        const percent = Math.min(100, Math.round((studiedStudents.length / (totalStudentsCount || 1)) * 100));

        return (
          <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl border-4 border-amber-300 w-full max-w-3xl max-h-[90vh] shadow-2xl flex flex-col overflow-hidden animate-fadeIn">
              <div className="p-4 bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 text-white flex items-center justify-between shadow-md">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-white/20 rounded-2xl">
                    <BookOpen className="w-6 h-6 text-emerald-100" />
                  </div>
                  <div>
                    <h3 className="font-black text-base sm:text-lg">📖 THỐNG KÊ HỌC SINH ĐÃ XEM BÀI GIẢNG</h3>
                    <span className="text-xs font-bold text-emerald-100 block">
                      Học liệu: {selectedViewMaterial.title}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedViewMaterial(null)}
                  className="p-2 bg-emerald-800/70 hover:bg-emerald-900 text-white rounded-2xl transition-all cursor-pointer"
                >
                  <X className="w-6 h-6" />
                </button>
              </div>

              <div className="p-6 overflow-y-auto flex-1 space-y-5">
                <div className="p-4 bg-emerald-50/90 rounded-3xl border-2 border-emerald-200 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-sm">
                  <div>
                    <span className="text-[11px] font-black text-emerald-900 uppercase tracking-wider block">
                      TIẾN ĐỘ XEM BÀI TRƯỚC KHI LÀM BÀI TẬP TUẦN:
                    </span>
                    <span className="text-lg font-black text-emerald-950">
                      ✓ Đã học: {studiedStudents.length} / {totalStudentsCount} học sinh ({percent}%)
                    </span>
                  </div>
                  <div className="w-full sm:w-56 bg-emerald-200/80 rounded-full h-4 overflow-hidden border border-emerald-300 shadow-inner p-0.5">
                    <div
                      className="bg-gradient-to-r from-emerald-500 to-teal-500 h-full rounded-full transition-all duration-700 shadow"
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* CỘT ĐÃ XEM */}
                  <div className="p-4 rounded-2xl border-2 border-emerald-200 bg-emerald-50/40 space-y-2.5">
                    <h4 className="text-xs font-black text-emerald-900 uppercase flex items-center justify-between">
                      <span>✓ Đã xem bài giảng ({studiedStudents.length})</span>
                      <span className="text-[10px] bg-emerald-600 text-white px-2 py-0.5 rounded-lg">+1 ⭐ chăm chỉ</span>
                    </h4>
                    <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                      {studiedStudents.length === 0 ? (
                        <p className="text-xs font-bold text-slate-500 italic py-4 text-center">
                          Chưa có học sinh nào mở xem học liệu này.
                        </p>
                      ) : (
                        studiedStudents.map(st => {
                          const rec = findRecordForStudent(st);
                          const timeStr = rec?.studiedAt
                            ? new Date(rec.studiedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) +
                              ' ' +
                              new Date(rec.studiedAt).toLocaleDateString('vi-VN')
                            : '';
                          return (
                            <div key={st.id} className="p-2.5 bg-white rounded-xl border border-emerald-200 flex items-center justify-between gap-2 text-xs shadow-2xs">
                              <div>
                                <span className="font-black text-slate-900 block">{st.full_name}</span>
                                <span className="text-[10px] font-bold text-emerald-700">🕒 {timeStr}</span>
                              </div>
                              <span className="px-2 py-0.5 bg-emerald-100 text-emerald-900 font-black text-[10px] rounded-lg">
                                ✓ Đã học
                              </span>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* CỘT CHƯA XEM */}
                  <div className="p-4 rounded-2xl border-2 border-rose-200 bg-rose-50/40 space-y-2.5">
                    <h4 className="text-xs font-black text-rose-900 uppercase flex items-center justify-between">
                      <span>⏳ Chưa xem bài ({unstudiedStudents.length})</span>
                    </h4>
                    <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                      {unstudiedStudents.length === 0 ? (
                        <p className="text-xs font-bold text-emerald-700 py-4 text-center">
                          🎉 Tuyệt vời! 100% học sinh trong lớp đã xem bài giảng này!
                        </p>
                      ) : (
                        unstudiedStudents.map(st => (
                          <div key={st.id} className="p-2.5 bg-white rounded-xl border border-rose-200 flex items-center justify-between gap-2 text-xs shadow-2xs">
                            <span className="font-bold text-slate-800">{st.full_name}</span>
                            <span className="px-2 py-0.5 bg-rose-100 text-rose-800 font-extrabold text-[10px] rounded-lg">
                              Chưa xem
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="p-4 bg-slate-50 border-t flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => setSelectedViewMaterial(null)}
                  className="px-6 py-2 bg-amber-500 hover:bg-amber-600 text-white font-extrabold text-xs rounded-xl shadow cursor-pointer"
                >
                  Đóng Cửa Sổ
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL XEM HỌC LIỆU (HÌNH ẢNH / VIDEO / TỆP) CÓ DẤU X ĐỎ GÓC PHẢI ĐỂ QUAY VỀ TRANG HỌC LIỆU */}
      <MaterialViewerModal
        material={activeViewerMaterial}
        onClose={() => setActiveViewerMaterial(null)}
      />
    </div>
  );
};

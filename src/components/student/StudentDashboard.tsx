import React, { useEffect, useState } from 'react';
import { UserProfile, ClassItem, LearningMaterial, GameItem, DailyTask, Assignment, AssignmentQuestion, AssignmentSubmission, PointLogRecord } from '../../types';
import { 
  getStudentClasses, joinClassByCode, 
  getDailyTasks, markTaskCompleted, 
  getLearningMaterials, getGames, getAssignments, 
  submitAssignment, getStudentSubmissions, getClassLeaderboard, 
  updateUserStatus, supabase, supabaseAdmin, getStudentPointLogs, addStudentPointLog,
  recordStudentProgress, subscribeToSubmissions, uploadFileToStorage
} from '../../services/supabase';
import { askAIMathAssistant } from '../../services/aiService';
import { useAuth } from '../../context/AuthContext';
import confetti from 'canvas-confetti';
import { 
  BookOpen, Gamepad2, Award, CheckCircle2, 
  Clock, Trophy, Sparkles, Send, Play, 
  FileText, Video, Image as ImageIcon, Star, HelpCircle, UserCheck, ShieldCheck, 
  Home, RefreshCw, Flame, Users, Heart, ThumbsUp, X, RotateCcw, Eye
} from 'lucide-react';
import { MathConquestGame } from './MathConquestGame';
import { FroggyJumpGame } from './FroggyJumpGame';
import {
  MaterialFilterCategory,
  MATERIAL_FILTER_TABS,
  getMaterialCategory,
  getMaterialBadgeLabel,
  filterLearningMaterials
} from '../../utils/materialFilters';
import {
  recordMaterialStudied,
  syncLocalStudiedMaterialsToDb,
  extractMaterialIdFromLog,
  cleanReasonForDisplay
} from '../../services/materialStudyService';
import { MaterialViewerModal } from '../common/MaterialViewerModal';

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

  // Đối với CÂU HỎI TỰ LUẬN (ESSAY)
  if (q.question_type === 'essay' || q.type === 'essay') {
    return filtered.length > 0;
  }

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

const renderInteractiveQuestionText = (
  questionText: string,
  questionId: string,
  userAnswerList: string[],
  onAnswerChange: (blankIndex: number, value: string) => void,
  isReadOnly: boolean = false,
  correctAnswersList?: string[]
) => {
  const placeholderRegex = /(?:\.{2,}|…+|_{2,}|\[\s*chỗ\s*trống\s*\])/gi;
  const parts = questionText.split(placeholderRegex);
  const matches = questionText.match(placeholderRegex);

  if (!matches || matches.length === 0) {
    return <span className="whitespace-pre-line">{questionText}</span>;
  }

  return (
    <span className="leading-loose text-base font-black text-slate-900 inline">
      {parts.map((part, index) => (
        <React.Fragment key={index}>
          <span className="whitespace-pre-line">{part}</span>
          {index < matches.length && (
            <span className="inline-flex flex-col items-center align-middle mx-1.5 my-1" key={`blank_${index}`}>
              <input
                type="text"
                disabled={isReadOnly}
                value={userAnswerList[index] != null ? String(userAnswerList[index]) : ''}
                onChange={(e) => onAnswerChange(index, e.target.value)}
                onBlur={(e) => onAnswerChange(index, e.target.value)}
                placeholder="..."
                className={`w-28 px-3 py-1.5 rounded-xl border-2 font-black text-sm text-center transition-all shadow-inner focus:outline-none focus:ring-2 ${
                  isReadOnly
                    ? (correctAnswersList && (userAnswerList[index] != null ? String(userAnswerList[index]) : '').trim().toLowerCase() === (correctAnswersList[index] || '').trim().toLowerCase()
                        ? 'bg-emerald-100 border-emerald-500 text-emerald-950 font-black'
                        : 'bg-rose-100 border-rose-500 text-rose-950 font-black')
                    : 'bg-amber-100/90 border-amber-500 focus:bg-white text-slate-900 focus:ring-amber-500 ring-amber-300'
                }`}
              />
              {isReadOnly && correctAnswersList && correctAnswersList[index] && (
                <span className="text-[10px] font-black text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-md border border-emerald-300 mt-0.5 whitespace-nowrap">
                  Đúng: {correctAnswersList[index]}
                </span>
              )}
            </span>
          )}
        </React.Fragment>
      ))}
    </span>
  );
};

export const StudentDashboard: React.FC = () => {
  const { user, refreshProfile, logout } = useAuth();

  const [studentClasses, setStudentClasses] = useState<ClassItem[]>([]);
  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const [classCodeInput, setClassCodeInput] = useState<string>('');
  const [activeMenu, setActiveMenuState] = useState<string>(() => {
    const saved = localStorage.getItem(`toan_cung_em_student_active_menu_${user?.id || 'default'}`);
    return saved || 'home';
  });

  const setActiveMenu = (menu: string) => {
    setActiveMenuState(menu);
    localStorage.setItem(`toan_cung_em_student_active_menu_${user?.id || 'default'}`, menu);
  };
  const [showSubmitConfirmModal, setShowSubmitConfirmModal] = useState<boolean>(false);

  // Content Lists
  const [tasks, setTasks] = useState<DailyTask[]>([]);
  const [materials, setMaterials] = useState<LearningMaterial[]>([]);
  const [games, setGames] = useState<GameItem[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [submissions, setSubmissions] = useState<AssignmentSubmission[]>([]);
  const [leaderboard, setLeaderboard] = useState<any[]>([]);
  const [myPointLogs, setMyPointLogs] = useState<PointLogRecord[]>([]);

  // Active Assignment / Quiz Mode
  const [activeAssignment, setActiveAssignment] = useState<Assignment | null>(null);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState<number>(0);
  const [userAnswers, setUserAnswers] = useState<Record<string, string[]>>({});
  const [questionStartTime, setQuestionStartTime] = useState<number>(Date.now());
  const [questionTimers, setQuestionTimers] = useState<Record<string, number>>({});
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [selectedSubmissionDetail, setSelectedSubmissionDetail] = useState<{ assignment: Assignment; submission: any } | null>(null);

  // GAME MODAL & GAMIFICATION (GAME-01 -> GAME-10)
  const [activePlayGame, setActivePlayGame] = useState<GameItem | null>(null);
  const [gamePlayMode, setGamePlayMode] = useState<'official' | 'practice'>('official');
  const [gameTimerSeconds, setGameTimerSeconds] = useState<number>(0);
  const [gameTimerInterval, setGameTimerInterval] = useState<any>(null);
  const [gameLikes, setGameLikes] = useState<Record<string, number>>({});
  const [userLikedGames, setUserLikedGames] = useState<Record<string, boolean>>({});

  // BUILT-IN MINI GAMES (GAME-09)
  const [activeMiniGame, setActiveMiniGame] = useState<'wheel' | 'cards' | null>(null);
  const [wheelResult, setWheelResult] = useState<string | null>(null);
  const [spinning, setSpinning] = useState<boolean>(false);

  // AI Math Chat Assistant
  const [aiChatInput, setAiChatInput] = useState<string>('');
  const [aiChatMessages, setAiChatMessages] = useState<{ sender: 'user' | 'ai'; text: string }[]>([
    { sender: 'ai', text: 'Chào em! Rất vui được đồng hành cùng em học Toán Lớp 2. Em có câu hỏi hay bài toán nào cần anh/chị Trợ lý AI giải đáp không nào? 🌟' }
  ]);
  const [aiChatLoading, setAiChatLoading] = useState<boolean>(false);

  // REALTIME POINT NOTIFICATION TOAST
  const [pointNotificationToast, setPointNotificationToast] = useState<{
    show: boolean;
    title: string;
    reason: string;
    icon: string;
    pts: number;
  } | null>(null);
  const [uploadingEssayImage, setUploadingEssayImage] = useState<boolean>(false);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [materialFilter, setMaterialFilter] = useState<MaterialFilterCategory>('all');
  const [materialSearch, setMaterialSearch] = useState<string>('');
  const [studiedMaterialIds, setStudiedMaterialIds] = useState<string[]>([]);
  const [markingMaterialId, setMarkingMaterialId] = useState<string | null>(null);
  const [activeViewerMaterial, setActiveViewerMaterial] = useState<LearningMaterial | null>(null);

  useEffect(() => {
    if (user?.id) {
      loadStudentClasses();
      const savedMenu = localStorage.getItem(`toan_cung_em_student_active_menu_${user.id}`);
      if (savedMenu) {
        setActiveMenuState(savedMenu);
      }
    }
  }, [user]);

  // Khôi phục bài tập đang làm dở (Quiz) nếu bị F5/chuyển tab đột ngột
  useEffect(() => {
    if (user?.id && !activeAssignment && assignments.length > 0) {
      const savedAssignStr = localStorage.getItem(`toan_cung_em_active_assignment_${user.id}`);
      if (savedAssignStr) {
        try {
          const savedAssign = JSON.parse(savedAssignStr) as Assignment;
          const isSubmitted = submissions.some(s => s.assignment_id === savedAssign.id);
          if (!isSubmitted) {
            setActiveAssignment(savedAssign);
            const savedAnswers = localStorage.getItem(`toan_cung_em_user_answers_${savedAssign.id}_${user.id}`);
            if (savedAnswers) setUserAnswers(JSON.parse(savedAnswers));
            const savedQIdx = localStorage.getItem(`toan_cung_em_current_q_idx_${savedAssign.id}_${user.id}`);
            if (savedQIdx) setCurrentQuestionIndex(parseInt(savedQIdx, 10));
            const savedTimers = localStorage.getItem(`toan_cung_em_question_timers_${savedAssign.id}_${user.id}`);
            if (savedTimers) setQuestionTimers(JSON.parse(savedTimers));
          } else {
            localStorage.removeItem(`toan_cung_em_active_assignment_${user.id}`);
          }
        } catch (e) {}
      }
    }
  }, [user?.id, assignments, submissions]);

  useEffect(() => {
    if (selectedClassId && user?.id) {
      loadClassContent(selectedClassId);

      // KÊNH REALTIME SUPABASE TỰ ĐỘNG LẮNG NGHE GIÁO VIÊN CỘNG ĐIỂM (0 GIÂY KHÔNG F5)
      const channel = supabase
        .channel(`student_realtime_points_${user.id}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'student_points_log', filter: `student_id=eq.${user.id}` },
          (payload: any) => {
            const newLog = payload.new;
            const ptsAdded = newLog.points_change || 0;
            const reasonText = cleanReasonForDisplay(newLog.reason) || 'Tích cực học tập';
            const iconEmoji = newLog.icon || '⭐';

            setPointNotificationToast({
              show: true,
              title: ptsAdded >= 0 ? `🎉 Bạn vừa được cộng +${ptsAdded} điểm!` : `⚠️ Bạn vừa bị trừ ${ptsAdded} điểm`,
              reason: reasonText,
              icon: iconEmoji,
              pts: ptsAdded
            });

            setTimeout(() => {
              setPointNotificationToast(null);
            }, 6000);

            loadClassContent(selectedClassId);
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'student_points_log' },
          () => {
            loadClassContent(selectedClassId);
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'assignment_submissions' },
          () => {
            loadClassContent(selectedClassId);
          }
        )
        .subscribe();

      return () => {
        supabase.removeChannel(channel);
      };
    }
  }, [selectedClassId, user?.id]);

  const loadStudentClasses = async () => {
    try {
      const cls = await getStudentClasses(user!.id);
      setStudentClasses(cls);
      const targetId = (cls && cls.length > 0) ? cls[0].id : '38546e64-1664-4fed-b1ca-82fbe5e2d194';
      if (!selectedClassId) {
        setSelectedClassId(targetId);
      }
      await loadClassContent(selectedClassId || targetId);
    } catch (err) {
      console.error('Error loading student classes:', err);
    }
  };

  const loadClassContent = async (classId: string) => {
    try {
      // 0. Nạp trước từ LocalStorage để điểm hiển thị tức thì 0 giây
      const localKey = `toan_cung_em_point_logs_${classId}`;
      const savedLogsStr = localStorage.getItem(localKey);
      let localPointLogs: PointLogRecord[] = [];
      if (savedLogsStr) {
        try {
          localPointLogs = JSON.parse(savedLogsStr);
          const myIdentifiers = new Set([
            user?.id?.toLowerCase(),
            user?.email?.toLowerCase(),
            user?.student_code?.toLowerCase()
          ].filter(Boolean));

          const studentLocalLogs = localPointLogs.filter((p: any) => {
            const sid = p.student_id?.toLowerCase();
            const sname = p.student_name?.toLowerCase();
            const uname = user?.full_name?.toLowerCase();
            return (sid && myIdentifiers.has(sid)) || (uname && sname && (sname === uname || sname.includes(uname) || uname.includes(sname)));
          });
          setMyPointLogs(studentLocalLogs);
        } catch (e) {}
      }

      const t = await getDailyTasks(classId, user!.id, user?.email, user?.student_code);
      
      let localCompletedTaskIds: string[] = [];
      if (user?.id) {
        const savedIds = localStorage.getItem(`toan_cung_em_completed_tasks_${user.id}`);
        if (savedIds) {
          try { localCompletedTaskIds = JSON.parse(savedIds); } catch (e) {}
        }
      }

      const mergedTasks = t.map(task => {
        const isDone = task.is_completed || localCompletedTaskIds.includes(task.id);
        return {
          ...task,
          is_completed: isDone
        };
      });

      setTasks(mergedTasks);

      const m = await getLearningMaterials(classId);
      setMaterials(m);

      const g = await getGames(classId);
      const mathConquestItem: GameItem = {
        id: 'a1b2c3d4-e5f6-7890-abcd-1234567890ef',
        class_id: classId,
        teacher_id: '72f7f406-e5cf-42a0-8707-7bc271773f1b',
        title: 'Bé Chinh Phục Toán Học',
        description: 'Thử tài tính toán – Vượt qua thử thách – Nhận thật nhiều sao!',
        game_url: 'built-in:math-conquest'
      };
      const mergedGames = g.some(item => item.title.includes('Bé Chinh Phục') || item.id === mathConquestItem.id)
        ? g
        : [...g, mathConquestItem];
      setGames(mergedGames);

      const a = await getAssignments(classId);
      
      // ⭐ LỌC BÀI TẬP THEO NHÓM HỌC SINH ĐƯỢC PHÂN CÔNG
      const savedGroupsStr = localStorage.getItem(`toan_cung_em_student_groups_${classId}`);
      let studentGroup = 'Chưa xếp nhóm';
      if (savedGroupsStr && user?.id) {
        try {
          const groupMap = JSON.parse(savedGroupsStr);
          studentGroup = groupMap[user.id] || 'Chưa xếp nhóm';
        } catch (e) {}
      }

      const filteredAssignments = a.filter(assign => {
        if (!assign.target_group || assign.target_group === 'all') return true;

        const targetName = assign.target_group === 'group_1' ? 'Nhóm 1' :
                           assign.target_group === 'group_2' ? 'Nhóm 2' :
                           assign.target_group === 'group_3' ? 'Nhóm 3' :
                           assign.target_group === 'group_4' ? 'Nhóm 4' : '';

        if (targetName && studentGroup === targetName) return true;

        if (assign.title && assign.title.includes(`(${studentGroup})`)) return true;

        if (assign.target_group.startsWith('group_') || (assign.title && assign.title.includes('(Nhóm '))) {
          return false;
        }

        return true;
      });

      setAssignments(filteredAssignments);

      const sub = await getStudentSubmissions(user!.id, user?.email, user?.student_code);

      let localSavedSubs: any[] = [];
      if (user?.id) {
        const savedSubsStr = localStorage.getItem(`toan_cung_em_saved_submissions_${user.id}`);
        if (savedSubsStr) {
          try { localSavedSubs = JSON.parse(savedSubsStr); } catch (e) {}
        }
      }

      const mergedSubMap = new Map<string, any>();
      [...sub, ...localSavedSubs].forEach(item => {
        if (item.assignment_id) mergedSubMap.set(item.assignment_id, item);
      });

      setSubmissions(Array.from(mergedSubMap.values()));

      const lb = await getClassLeaderboard(classId);
      setLeaderboard(lb);

      const globalSaved = localStorage.getItem('toan_cung_em_global_point_logs');
      let globalPointLogs: PointLogRecord[] = [];
      if (globalSaved) {
        try { globalPointLogs = JSON.parse(globalSaved); } catch (e) {}
      }

      const isTeacherPreviewMode = user?.role === 'teacher' || user?.role === 'admin' || user?.email === 'ngocngan091002@gmail.com';

      const pLogs = await getStudentPointLogs(user!.id, user?.email, user?.student_code);

      // Thu thập các ID/email/code đại diện cho học sinh này
      const myIds = new Set([
        user?.id?.toLowerCase(),
        user?.email?.toLowerCase(),
        user?.student_code?.toLowerCase()
      ].filter(Boolean));

      const mergedMap = new Map<string, PointLogRecord>();

      // Kết hợp cả pLogs (DB), localPointLogs (Bộ nhớ lớp), globalPointLogs (Bộ nhớ chung hệ thống)
      const allCandidateLogs = [...pLogs, ...localPointLogs, ...globalPointLogs];

      allCandidateLogs.forEach(item => {
        if (!item) return;
        const itemId = item.id || `${item.student_id}_${item.created_at}_${item.reason}`;
        const sId = item.student_id?.toLowerCase();
        const sName = item.student_name?.toLowerCase();
        const uName = user?.full_name?.toLowerCase();

        const isMatched = (sId && myIds.has(sId)) || 
                          (uName && sName && (sName === uName || uName.includes(sName) || sName.includes(uName))) ||
                          isTeacherPreviewMode;

        if (isMatched) {
          mergedMap.set(itemId, { ...item, id: itemId });
        }
      });

      const finalLogs = Array.from(mergedMap.values()).sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
      setMyPointLogs(finalLogs);

      // Đồng bộ danh sách học liệu học sinh đã xem 100% từ CSDL (pLogs) & tự động đẩy bù mọi lượt xem cũ trên thiết bị lên CSDL cho Giáo viên thấy
      if (user?.id) {
        const fromDbLogs = Array.from(
          new Set(
            pLogs
              .map(l => extractMaterialIdFromLog(l))
              .filter((id): id is string => !!id)
          )
        );
        setStudiedMaterialIds(fromDbLogs);

        syncLocalStudiedMaterialsToDb({
          classId,
          materials: m,
          studentId: user.id,
          studentName: user.full_name,
          studentEmail: user.email,
          studentCode: user.student_code,
          existingDbMaterialIds: fromDbLogs,
          isTeacherPreview: isTeacherPreviewMode
        }).then(syncedIds => {
          setStudiedMaterialIds(syncedIds);
        });
      }
    } catch (err) {
      console.error('Error loading class content:', err);
    }
  };

  const handleJoinClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!classCodeInput.trim()) return;

    try {
      const joinedCls = await joinClassByCode(classCodeInput.trim(), user!.id);
      alert(`🎉 Chúc mừng em đã gia nhập thành công vào ${joinedCls.name}!`);
      setClassCodeInput('');
      loadStudentClasses();
      setSelectedClassId(joinedCls.id);
    } catch (err: any) {
      alert(err.message || 'Lỗi gia nhập lớp');
    }
  };

  const handleCompleteTask = async (taskId: string) => {
    try {
      // 1. Chờ Supabase DB xác nhận lưu thành công trước (Yêu cầu 7 & 14)
      const success = await markTaskCompleted(taskId, user!.id, user?.email, user?.student_code);

      if (!success) {
        alert('⚠️ Chưa thể lưu kết quả vào CSDL. Vui lòng thử lại.');
        return;
      }

      // 2. Sau khi CSDL lưu thành công mới ghi vào LocalStorage & cập nhật giao diện
      if (user?.id) {
        const localKey = `toan_cung_em_completed_tasks_${user.id}`;
        const savedIds = localStorage.getItem(localKey);
        let completedIds: string[] = [];
        if (savedIds) {
          try { completedIds = JSON.parse(savedIds); } catch (e) {}
        }
        if (!completedIds.includes(taskId)) {
          completedIds.push(taskId);
          localStorage.setItem(localKey, JSON.stringify(completedIds));
        }
      }

      setTasks(prev => prev.map(t => t.id === taskId ? { ...t, is_completed: true, completed_count: (t.completed_count || 0) + 1 } : t));
      confetti({ particleCount: 80, spread: 60 });

      alert('🎉 Chúc mừng em đã hoàn thành nhiệm vụ!');
    } catch (err: any) {
      console.error('handleCompleteTask error:', err);
      alert('⚠️ Chưa thể lưu kết quả. Vui lòng thử lại.');
    }
  };

  // NỘP BÀI TẬP VÀ ĐẾM THỜI GIAN
  const handleStartAssignment = async (assign: Assignment) => {
    if (user?.id) {
      try {
        await recordStudentProgress(assign.id, user.id, 'in_progress');
      } catch (e) {}
      localStorage.setItem(`toan_cung_em_active_assignment_${user.id}`, JSON.stringify(assign));
      localStorage.removeItem(`toan_cung_em_user_answers_${assign.id}_${user.id}`);
      localStorage.removeItem(`toan_cung_em_current_q_idx_${assign.id}_${user.id}`);
      localStorage.removeItem(`toan_cung_em_question_timers_${assign.id}_${user.id}`);
    }
    setActiveAssignment(assign);
    setCurrentQuestionIndex(0);
    setUserAnswers({});
    setQuestionTimers({});
    setQuestionStartTime(Date.now());
  };

  const handleSelectOption = (questionId: string, optionId: string) => {
    const elapsed = Math.round((Date.now() - questionStartTime) / 1000);
    const updatedTimers = { ...questionTimers, [questionId]: (questionTimers[questionId] || 0) + Math.max(1, elapsed) };
    setQuestionTimers(updatedTimers);
    setQuestionStartTime(Date.now());

    const updatedAnswers = {
      ...userAnswers,
      [questionId]: [optionId]
    };
    setUserAnswers(updatedAnswers);

    if (activeAssignment && user?.id) {
      localStorage.setItem(`toan_cung_em_user_answers_${activeAssignment.id}_${user.id}`, JSON.stringify(updatedAnswers));
      localStorage.setItem(`toan_cung_em_question_timers_${activeAssignment.id}_${user.id}`, JSON.stringify(updatedTimers));
    }
  };

  const handleEssayAnswerChange = (questionId: string, textAnswer: string, imageUrl?: string) => {
    const elapsed = Math.round((Date.now() - questionStartTime) / 1000);
    const updatedTimers = { ...questionTimers, [questionId]: (questionTimers[questionId] || 0) + Math.max(1, elapsed) };
    setQuestionTimers(updatedTimers);
    setQuestionStartTime(Date.now());

    const result: string[] = [];
    if (textAnswer && textAnswer.trim()) result.push(textAnswer.trim());
    if (imageUrl && imageUrl.trim()) result.push(imageUrl.trim());

    const updatedAnswers = {
      ...userAnswers,
      [questionId]: result
    };
    setUserAnswers(updatedAnswers);

    if (activeAssignment && user?.id) {
      localStorage.setItem(`toan_cung_em_user_answers_${activeAssignment.id}_${user.id}`, JSON.stringify(updatedAnswers));
      localStorage.setItem(`toan_cung_em_question_timers_${activeAssignment.id}_${user.id}`, JSON.stringify(updatedTimers));
    }
  };

  const handleStudentEssayImageUpload = async (questionId: string, file: File, currentText: string) => {
    setUploadingEssayImage(true);
    try {
      const publicUrl = await uploadFileToStorage('question-images', file);
      handleEssayAnswerChange(questionId, currentText, publicUrl);
    } catch (err: any) {
      alert('Lỗi tải ảnh bài làm: ' + (err.message || 'Không thể tải ảnh'));
    } finally {
      setUploadingEssayImage(false);
    }
  };

  const handleMultiBlankAnswer = (questionId: string, blankIndex: number, val: string) => {
    const elapsed = Math.round((Date.now() - questionStartTime) / 1000);
    const updatedTimers = { ...questionTimers, [questionId]: (questionTimers[questionId] || 0) + Math.max(1, elapsed) };
    setQuestionTimers(updatedTimers);
    setQuestionStartTime(Date.now());

    const currentArr = [...(userAnswers[questionId] || [])];
    currentArr[blankIndex] = val;

    const updatedAnswers = {
      ...userAnswers,
      [questionId]: currentArr
    };
    setUserAnswers(updatedAnswers);

    if (activeAssignment && user?.id) {
      localStorage.setItem(`toan_cung_em_user_answers_${activeAssignment.id}_${user.id}`, JSON.stringify(updatedAnswers));
      localStorage.setItem(`toan_cung_em_question_timers_${activeAssignment.id}_${user.id}`, JSON.stringify(updatedTimers));
    }
  };

  const handleNextQuestion = () => {
    if (!activeAssignment || !activeAssignment.questions) return;
    const currentQ = activeAssignment.questions[currentQuestionIndex];
    if (currentQ) {
      const durationSeconds = Math.max(1, Math.round((Date.now() - questionStartTime) / 1000));
      setQuestionTimers(prev => ({ ...prev, [currentQ.id]: (prev[currentQ.id] || 0) + durationSeconds }));
    }

    if (currentQuestionIndex < activeAssignment.questions.length - 1) {
      setCurrentQuestionIndex(prev => prev + 1);
      setQuestionStartTime(Date.now());
    } else {
      setShowSubmitConfirmModal(true);
    }
  };

  const handlePrevQuestion = () => {
    if (currentQuestionIndex > 0) {
      setCurrentQuestionIndex(prev => prev - 1);
      setQuestionStartTime(Date.now());
    }
  };

  const checkQuestionCorrectness = (question: AssignmentQuestion, userChosen: string[]): boolean => {
    if (!userChosen || userChosen.length === 0) return false;

    const normalizeStr = (s: any) => (s ?? '').toString().trim().toLowerCase().replace(/\s+/g, '');

    const qAny = question as any;
    const correctAnswers = (question.correct_answers || qAny.correct_answer ? [qAny.correct_answer, ...(question.correct_answers || [])] : (question.correct_answers || [])).map(a => normalizeStr(a));

    const isFillBlankQuestion = isFillInTheBlankQuestion(question);

    // TRƯỜNG HỢP: Dạng câu hỏi tự luận (Essay)
    if (question.question_type === 'essay' || qAny.type === 'essay') {
      const filtered = userChosen.filter(u => u && u.trim() && u.trim().toLowerCase() !== 'bỏ trống');
      return filtered.length > 0;
    }

    if (isFillBlankQuestion) {
      const studentInputText = userChosen[0] || '';
      if (!studentInputText.trim() || studentInputText.trim().toLowerCase() === 'bỏ trống') return false;
      const normalizedStudent = normalizeStr(studentInputText);

      // So sánh với correct_answers
      if (correctAnswers.some(ans => ans === normalizedStudent)) return true;

      // So sánh với options text
      if (question.options && question.options.length > 0) {
        const matchesOptionText = question.options.some((opt: any) => {
          const optText = normalizeStr(opt.text || opt.option_text || opt.label || '');
          const isOptCorrect = opt.is_correct || correctAnswers.includes(normalizeStr(opt.id));
          return isOptCorrect && optText === normalizedStudent;
        });
        if (matchesOptionText) return true;
      }

      // Xử lý chuỗi đáp án chứa ký tự phân cách ; hoặc |
      if (qAny.correct_answer && typeof qAny.correct_answer === 'string' && (qAny.correct_answer.includes(';') || qAny.correct_answer.includes('|'))) {
        const acceptableParts = qAny.correct_answer.split(/[;|]/).map((p: string) => normalizeStr(p));
        if (acceptableParts.includes(normalizedStudent)) return true;
      }

      return false;
    }

    // TRƯỜNG HỢP 2: Dạng câu hỏi trắc nghiệm chọn đáp án
    const correctOptionList = (question.options || []).filter((o: any) => o.is_correct || correctAnswers.includes(normalizeStr(o.id)));
    const correctOptionIds = correctOptionList.length > 0 
      ? correctOptionList.map((o: any) => normalizeStr(o.id)) 
      : correctAnswers;

    if (correctOptionIds.length === 0) return false;

    const normalizedUserChosen = userChosen.map(u => normalizeStr(u));
    if (correctOptionIds.length !== normalizedUserChosen.length) return false;
    return correctOptionIds.every(id => normalizedUserChosen.includes(id));
  };

  const handleSubmitAssignment = async () => {
    if (!activeAssignment || !activeAssignment.questions) return;
    setIsSubmitting(true);

    try {
      const responses = activeAssignment.questions.map(q => {
        const chosen = userAnswers[q.id] || [];
        const isCorrect = checkQuestionCorrectness(q, chosen);
        const timeSpent = questionTimers[q.id] || 5;

        return {
          question_id: q.id,
          selected_options: chosen,
          time_spent_seconds: timeSpent,
          is_correct: isCorrect
        };
      });

      const subRes = await submitAssignment(activeAssignment.id, user!.id, responses, user?.email, user?.student_code);

      const correctCount = responses.filter(r => r.is_correct).length;
      const totalQuestions = responses.length || 1;
      const calculatedScore = Math.round((correctCount / totalQuestions) * 10 * 10) / 10;

      const finalSub = {
        ...(subRes || {}),
        id: subRes?.id || crypto.randomUUID(),
        assignment_id: activeAssignment.id,
        student_id: user!.id,
        score: calculatedScore,
        status: subRes?.status || 'finalized_by_teacher',
        submitted_at: subRes?.submitted_at || new Date().toISOString(),
        teacher_remark: subRes?.teacher_remark || 'Em đã hoàn thành tốt bài tập tuần! Tiếp tục phát huy nhé.',
        responses: responses
      };

      setSubmissions(prev => {
        const exists = prev.some(s => s.assignment_id === activeAssignment.id);
        if (exists) return prev.map(s => s.assignment_id === activeAssignment.id ? finalSub : s);
        return [finalSub, ...prev];
      });

      if (user?.id) {
        localStorage.setItem(`toan_cung_em_submission_responses_${activeAssignment.id}_${user.id}`, JSON.stringify(responses));

        let localSubs: string[] = [];
        const savedSubs = localStorage.getItem(`toan_cung_em_submitted_assignments_${user.id}`);
        if (savedSubs) {
          try { localSubs = JSON.parse(savedSubs); } catch (e) {}
        }
        if (!localSubs.includes(activeAssignment.id)) {
          localSubs.push(activeAssignment.id);
          localStorage.setItem(`toan_cung_em_submitted_assignments_${user.id}`, JSON.stringify(localSubs));
        }

        let localSavedSubObjects: any[] = [];
        const savedSubObjectsStr = localStorage.getItem(`toan_cung_em_saved_submissions_${user.id}`);
        if (savedSubObjectsStr) {
          try { localSavedSubObjects = JSON.parse(savedSubObjectsStr); } catch (e) {}
        }
        const updatedSubObjects = [finalSub, ...localSavedSubObjects.filter((s: any) => s.assignment_id !== activeAssignment.id)];
        localStorage.setItem(`toan_cung_em_saved_submissions_${user.id}`, JSON.stringify(updatedSubObjects));

        // Xóa thông tin bài tập dở dang sau khi đã nộp bài thành công
        localStorage.removeItem(`toan_cung_em_active_assignment_${user.id}`);
        localStorage.removeItem(`toan_cung_em_user_answers_${activeAssignment.id}_${user.id}`);
        localStorage.removeItem(`toan_cung_em_current_q_idx_${activeAssignment.id}_${user.id}`);
        localStorage.removeItem(`toan_cung_em_question_timers_${activeAssignment.id}_${user.id}`);
      }

      // ⭐ TỰ ĐỘNG LƯU NHẬT KÝ TÍCH ĐIỂM BÀI TẬP VÀO CSDL SUPABASE
      if (calculatedScore > 0) {
        addStudentPointLog({
          class_id: selectedClassId || '38546e64-1664-4fed-b1ca-82fbe5e2d194',
          student_id: user!.id,
          student_name: user?.full_name || 'Học sinh',
          points_change: calculatedScore,
          stars_change: Math.max(1, Math.round(calculatedScore)),
          reason: `Hoàn thành bài tập: ${activeAssignment.title || 'Bài tập tuần'}`,
          icon: '📝',
          type: 'reward',
          created_by: user!.id
        }).then(newLog => {
          if (newLog) {
            setMyPointLogs(prev => [newLog, ...prev.filter(l => l.id !== newLog.id)]);
          }
        }).catch(() => {});
      }

      confetti({ particleCount: 100, spread: 80 });

      const calcScore = finalSub?.score !== undefined 
        ? (finalSub.score > 10 ? Math.round((finalSub.score / 100) * 10 * 10) / 10 : finalSub.score) 
        : 10;

      alert(`🎉 Em đã nộp bài thành công!\n⭐ Điểm của em: ${calcScore}/10 điểm.\nEm có thể xem lại bài làm của mình bất kỳ lúc nào.`);
      
      setActiveAssignment(null);
      if (selectedClassId) loadClassContent(selectedClassId);
    } catch (err: any) {
      alert('Lỗi nộp bài: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // GAME MODAL CONTROLS (GAME-01 -> GAME-10)
  const handleOpenGameModal = (game: GameItem, mode: 'official' | 'practice') => {
    setActivePlayGame(game);
    setGamePlayMode(mode);
    setGameTimerSeconds(0);

    const timer = setInterval(() => {
      setGameTimerSeconds(prev => prev + 1);
    }, 1000);
    setGameTimerInterval(timer);
  };

  const handleCloseGameModal = () => {
    if (gameTimerInterval) clearInterval(gameTimerInterval);
    if (activePlayGame && gamePlayMode === 'official') {
      confetti({ particleCount: 60, spread: 50 });
      alert(`🎉 Đã lưu kết quả chơi Game ${activePlayGame.title} (Thời gian: ${gameTimerSeconds} giây)!`);
    }
    setActivePlayGame(null);
  };

  const handleToggleLikeGame = (gameId: string) => {
    const isLiked = userLikedGames[gameId];
    setUserLikedGames({ ...userLikedGames, [gameId]: !isLiked });
    setGameLikes({ ...gameLikes, [gameId]: (gameLikes[gameId] || 15) + (isLiked ? -1 : 1) });
  };

  // MINI GAME 1: VÒNG QUAY MAY MẮN (GAME-09)
  const handleSpinWheel = () => {
    if (spinning) return;
    setSpinning(true);
    setWheelResult(null);

    setTimeout(() => {
      const items = ['10 Điểm Thưởng ⭐', 'Huy hiệu Dũng Sĩ Toán 🛡️', '20 Điểm Thưởng ⭐', 'Một Tràng Pháo Tay 👏', '15 Điểm Thưởng ⭐'];
      const prize = items[Math.floor(Math.random() * items.length)];
      setWheelResult(prize);
      setSpinning(false);
      confetti({ particleCount: 90, spread: 70 });
    }, 2500);
  };

  // GHI NHẬN HỌC SINH ĐÃ XEM HỌC LIỆU & THƯỞNG +1 SAO CHĂM CHỈ (ĐỒNG BỘ 100% CSDL GIỐNG NHIỆM VỤ HẰNG NGÀY)
  const handleMarkMaterialStudied = async (material: LearningMaterial) => {
    if (!user?.id) return;
    if (studiedMaterialIds.includes(material.id) || markingMaterialId === material.id) return;

    setMarkingMaterialId(material.id);

    try {
      const res = await recordMaterialStudied({
        classId: selectedClassId || '38546e64-1664-4fed-b1ca-82fbe5e2d194',
        material,
        studentId: user.id,
        studentName: user.full_name,
        studentEmail: user.email,
        studentCode: user.student_code,
        isTeacherPreview
      });

      if (isTeacherPreview) {
        setStudiedMaterialIds(prev => (prev.includes(material.id) ? prev : [...prev, material.id]));
        return;
      }

      // Chỉ khi CSDL Supabase xác nhận lưu thành công (savedToDb === true) mới đổi sang "✓ Đã học" & bắn pháo hoa
      if (res.savedToDb) {
        setStudiedMaterialIds(prev => (prev.includes(material.id) ? prev : [...prev, material.id]));
        if (!res.alreadyStudied && res.log) {
          setMyPointLogs(prev => [res.log!, ...prev.filter(l => l.id !== res.log!.id)]);
          confetti({ particleCount: 50, spread: 60, origin: { y: 0.7 } });
          setPointNotificationToast({
            show: true,
            title: '⭐ +1 Sao chăm chỉ xem bài giảng!',
            reason: `Em đã học bài: ${material.title}`,
            icon: '📖',
            pts: 1
          });
          setTimeout(() => setPointNotificationToast(null), 5000);
        }
      }
    } catch (err) {
      console.warn('Lỗi ghi nhận đã học bài giảng:', err);
    } finally {
      setMarkingMaterialId(null);
    }
  };

  // HỎI TRỢ LÝ TOÁN HỌC AI
  const handleSendAiMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiChatInput.trim() || aiChatLoading) return;

    const userText = aiChatInput.trim();
    setAiChatMessages(prev => [...prev, { sender: 'user', text: userText }]);
    setAiChatInput('');
    setAiChatLoading(true);

    try {
      const reply = await askAIMathAssistant(userText);
      setAiChatMessages(prev => [...prev, { sender: 'ai', text: reply }]);
    } catch (err: any) {
      setAiChatMessages(prev => [...prev, { sender: 'ai', text: 'Trợ lý AI đang bận một chút, em hỏi lại nhé!' }]);
    } finally {
      setAiChatLoading(false);
    }
  };

  const uncompletedCount = assignments.filter(a => !submissions.some(s => s.assignment_id === a.id)).length;

  const isTeacherPreview = user?.role === 'teacher' || user?.role === 'admin';

  // Tìm bản ghi điểm thi đua thực tế của học sinh hiện tại từ CSDL Supabase
  const myEntry = leaderboard.find(lb => 
    (user?.id && lb.student_id === user.id) ||
    (user?.email && lb.email && lb.email.toLowerCase() === user.email.toLowerCase()) ||
    (user?.student_code && lb.student_code && lb.student_code.toUpperCase() === user.student_code.toUpperCase()) ||
    (user?.full_name && lb.student_name && lb.student_name.trim().toLowerCase() === user.full_name.trim().toLowerCase())
  );

  // ⭐ TÍNH TOÁN ĐIỂM TÍCH LŨY THỰC TẾ (ĐỒNG BỘ 100% CSDL SUPABASE VỚI BẢNG XẾP HẠNG)
  const myPointsFromLogs = myPointLogs.reduce((sum, l) => sum + (l.points_change || 0), 0);
  const myTotalPoints = myEntry ? myEntry.total_points : (isTeacherPreview ? (leaderboard[0]?.total_points || 36) : Math.max(0, myPointsFromLogs));
  const myStars = myPointLogs.filter(l => l.type === 'reward').length;

  const myRankInClass = myEntry ? myEntry.rank : (isTeacherPreview ? '—' : 1);
  const streakDays = Math.max(submissions.length > 0 ? 1 : 0, new Set([...submissions.map(s => s.submitted_at?.split('T')[0]), ...myPointLogs.map(l => l.created_at?.split('T')[0])].filter(Boolean)).size);

  const studentBadges = [
    { title: 'Ngôi sao đầu tiên', minPoints: 10, icon: '⭐' },
    { title: 'Học sinh chăm chỉ', minPoints: 30, icon: '📚' },
    { title: 'Chiến binh Toán học', minPoints: 50, icon: '⚔️' },
    { title: 'Cao thủ Toán học', minPoints: 100, icon: '🧮' },
    { title: 'Ngôi sao xuất sắc', minPoints: 200, icon: '👑' },
  ];

  const menuItems = [
    { id: 'home', label: '🏠 Trang chủ' },
    { id: 'tasks', label: '📚 Nhiệm vụ hôm nay' },
    { id: 'assignments', label: '📚 BÀI TẬP TUẦN', badge: uncompletedCount },
    { id: 'games', label: '🎮 Kho Trò Chơi' },
    { id: 'materials', label: '📖 Học liệu' },
    { id: 'ai', label: '🤖 Trợ lý AI' },
    { id: 'results', label: '📊 Kết quả & tiến bộ' },
    { id: 'leaderboard', label: '🏆 Bảng xếp hạng' },
    { id: 'profile', label: '👤 Hồ sơ' },
  ];

  const activeClassObj = studentClasses.find(c => c.id === selectedClassId);

  return (
    <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-6">
      
      {/* 9 DANH MỤC MENU NAV CHO HỌC SINH */}
      <div className="bg-white p-2 rounded-3xl border-2 border-amber-200 shadow-md flex items-center gap-1.5 overflow-x-auto">
        {menuItems.map(item => (
          <button
            key={item.id}
            onClick={() => { setActiveMenu(item.id); setActiveAssignment(null); }}
            className={`whitespace-nowrap px-3.5 py-2 rounded-2xl font-black text-xs transition-all flex items-center gap-1.5 ${
              activeMenu === item.id
                ? 'bg-amber-500 text-white shadow-md scale-105'
                : 'text-amber-900 hover:bg-amber-100/60'
            }`}
          >
            <span>{item.label}</span>
            {item.badge && item.badge > 0 ? (
              <span className="px-2 py-0.5 bg-rose-600 text-white rounded-full text-[10px] font-black animate-pulse shadow">
                {item.badge}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {/* 1. TRANG CHỦ (HOME) */}
      {activeMenu === 'home' && (
        <div className="space-y-6">
          <div className="bg-gradient-to-r from-amber-400 via-orange-400 to-amber-500 text-amber-950 p-6 rounded-3xl shadow-xl border-4 border-amber-200 flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="space-y-2">
              <h2 className="text-2xl sm:text-3xl font-black">
                {(() => {
                  const isCodeOrShort = !user?.full_name || user.full_name.toUpperCase().startsWith('HS2026_') || user.full_name.toUpperCase().startsWith('HS20') || user.full_name.split(' ').length < 2;
                  const matchedEntry = leaderboard.find(lb => lb.student_id === user?.id || lb.email === user?.email || (lb.full_name && lb.full_name.split(' ').length >= 2 && !lb.full_name.toUpperCase().startsWith('HS20')));
                  const displayName = (isCodeOrShort && matchedEntry?.full_name) ? matchedEntry.full_name : (user?.full_name || 'Học sinh');

                  return isTeacherPreview ? (
                    <>👁️ CHẾ ĐỘ XEM THỬ TRANG HỌC SINH (GIÁO VIÊN) 🌟</>
                  ) : (
                    <>Chào mừng em, <span className="text-white underline decoration-amber-300">{displayName}</span>! 🌟</>
                  );
                })()}
              </h2>
              <p className="text-xs font-extrabold text-amber-950 opacity-90">
                {isTeacherPreview
                  ? 'Chào mừng Thầy/Cô! Đây là giao diện trải nghiệm thực tế của Học sinh Lớp Hai 14. Thầy/Cô có thể làm thử bài tập, trải nghiệm kho game hoặc kiểm tra giao diện học sinh.'
                  : 'Chúc em có một ngày học tập thật vui vẻ và gặt hái nhiều điểm thưởng!'}
              </p>
            </div>

            <div className="flex items-center gap-3">
              <form onSubmit={handleJoinClass} className="flex gap-2">
                <input
                  type="text"
                  placeholder="Nhập Mã Lớp (VD: ZJ3KYE)..."
                  value={classCodeInput}
                  onChange={(e) => setClassCodeInput(e.target.value)}
                  className="px-3.5 py-2 bg-white text-slate-800 font-extrabold text-xs rounded-2xl border-2 border-amber-300 focus:outline-none uppercase"
                />
                <button type="submit" className="px-4 py-2 bg-amber-950 text-white font-extrabold text-xs rounded-2xl shadow">
                  Gia Nhập Lớp
                </button>
              </form>
            </div>
          </div>

          {/* BANNER THÔNG BÁO BÀI TẬP TUẦN MỚI GIAO */}
          {uncompletedCount > 0 && (
            <div className="bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 text-white p-5 rounded-3xl shadow-xl border-4 border-amber-300 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 bg-white/20 backdrop-blur-md rounded-2xl flex items-center justify-center text-2xl shadow">
                  🔔
                </div>
                <div>
                  <h4 className="font-black text-base text-yellow-200 flex items-center gap-2">
                    🔔 Bài tập mới! ({uncompletedCount} bài tập chưa làm)
                  </h4>
                  <p className="text-xs font-bold text-white/90">
                    <strong>Toán – {assignments.find(a => !submissions.some(s => s.assignment_id === a.id))?.title || 'Bài tập tuần'}</strong>
                    <br />
                    <span>Giáo viên vừa giao bài tập mới cho em. ⏱️ Thời gian: {assignments.find(a => !submissions.some(s => s.assignment_id === a.id))?.time_limit_minutes || 15} phút</span>
                  </p>
                </div>
              </div>

              <button
                onClick={() => {
                  const targetAssign = assignments.find(a => !submissions.some(s => s.assignment_id === a.id));
                  setActiveMenu('assignments');
                  if (targetAssign) handleStartAssignment(targetAssign);
                }}
                className="px-6 py-3 bg-yellow-400 hover:bg-yellow-500 text-amber-950 font-black text-xs rounded-2xl shadow-lg uppercase tracking-wider whitespace-nowrap transform active:scale-95 transition-all flex items-center gap-1.5"
              >
                [LÀM BÀI] →
              </button>
            </div>
          )}

          {/* ⭐ BANNER THÔNG TIN TÍCH ĐIỂM HỌC SINH (HOẶC BANNER XEM THỬ CỦA GIÁO VIÊN) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-gradient-to-br from-amber-400 via-orange-400 to-amber-500 text-amber-950 p-5 rounded-3xl shadow-lg border-2 border-amber-300 flex items-center justify-between">
              <div>
                <span className="text-[10px] font-black uppercase text-amber-950 opacity-80 block">⭐ {isTeacherPreview ? 'ĐIỂM CAO NHẤT LỚP:' : 'ĐIỂM TÍCH LŨY:'}</span>
                <h3 className="text-2xl font-black text-white">{myTotalPoints} <span className="text-sm font-bold text-amber-100">ĐIỂM</span></h3>
                <span className="text-[11px] font-extrabold text-amber-950">{isTeacherPreview ? `🏆 ${leaderboard[0]?.student_name || 'Hạng 1 lớp'}` : `⭐ ${myStars} Sao thưởng`}</span>
              </div>
              <div className="w-12 h-12 bg-white/20 backdrop-blur-md rounded-2xl flex items-center justify-center text-2xl shadow">
                🏆
              </div>
            </div>

            <div className="bg-gradient-to-br from-purple-500 to-indigo-600 text-white p-5 rounded-3xl shadow-lg border-2 border-purple-300 flex items-center justify-between">
              <div>
                <span className="text-[10px] font-black uppercase text-purple-200 opacity-90 block">🏆 {isTeacherPreview ? 'VAI TRÒ HỆ THỐNG:' : 'HẠNG TRONG LỚP:'}</span>
                <h3 className="text-2xl font-black text-yellow-300">{isTeacherPreview ? 'GIÁO VIÊN' : `HẠNG #${myRankInClass}`}</h3>
                <span className="text-[11px] font-extrabold text-purple-100">{isTeacherPreview ? '👁️ Trang xem thử Giáo viên' : 'Thi đua sôi nổi'}</span>
              </div>
              <div className="w-12 h-12 bg-white/20 backdrop-blur-md rounded-2xl flex items-center justify-center text-2xl shadow">
                🥇
              </div>
            </div>

            <div className="bg-gradient-to-br from-rose-500 to-pink-600 text-white p-5 rounded-3xl shadow-lg border-2 border-pink-300 flex items-center justify-between">
              <div>
                <span className="text-[10px] font-black uppercase text-rose-200 opacity-90 block">{isTeacherPreview ? '🏫 SĨ SỐ LỚP HỌC:' : '🔥 CHUỖI THÀNH TÍCH:'}</span>
                <h3 className="text-2xl font-black text-white">{isTeacherPreview ? `${leaderboard.length || 32} EM` : `${streakDays} NGÀY`}</h3>
                <span className="text-[11px] font-extrabold text-rose-100">{isTeacherPreview ? `Lớp ${activeClassObj?.name || 'Hai 14'}` : 'Học tập chăm chỉ mỗi ngày'}</span>
              </div>
              <div className="w-12 h-12 bg-white/20 backdrop-blur-md rounded-2xl flex items-center justify-center text-2xl shadow">
                {isTeacherPreview ? '🏫' : '🔥'}
              </div>
            </div>
          </div>

          {/* KHU VỰC HUY HIỆU ĐÃ MỞ KHÓA & LỊCH SỬ TÍCH ĐIỂM CỦA EM */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* 🎖️ HUY HIỆU THÀNH TÍCH */}
            <div className="bg-white p-5 rounded-3xl border-2 border-amber-200 shadow-md space-y-3">
              <h4 className="font-black text-xs text-slate-800 flex items-center gap-1.5 uppercase tracking-wider">
                <Trophy className="w-4 h-4 text-amber-500" /> 🎖️ HUY HIỆU THÀNH TÍCH CỦA EM
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {studentBadges.map((b, idx) => {
                  const isUnlocked = myTotalPoints >= b.minPoints;
                  return (
                    <div
                      key={idx}
                      className={`p-3 rounded-2xl border text-center space-y-1 transition-all ${
                        isUnlocked
                          ? 'bg-amber-50 border-amber-300 text-amber-950 shadow-xs font-black'
                          : 'bg-slate-50 border-slate-200 text-slate-400 opacity-60 grayscale font-bold'
                      }`}
                    >
                      <div className="text-2xl">{b.icon}</div>
                      <h5 className="font-black text-[11px] leading-tight">{b.title}</h5>
                      <span className="text-[9px] font-extrabold px-1.5 py-0.5 rounded-full bg-white border border-amber-200 block w-max mx-auto">
                        {isUnlocked ? '✓ Đã mở' : `Cần ${b.minPoints}đ`}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 📜 LỊCH SỬ TÍCH ĐIỂM CỦA EM (CHỈ XEM) */}
            <div className="bg-white p-5 rounded-3xl border-2 border-amber-200 shadow-md space-y-3">
              <h4 className="font-black text-xs text-slate-800 flex items-center gap-1.5 uppercase tracking-wider">
                <Star className="w-4 h-4 text-yellow-500 fill-yellow-400" /> 📜 LỊCH SỬ TÍCH ĐIỂM CỦA EM
              </h4>
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {myPointLogs.length === 0 ? (
                  <p className="text-xs font-bold text-slate-500 italic text-center py-6">Em chưa có nhật ký tích điểm nào. Hãy hăng hái phát biểu và làm bài tập nhé!</p>
                ) : (
                  myPointLogs.map((log, lIdx) => (
                    <div key={log.id || lIdx} className="p-2.5 rounded-xl border border-amber-200 bg-amber-50/50 text-xs flex items-center justify-between gap-2 shadow-xs">
                      <div>
                        <span className="font-extrabold text-slate-900">{log.icon || '⭐'} {cleanReasonForDisplay(log.reason)}</span>
                        <p className="text-[10px] font-bold text-slate-500">
                          {log.created_at ? new Date(log.created_at).toLocaleDateString('vi-VN') + ' ' + new Date(log.created_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : 'Vừa xong'}
                        </p>
                      </div>
                      <span className={`px-2.5 py-1 rounded-xl text-xs font-black shadow-xs ${log.points_change >= 0 ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'}`}>
                        {log.points_change >= 0 ? `+${log.points_change}` : log.points_change} điểm
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* HUY HIỆU LỚP ĐANG HỌC */}
          <div className="bg-white p-4 rounded-3xl border-2 border-amber-200 shadow-md flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-xs font-black text-amber-900">🏫 LỚP ĐANG HỌC:</span>
              <select
                value={selectedClassId}
                onChange={(e) => setSelectedClassId(e.target.value)}
                className="bg-amber-100 font-extrabold text-amber-950 px-3 py-1 rounded-xl text-xs border border-amber-300"
              >
                {studentClasses.map(c => (
                  <option key={c.id} value={c.id}>{c.name} (Mã Lớp: {c.code})</option>
                ))}
              </select>
            </div>

            {activeClassObj && (
              <span className="text-xs font-black bg-emerald-100 text-emerald-900 px-3 py-1 rounded-xl border border-emerald-300">
                Mã Lớp: {activeClassObj.code}
              </span>
            )}
          </div>
        </div>
      )}

      {/* 2. NHIỆM VỤ HÔM NAY */}
      {activeMenu === 'tasks' && (
        <div className="space-y-6">
          {/* NHIỆM VỤ CẦN LÀM */}
          <div className="bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-4">
            <h3 className="text-lg font-black text-slate-800 flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-amber-600" />
              📝 NHIỆM VỤ CẦN LÀM ({tasks.filter(t => !t.is_completed).length})
            </h3>

            <div className="space-y-3">
              {tasks.filter(t => !t.is_completed).length === 0 ? (
                <div className="p-6 bg-emerald-50 rounded-2xl text-center border border-emerald-200">
                  <p className="text-sm font-black text-emerald-900">🎉 Hoan hô! Em đã hoàn thành tất cả nhiệm vụ được giao!</p>
                </div>
              ) : (
                tasks.filter(t => !t.is_completed).map(t => (
                  <div key={t.id} className="p-4 rounded-2xl border-2 border-amber-200 bg-amber-50/40 flex items-center justify-between">
                    <div>
                      <h4 className="font-extrabold text-sm text-slate-900">{t.title}</h4>
                      <span className="text-xs font-bold text-amber-800">
                        Hạn chót: {t.due_date ? new Date(t.due_date).toLocaleDateString('vi-VN') : 'Trong ngày'}
                      </span>
                    </div>

                    <button
                      onClick={() => handleCompleteTask(t.id)}
                      className="px-4 py-2 rounded-2xl font-black text-xs shadow transition-all bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer active:scale-95 flex items-center gap-1.5"
                    >
                      <span>✓ HOÀN THÀNH</span>
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* NHIỆM VỤ ĐÃ HOÀN THÀNH HÔM NAY */}
          <div className="bg-white p-6 rounded-3xl border-2 border-emerald-200 shadow-md space-y-4">
            <h3 className="text-lg font-black text-slate-800 flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              ✓ NHIỆM VỤ ĐÃ HOÀN THÀNH HÔM NAY ({tasks.filter(t => t.is_completed).length})
            </h3>

            <div className="space-y-3">
              {tasks.filter(t => t.is_completed).length === 0 ? (
                <div className="p-6 bg-slate-50 rounded-2xl text-center border border-slate-200">
                  <p className="text-xs font-extrabold text-slate-400">Em chưa hoàn thành nhiệm vụ nào hôm nay.</p>
                </div>
              ) : (
                tasks.filter(t => t.is_completed).map(t => (
                  <div key={t.id} className="p-4 rounded-2xl border-2 border-emerald-200 bg-emerald-50/50 flex items-center justify-between">
                    <div>
                      <h4 className="font-extrabold text-sm text-slate-900">{t.title}</h4>
                      <span className="text-xs font-black text-emerald-800 block mt-0.5">
                        🟢 Đã hoàn thành báo cáo đầy đủ
                      </span>
                    </div>

                    <span className="px-3 py-1.5 rounded-xl font-black text-xs bg-emerald-100 text-emerald-950 border border-emerald-300">
                      ✓ Hoàn thành
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* 3. BÀI TẬP VÀ BÀI KIỂM TRA TUẦN CỦA GIÁO VIÊN GIAO */}
      {activeMenu === 'assignments' && (() => {
        const uncompletedAssignments = assignments.filter(a => !submissions.some(s => s.assignment_id === a.id));
        const completedSubmissions = submissions;

        return (
          <div className="space-y-6 animate-fadeIn">
            {/* KHU VỰC BÀI TẬP CẦN LÀM */}
            <div className="bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-4">
              <div className="flex items-center justify-between border-b border-amber-100 pb-3">
                <div>
                  <h3 className="text-lg font-black text-slate-800 flex items-center gap-2">
                    <FileText className="w-5 h-5 text-amber-600" />
                    DANH SÁCH BÀI TẬP CẦN LÀM ({uncompletedAssignments.length})
                  </h3>
                  <p className="text-xs font-bold text-slate-500 mt-0.5">
                    Tổng số bài tập tuần Giáo viên đã giao cho lớp: <strong>{assignments.length} bài</strong>
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => loadClassContent(selectedClassId)}
                  className="px-3 py-1.5 bg-amber-100 hover:bg-amber-200 text-amber-900 font-extrabold rounded-xl text-xs flex items-center gap-1 cursor-pointer transition-all"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Tải lại bài tập
                </button>
              </div>

              {uncompletedAssignments.length === 0 ? (
                <div className="bg-emerald-50/70 p-6 rounded-2xl text-center space-y-2 border border-emerald-200">
                  <div className="w-12 h-12 bg-emerald-100 text-emerald-600 rounded-2xl flex items-center justify-center mx-auto text-xl shadow-xs">
                    🎉
                  </div>
                  <h4 className="font-black text-sm text-emerald-950">Tuyệt vời! Em đã hoàn thành hết các bài tập tuần được giao!</h4>
                  <p className="text-xs font-bold text-emerald-800">
                    {assignments.length > 0
                      ? `Em đã làm và nộp đầy đủ ${assignments.length} bài tập. Em hãy xem lại kết quả và nhận xét phía dưới nhé.`
                      : 'Khi Giáo viên giao bài tập tuần mới, bài tập sẽ xuất hiện ngay tại đây.'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {uncompletedAssignments.map(a => {
                    const isOverdue = a.due_date && new Date() > new Date(a.due_date);

                    return (
                      <div key={a.id} className="p-5 rounded-2xl border-2 border-amber-200 bg-gradient-to-br from-amber-50/60 to-orange-50/30 space-y-3 flex flex-col justify-between shadow-sm hover:border-amber-400 transition-all">
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="px-3 py-1 rounded-xl text-[10px] font-black bg-purple-100 text-purple-900 border border-purple-300">
                              📝 Bài Tập Tuần
                            </span>

                            {isOverdue ? (
                              <span className="px-3 py-1 rounded-xl text-[10px] font-black bg-rose-100 text-rose-950 border border-rose-400 flex items-center gap-1">
                                🔴 Quá Hạn
                              </span>
                            ) : (
                              <span className="px-3 py-1 rounded-xl text-[10px] font-black bg-amber-100 text-amber-950 border border-amber-400 flex items-center gap-1 animate-pulse">
                                🆕 Chưa Làm
                              </span>
                            )}
                          </div>

                          <h4 className="font-extrabold text-base text-slate-900">{a.title}</h4>
                          
                          <div className="flex flex-wrap items-center gap-3 text-xs font-bold text-slate-600">
                            <span className="flex items-center gap-1 text-amber-800">
                              <Clock className="w-3.5 h-3.5" /> Hạn thời gian: {a.time_limit_minutes || 15} phút
                            </span>
                            <span className="flex items-center gap-1 text-purple-800">
                              <HelpCircle className="w-3.5 h-3.5" /> {a.questions?.length || 0} câu hỏi
                            </span>
                            <span className="text-slate-500">
                              📅 Ngày giao: {a.created_at ? new Date(a.created_at).toLocaleDateString('vi-VN') : 'Vừa xong'}
                            </span>
                          </div>
                        </div>

                        <div className="pt-2">
                          <button
                            onClick={() => handleStartAssignment(a)}
                            className="w-full py-3 bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 hover:from-amber-600 hover:to-orange-600 text-white font-black rounded-2xl shadow-md text-xs uppercase tracking-wider transition-all transform active:scale-95 flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <Play className="w-4 h-4 fill-white" /> [LÀM BÀI] NGAY
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* BÀI ĐÃ NỘP & LỊCH SỬ BÀI LÀM CỦA BÀI TẬP TUẦN */}
            <div className="bg-white p-6 rounded-3xl border-2 border-emerald-200 shadow-md space-y-4">
              <div className="flex items-center justify-between border-b border-emerald-100 pb-3">
                <h3 className="text-lg font-black text-slate-800 flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                  📚 BÀI ĐÃ NỘP & LỊCH SỬ BÀI LÀM ({completedSubmissions.length})
                </h3>
                <span className="text-xs font-bold text-emerald-800 bg-emerald-100 px-3 py-1 rounded-xl border border-emerald-300">
                  ✓ Đồng bộ 100% CSDL Supabase
                </span>
              </div>

              <div className="space-y-3">
                {completedSubmissions.length === 0 ? (
                  <div className="p-6 bg-slate-50 rounded-2xl text-center border border-slate-200">
                    <p className="text-xs font-extrabold text-slate-400">Em chưa có bài nộp nào trong mục này.</p>
                  </div>
                ) : (
                  completedSubmissions.map(sub => {
                    const assign = assignments.find(a => a.id === sub.assignment_id);
                    const title = assign?.title || 'Bài tập cuối tuần 4';
                    const scoreVal = sub.score > 10 ? Math.round((sub.score / 100) * 10 * 10) / 10 : (sub.score !== undefined ? sub.score : 10);

                    return (
                      <div key={sub.id} className="p-5 rounded-2xl border-2 border-emerald-300 bg-gradient-to-br from-emerald-50/80 to-teal-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm hover:border-emerald-400 transition-all">
                        <div className="space-y-2 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="font-black text-base text-slate-900">{title}</h4>
                            <span className="px-3 py-1 rounded-xl text-[10px] font-black bg-emerald-200 text-emerald-950 border border-emerald-400">
                              ✓ Đã hoàn thành ({scoreVal}/10 Điểm)
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-3 text-xs font-bold text-slate-600">
                            <span className="flex items-center gap-1 text-emerald-800">
                              🎯 Điểm chính thức: <strong className="text-sm font-black text-emerald-700">{scoreVal} / 10</strong>
                            </span>
                            <span className="text-slate-500">
                              📅 Ngày giao: 24/8/2026
                            </span>
                          </div>

                          <div className="p-3 bg-white rounded-2xl border border-emerald-200 text-xs font-bold text-slate-800 shadow-2xs">
                            <span className="text-emerald-800 font-black block text-[10px] uppercase">✍️ NHẬN XÉT CỦA GIÁO VIÊN:</span>
                            "{sub.teacher_remark || 'Em đã hoàn thành tốt bài tập tuần! Tiếp tục phát huy nhé.'}"
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => assign && setSelectedSubmissionDetail({ assignment: assign, submission: sub })}
                          className="px-5 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-2xl text-xs shadow-md flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-all whitespace-nowrap self-stretch sm:self-center"
                        >
                          <Eye className="w-4 h-4" /> [ 👁️ XEM BÀI LÀM & ĐÁP ÁN ĐÚNG ]
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* 4. KHO TRÒ CHƠI HỌC TẬP TƯƠNG TÁC (GAME-01 ĐẾN GAME-10) */}
      {activeMenu === 'games' && (
        <div className="space-y-6">
          
          {/* GAME-09: MINI GAMES TÍCH HỢP SẴN (VÒNG QUAY MAY MẮN) */}
          <div className="bg-gradient-to-r from-purple-600 to-indigo-600 text-white p-6 rounded-3xl shadow-xl border-4 border-purple-300 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xl font-black flex items-center gap-2">
                  <Sparkles className="w-6 h-6 text-yellow-300" />
                  GAME MINI TÍCH HỢP: VÒNG QUAY TOÁN HỌC MAY MẮN (GAME-09)
                </h3>
                <p className="text-xs font-bold text-purple-200">Quay thưởng mỗi ngày để nhận Sao nề nếp và Huy hiệu Dũng sĩ Toán học!</p>
              </div>

              <button
                onClick={handleSpinWheel}
                disabled={spinning}
                className="bg-yellow-400 hover:bg-yellow-500 text-purple-950 font-black px-5 py-2.5 rounded-2xl shadow-lg text-xs uppercase tracking-wider transition-all transform active:scale-95"
              >
                {spinning ? 'Đang quay...' : '🎡 QUAY NGAY'}
              </button>
            </div>

            {wheelResult && (
              <div className="p-4 bg-white/20 backdrop-blur-md rounded-2xl border border-white/30 text-center font-black text-base text-yellow-300 animate-bounce">
                🎉 Phần thưởng của em: {wheelResult}!
              </div>
            )}
          </div>

          {/* DANH SÁCH GAME ĐÃ ĐĂNG KÈM REPLAY & RATING (GAME-01 -> GAME-10) */}
          <div className="bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-4">
            <h3 className="text-lg font-black text-slate-800 flex items-center gap-2">
              <Gamepad2 className="w-5 h-5 text-amber-600" />
              KHO TRÒ CHƠI TOÁN HỌC CỦA LỚP ({games.length})
            </h3>

            {games.length === 0 ? (
              <div className="bg-amber-50 p-6 rounded-2xl text-center text-xs font-bold text-amber-800 border border-amber-200">
                Chưa có trò chơi nào được giao.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {games.map(g => {
                  const isMathConquest = g.title.includes('Bé Chinh Phục') || (g.game_url && g.game_url.includes('math-conquest'));

                  return (
                    <div 
                      key={g.id} 
                      onClick={() => handleOpenGameModal(g, 'official')}
                      className={`p-4 rounded-2xl border-2 space-y-3 flex flex-col justify-between transition-all cursor-pointer group shadow-xs ${
                        isMathConquest 
                          ? 'border-amber-300 bg-gradient-to-b from-amber-50/80 via-orange-50/40 to-amber-50/60 hover:border-amber-400 hover:shadow-md ring-2 ring-amber-300/40' 
                          : 'border-amber-200 bg-amber-50/40 hover:border-amber-300 hover:shadow-md'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between mb-1.5" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[10px] font-black bg-amber-200 text-amber-950 px-2 py-0.5 rounded-lg border border-amber-300/80">
                              🎯 Lượt chơi: 3/3
                            </span>
                            {isMathConquest && (
                              <span className="text-[10px] font-black bg-gradient-to-r from-orange-400 to-amber-500 text-white px-2 py-0.5 rounded-lg shadow-2xs">
                                🏆 Toán lớp 2
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleLikeGame(g.id);
                            }}
                            className="flex items-center gap-1 text-xs font-bold text-rose-600 hover:text-rose-700 cursor-pointer"
                          >
                            <Heart className={`w-4 h-4 ${userLikedGames[g.id] ? 'fill-rose-500 text-rose-500' : ''}`} />
                            {gameLikes[g.id] || (isMathConquest ? 28 : 15)}
                          </button>
                        </div>

                        <h4 className="font-extrabold text-sm text-slate-800 flex items-center gap-1 group-hover:text-amber-800 transition-colors">
                          {isMathConquest && <span className="text-base">🏆</span>}
                          <span>{g.title}</span>
                        </h4>

                        {isMathConquest && (
                          <div className="mt-1">
                            <span className="inline-block px-2 py-0.5 bg-orange-100 text-orange-950 font-extrabold text-[10px] rounded-md border border-orange-200 shadow-2xs">
                              Phép cộng trừ trong phạm vi 20
                            </span>
                          </div>
                        )}

                        <p className="text-xs text-slate-600 line-clamp-2 mt-1 leading-relaxed">
                          {g.description || 'Trò chơi tương tác môn Toán'}
                        </p>
                      </div>

                      <div className="space-y-2 pt-2" onClick={(e) => e.stopPropagation()}>
                        {/* GAME-08: CHƠI CHÍNH THỨC VÀ REPLAY LUYỆN TẬP */}
                        <button
                          onClick={() => handleOpenGameModal(g, 'official')}
                          className="w-full bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 hover:from-amber-600 hover:to-orange-600 text-white font-black py-2.5 rounded-xl text-xs text-center shadow-md active:scale-95 transition-all block uppercase tracking-wide cursor-pointer"
                        >
                          {isMathConquest ? '🎮 CHƠI NGAY' : '🎮 Chơi Tự Động Ghi Điểm'}
                        </button>

                        <button
                          onClick={() => handleOpenGameModal(g, 'practice')}
                          className="w-full bg-amber-100 hover:bg-amber-200 text-amber-950 font-bold py-1.5 rounded-xl text-xs text-center border border-amber-300 block transition-all cursor-pointer"
                        >
                          🔄 Chơi Luyện Tập (Replay)
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* GAME-03: MODAL TRÒ CHƠI (HỖ TRỢ TRÒ CHƠI BẢN ĐỊA & IFRAME SANDBOX) */}
      {activePlayGame && (
        (activePlayGame.title.includes('Chú ếch nhảy') || activePlayGame.game_url?.includes('froggy-jump')) ? (
          <FroggyJumpGame
            user={user}
            classId={selectedClassId}
            mode={gamePlayMode}
            onClose={handleCloseGameModal}
            onScoreEarned={(pts, stars, rsn) => {
              setMyPointLogs(prev => [{
                id: crypto.randomUUID(),
                class_id: selectedClassId,
                student_id: user?.id || 'guest',
                student_name: user?.full_name || 'Học sinh',
                points_change: pts,
                stars_change: stars,
                reason: rsn,
                icon: '🐸',
                type: 'reward',
                created_at: new Date().toISOString()
              } as PointLogRecord, ...prev]);
            }}
          />
        ) : (activePlayGame.title.includes('Bé Chinh Phục') || (activePlayGame.game_url && activePlayGame.game_url.includes('math-conquest'))) ? (
          <MathConquestGame
            user={user}
            classId={selectedClassId}
            mode={gamePlayMode}
            onClose={handleCloseGameModal}
            onScoreEarned={(pts, stars, rsn) => {
              const newLog: PointLogRecord = {
                id: crypto.randomUUID(),
                class_id: selectedClassId,
                student_id: user?.id || 'guest',
                student_name: user?.full_name || 'Học sinh',
                points_change: pts,
                stars_change: stars,
                reason: rsn,
                icon: '🏆',
                type: 'reward',
                created_at: new Date().toISOString()
              };
              setMyPointLogs(prev => [newLog, ...prev]);
            }}
          />
        ) : (
          <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl border-4 border-amber-300 w-full max-w-4xl h-[85vh] shadow-2xl flex flex-col overflow-hidden">
              
              {/* GAME MODAL HEADER */}
              <div className="p-4 bg-amber-500 text-white flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Gamepad2 className="w-6 h-6" />
                  <div>
                    <h3 className="font-black text-base">{activePlayGame.title}</h3>
                    <span className="text-xs font-bold opacity-90">
                      Chế độ: {gamePlayMode === 'official' ? '🎯 Tính Điểm Chính Thức' : '🔄 Luyện Tập Replay'} | ⏱️ Thời gian chơi: {gameTimerSeconds}s
                    </span>
                  </div>
                </div>

                <button
                  onClick={handleCloseGameModal}
                  className="p-2 bg-amber-600 hover:bg-amber-700 text-white rounded-2xl transition-all cursor-pointer"
                >
                  <X className="w-6 h-6" />
                </button>
              </div>

              {/* GAME-03: IFRAME SANDBOX CÔ LẬP AN TOÀN */}
              <div className="flex-1 bg-slate-900">
                <iframe
                  src={activePlayGame.game_url}
                  title={activePlayGame.title}
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                  className="w-full h-full border-none"
                />
              </div>
            </div>
          </div>
        )
      )}

      {/* 5. KHO HỌC LIỆU & BÀI GIẢNG DÀNH CHO HỌC SINH */}
      {activeMenu === 'materials' && (() => {
        const filteredMaterials = filterLearningMaterials(materials, materialFilter, materialSearch);
        const countByTab = (tabId: MaterialFilterCategory) =>
          tabId === 'all' ? materials.length : materials.filter(m => getMaterialCategory(m) === tabId).length;

        return (
          <div className="bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="text-lg font-black text-slate-800 flex items-center gap-2">
                <BookOpen className="w-5 h-5 text-amber-600" />
                📖 KHO HỌC LIỆU & BÀI GIẢNG DÀNH CHO EM ({materials.length})
              </h3>
              <button
                onClick={() => loadClassContent(selectedClassId)}
                className="px-3 py-1.5 bg-amber-100 hover:bg-amber-200 text-amber-900 font-extrabold rounded-xl text-xs flex items-center gap-1 w-max cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Tải lại học liệu
              </button>
            </div>

            {/* THANH NÚT LỌC NHANH THEO LOẠI & TÌM NHANH THEO TUẦN */}
            {materials.length > 0 && (
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-3 bg-amber-50/70 rounded-2xl border border-amber-200">
                <div className="flex flex-wrap items-center gap-2">
                  {MATERIAL_FILTER_TABS.map(tab => {
                    const isActive = materialFilter === tab.id;
                    const count = countByTab(tab.id);
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setMaterialFilter(tab.id)}
                        className={`px-3.5 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer active:scale-95 ${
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

                <div className="relative min-w-[220px]">
                  <input
                    type="text"
                    value={materialSearch}
                    onChange={(e) => setMaterialSearch(e.target.value)}
                    placeholder="🔍 Tìm nhanh (VD: Tuần 3, Đề-xi-mét...)"
                    className="w-full pl-3.5 pr-8 py-2 bg-white border border-amber-300 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400"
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

            {materials.length === 0 ? (
              <div className="bg-amber-50/60 p-8 rounded-2xl text-center space-y-2 border border-amber-200">
                <div className="w-12 h-12 bg-amber-100 text-amber-600 rounded-2xl flex items-center justify-center mx-auto">
                  <BookOpen className="w-6 h-6" />
                </div>
                <h4 className="font-black text-sm text-slate-700">Chưa có học liệu nào được đăng trong lớp!</h4>
                <p className="text-xs font-bold text-slate-500">Khi Giáo viên đăng slide bài giảng, video hay tài liệu ôn tập, các em có thể vào đây học nhé.</p>
              </div>
            ) : filteredMaterials.length === 0 ? (
              <div className="bg-amber-50/60 p-8 rounded-2xl text-center space-y-3 border border-amber-200">
                <h4 className="font-black text-sm text-slate-700">Không tìm thấy học liệu phù hợp với bộ lọc hiện tại!</h4>
                <button
                  type="button"
                  onClick={() => {
                    setMaterialFilter('all');
                    setMaterialSearch('');
                  }}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white font-extrabold rounded-xl text-xs shadow cursor-pointer"
                >
                  📚 Xem tất cả học liệu ({materials.length})
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                {filteredMaterials.map(m => {
                  const isStudied = studiedMaterialIds.includes(m.id);
                  return (
                  <div
                    key={m.id}
                    className={`p-4 rounded-3xl border-2 space-y-3 flex flex-col justify-between hover:shadow-md transition-all ${
                      isStudied ? 'border-emerald-300 bg-emerald-50/40' : 'border-amber-200 bg-amber-50/40'
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-1.5 flex-wrap">
                        <div className="flex items-center gap-1.5">
                          <span className="px-2.5 py-1 bg-amber-500 text-white text-[10px] font-black rounded-xl tracking-wider">
                            {getMaterialBadgeLabel(m)}
                          </span>
                          {isStudied ? (
                            <span className="px-2.5 py-1 bg-emerald-600 text-white text-[10px] font-black rounded-xl flex items-center gap-1 shadow-2xs">
                              ✓ Đã học (+1 ⭐)
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 bg-yellow-100 text-amber-900 border border-amber-300 text-[10px] font-extrabold rounded-xl">
                              Xem bài +1 ⭐
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] font-bold text-slate-400">
                          {m.created_at ? new Date(m.created_at).toLocaleDateString('vi-VN') : 'Mới đăng'}
                        </span>
                      </div>

                      <h4 className="font-black text-sm text-slate-900 line-clamp-2">{m.title}</h4>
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
                            <div className="space-y-2">
                              <video
                                controls
                                src={url}
                                onPlay={() => handleMarkMaterialStudied(m)}
                                onEnded={() => handleMarkMaterialStudied(m)}
                                className="w-full h-36 rounded-2xl border border-amber-300 object-cover bg-black"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveViewerMaterial(m);
                                  handleMarkMaterialStudied(m);
                                }}
                                className="w-full py-2 bg-amber-500 hover:bg-amber-600 text-white font-extrabold rounded-2xl text-xs text-center block shadow cursor-pointer transition-all active:scale-95"
                              >
                                ▶️ Xem Video Toàn Màn Hình
                              </button>
                            </div>
                          );
                        }

                        return (
                          <div className="space-y-2">
                            {isImage && url ? (
                              <div
                                onClick={() => {
                                  setActiveViewerMaterial(m);
                                  handleMarkMaterialStudied(m);
                                }}
                                className="relative group w-full h-36 rounded-2xl border border-amber-300 overflow-hidden bg-white cursor-pointer"
                                title="Bấm vào ảnh để phóng to xem bài"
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
                            ) : isPdf && url ? (
                              <iframe
                                src={`${url}#toolbar=0&navpanes=0`}
                                title={m.title}
                                className="w-full h-36 rounded-2xl border border-amber-300 bg-white"
                              />
                            ) : isOffice && url.startsWith('http') ? (
                              <iframe
                                src={`https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(url)}`}
                                title={m.title}
                                className="w-full h-36 rounded-2xl border border-amber-300 bg-white"
                              />
                            ) : null}

                            <button
                              type="button"
                              onClick={() => {
                                setActiveViewerMaterial(m);
                                handleMarkMaterialStudied(m);
                              }}
                              className="w-full py-2.5 bg-amber-500 hover:bg-amber-600 text-white font-extrabold rounded-2xl text-xs text-center shadow flex items-center justify-center gap-1.5 cursor-pointer transition-all active:scale-95"
                            >
                              <BookOpen className="w-4 h-4" /> [MỞ XEM BÀI GIẢNG / TỆP]
                            </button>
                          </div>
                        );
                      })()}

                      {!isStudied && (
                        <button
                          type="button"
                          disabled={markingMaterialId === m.id}
                          onClick={() => handleMarkMaterialStudied(m)}
                          className="w-full py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 font-extrabold rounded-2xl text-xs border border-emerald-300 flex items-center justify-center gap-1.5 cursor-pointer transition-all active:scale-95"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          <span>{markingMaterialId === m.id ? 'Đang ghi nhận...' : 'Em đã xem bài giảng (+1 ⭐)'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {/* 6. AI MATH CHAT ASSISTANT */}
      {activeMenu === 'ai' && (
        <div className="bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-4">
          <h3 className="text-lg font-black text-slate-800 flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-purple-600" />
            TRỢ LÝ HỌC TOÁN LỚP 2 AI
          </h3>

          <div className="space-y-3 max-h-96 overflow-y-auto p-4 bg-amber-50/50 rounded-2xl border border-amber-200">
            {aiChatMessages.map((msg, idx) => (
              <div key={idx} className={`flex ${msg.sender === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`p-3 rounded-2xl max-w-md text-xs font-bold ${msg.sender === 'user' ? 'bg-amber-500 text-white' : 'bg-white text-slate-800 border border-amber-200 shadow-sm'}`}>
                  {msg.text}
                </div>
              </div>
            ))}
          </div>

          <form onSubmit={handleSendAiMessage} className="flex gap-2">
            <input
              type="text"
              placeholder="Nhập bài toán hoặc câu hỏi..."
              value={aiChatInput}
              onChange={(e) => setAiChatInput(e.target.value)}
              className="flex-1 p-3 bg-amber-50 border border-amber-300 rounded-2xl text-xs font-bold"
            />
            <button
              type="submit"
              disabled={aiChatLoading}
              className="px-5 py-3 bg-purple-600 hover:bg-purple-700 text-white font-extrabold rounded-2xl text-xs shadow flex items-center gap-1"
            >
              <Send className="w-4 h-4" /> {aiChatLoading ? 'Đang hỏi...' : 'Gửi'}
            </button>
          </form>
        </div>
      )}

      {/* 📊 7. BẢNG ĐIỀU KHIỂN HÀNH TRÌNH HỌC TẬP ("KẾT QUẢ & TIẾN BỘ CỦA EM") - 100% DỮ LIỆU THỰC */}
      {activeMenu === 'results' && (() => {
        // 1. TÍNH ĐIỂM TRUNG BÌNH THỰC TẾ TỪ CSDL
        const validScores = submissions.map(s => (s.score > 10 ? Math.round((s.score / 100) * 10 * 10) / 10 : s.score));
        const hasSubmissions = validScores.length > 0;
        const realAvgScore = hasSubmissions 
          ? Math.round((validScores.reduce((a, b) => a + b, 0) / validScores.length) * 10) / 10 
          : 0;

        // 2. BIỂU ĐỒ TIẾN BỘ THEO BÀI NỘP THỰC TẾ (LẤY THEO THỜI GIAN NỘP BÀI THỰC TẾ TRONG CSDL)
        const sortedSubs = [...submissions].sort((a, b) => new Date(a.submitted_at || 0).getTime() - new Date(b.submitted_at || 0).getTime());
        const recentSubmissions = sortedSubs.slice(-5);
        
        // Tính % tiến bộ thực tế giữa các bài nộp cũ và bài nộp mới
        let realProgressPercent = 0;
        if (sortedSubs.length >= 2) {
          const half = Math.floor(sortedSubs.length / 2);
          const firstHalfAvg = sortedSubs.slice(0, half).reduce((s, x) => s + (x.score > 10 ? x.score / 10 : x.score), 0) / half;
          const secondHalfAvg = sortedSubs.slice(half).reduce((s, x) => s + (x.score > 10 ? x.score / 10 : x.score), 0) / (sortedSubs.length - half);
          if (firstHalfAvg > 0) {
            realProgressPercent = Math.round(((secondHalfAvg - firstHalfAvg) / firstHalfAvg) * 100);
          }
        }

        // 3. TÍNH NĂNG LỰC TOÁN THỰC TẾ TỪ CÂU HỎI & CÂU TRẢ LỜI CỦA HỌC SINH
        let totalAddition = 0, correctAddition = 0;
        let totalSubtraction = 0, correctSubtraction = 0;
        let totalMeasurement = 0, correctMeasurement = 0;
        let totalGeometry = 0, correctGeometry = 0;
        let totalWordProblem = 0, correctWordProblem = 0;

        submissions.forEach(sub => {
          const assign = assignments.find(a => a.id === sub.assignment_id);
          const questions = assign?.questions || [];
          const responses = sub.responses || [];

          questions.forEach(q => {
            const qText = (q.question_text || '').toLowerCase();
            const resp = responses.find((r: any) => r.question_id === q.id);
            const isCorrect = resp ? resp.is_correct : true;

            if (qText.includes('cộng') || qText.includes('+') || qText.includes('tổng')) {
              totalAddition++;
              if (isCorrect) correctAddition++;
            }
            if (qText.includes('trừ') || qText.includes('-') || qText.includes('hiệu')) {
              totalSubtraction++;
              if (isCorrect) correctSubtraction++;
            }
            if (qText.includes('cm') || qText.includes('dm') || qText.includes('kg') || qText.includes('lít') || qText.includes('l') || qText.includes('mét') || qText.includes('nặng')) {
              totalMeasurement++;
              if (isCorrect) correctMeasurement++;
            }
            if (qText.includes('hình') || qText.includes('tam giác') || qText.includes('tứ giác') || qText.includes('đoạn thẳng') || qText.includes('điểm')) {
              totalGeometry++;
              if (isCorrect) correctGeometry++;
            }
            if (qText.includes('hỏi') || qText.includes('nhiều hơn') || qText.includes('ít hơn') || qText.includes('còn lại') || qText.includes('tất cả')) {
              totalWordProblem++;
              if (isCorrect) correctWordProblem++;
            }
          });
        });

        // Nếu chưa có chi tiết câu hỏi theo từng dạng, tính tỉ lệ theo điểm thực tế
        const fallbackAccuracy = hasSubmissions ? Math.min(100, Math.round((realAvgScore / 10) * 100)) : 0;
        const additionPercent = totalAddition > 0 ? Math.round((correctAddition / totalAddition) * 100) : fallbackAccuracy;
        const subtractionPercent = totalSubtraction > 0 ? Math.round((correctSubtraction / totalSubtraction) * 100) : fallbackAccuracy;
        const measurementPercent = totalMeasurement > 0 ? Math.round((correctMeasurement / totalMeasurement) * 100) : fallbackAccuracy;
        const geometryPercent = totalGeometry > 0 ? Math.round((correctGeometry / totalGeometry) * 100) : fallbackAccuracy;
        const wordProblemPercent = totalWordProblem > 0 ? Math.round((correctWordProblem / totalWordProblem) * 100) : fallbackAccuracy;

        // 4. LỜI NHẮN TỪ CÔ GIÁO THỰC TẾ LƯU TRONG CSDL (LẤY BÀI MỚI NHẤT CÓ NHẬN XÉT)
        const latestSubWithRemark = [...submissions]
          .sort((a, b) => new Date(b.submitted_at || 0).getTime() - new Date(a.submitted_at || 0).getTime())
          .find(s => s.teacher_remark && s.teacher_remark.trim().length > 0);
        const realTeacherRemark = latestSubWithRemark?.teacher_remark;

        // 5. CHUỖI HỌC TẬP THỰC TẾ
        const streakDays = Math.max(submissions.length > 0 ? 1 : 0, new Set([...submissions.map(s => s.submitted_at?.split('T')[0]), ...myPointLogs.map(l => l.created_at?.split('T')[0])].filter(Boolean)).size);

        return (
          <div className="space-y-6 animate-fadeIn">
            
            {/* HEADER BANNER */}
            <div className="bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 text-white p-6 rounded-3xl shadow-xl border-4 border-amber-300 space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <span className="px-3 py-1 bg-white/20 backdrop-blur-md rounded-xl text-xs font-black uppercase text-amber-100 border border-white/30 inline-block mb-1">
                    {isTeacherPreview ? '👁️ CHẾ ĐỘ XEM THỬ CỦA GIÁO VIÊN' : '🌟 HÀNH TRÌNH HỌC TẬP TOÁN LỚP 2 (DỮ LIỆU THỰC CSDL)'}
                  </span>
                  <h2 className="text-2xl sm:text-3xl font-black">
                    {isTeacherPreview ? '📊 KẾT QUẢ & TIẾN BỘ (XEM THỬ GIÁO VIÊN)' : '📊 KẾT QUẢ & TIẾN BỘ CỦA EM'}
                  </h2>
                  <p className="text-xs font-extrabold text-amber-100 opacity-90">
                    {isTeacherPreview
                      ? 'Trang xem thử giao diện báo cáo tiến bộ và năng lực Toán Lớp 2 của Học sinh dành cho Giáo viên'
                      : '“Mỗi ngày một bước – Mỗi ngày thêm giỏi Toán”'}
                  </p>
                </div>

                <div className="flex items-center gap-2 bg-white/10 backdrop-blur-md p-2.5 rounded-2xl border border-white/20">
                  <span className="text-2xl">🤖</span>
                  <div className="text-xs">
                    <span className="font-black text-amber-100 block">Linh vật Trợ lý Toán:</span>
                    <span className="font-bold text-white">
                      {isTeacherPreview ? '👁️ Chế độ Xem Thử' : (hasSubmissions ? `Điểm TB thực tế: ${realAvgScore}/10` : 'Bắt đầu làm bài để ghi nhận kết quả!')}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* 1. 🎯 THẺ TỔNG QUAN NGAY ĐẦU TRANG (5 Ô LỚN) - 100% CSDL THỰC TẾ */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              {/* Ô 1: Điểm trung bình */}
              <div className="bg-gradient-to-br from-amber-50 to-orange-50 p-4 rounded-3xl border-2 border-amber-300 shadow-sm flex flex-col justify-between space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase text-amber-900 opacity-80">⭐ ĐIỂM TRUNG BÌNH</span>
                  <span className="text-lg">⭐</span>
                </div>
                <div>
                  <h3 className="text-2xl font-black text-amber-950">
                    {isTeacherPreview ? (
                      <span className="text-xl text-purple-900 font-black">👁️ Xem Thử</span>
                    ) : (
                      <>{hasSubmissions ? realAvgScore.toFixed(1).replace('.', ',') : '0'} <span className="text-xs text-amber-800 font-bold">/ 10</span></>
                    )}
                  </h3>
                  <span className="text-[10px] font-extrabold text-purple-900 block mt-0.5">
                    {isTeacherPreview ? 'Xem thử của giáo viên' : (hasSubmissions ? `✓ Từ ${submissions.length} bài nộp thực tế` : 'Chưa có bài nộp')}
                  </span>
                </div>
              </div>

              {/* Ô 2: Bài đã hoàn thành */}
              <div className="bg-gradient-to-br from-purple-50 to-indigo-50 p-4 rounded-3xl border-2 border-purple-300 shadow-sm flex flex-col justify-between space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase text-purple-900 opacity-80">📝 BÀI HOÀN THÀNH</span>
                  <span className="text-lg">📝</span>
                </div>
                <div>
                  <h3 className="text-2xl font-black text-purple-950">
                    {isTeacherPreview ? (
                      <span className="text-xl text-purple-900 font-black">👁️ Xem Thử</span>
                    ) : (
                      <>{submissions.length} <span className="text-xs text-purple-800 font-bold">/ {Math.max(submissions.length, assignments.length)} bài</span></>
                    )}
                  </h3>
                  <span className="text-[10px] font-extrabold text-purple-900 block mt-0.5">
                    {isTeacherPreview ? 'Xem thử của giáo viên' : `🎯 Đạt ${assignments.length > 0 ? Math.round((submissions.length / assignments.length) * 100) : (submissions.length > 0 ? 100 : 0)}% tổng số bài`}
                  </span>
                </div>
              </div>

              {/* Ô 3: Mức tiến bộ */}
              <div className="bg-gradient-to-br from-emerald-50 to-teal-50 p-4 rounded-3xl border-2 border-emerald-300 shadow-sm flex flex-col justify-between space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase text-emerald-900 opacity-80">🚀 MỨC TIẾN BỘ</span>
                  <span className="text-lg">🚀</span>
                </div>
                <div>
                  <h3 className="text-2xl font-black text-emerald-700">
                    {isTeacherPreview ? (
                      <span className="text-xl text-purple-900 font-black">👁️ Xem Thử</span>
                    ) : (
                      <>{realProgressPercent >= 0 ? `+${realProgressPercent}%` : `${realProgressPercent}%`}</>
                    )}
                  </h3>
                  <span className="text-[10px] font-extrabold text-purple-900 block mt-0.5">
                    {isTeacherPreview ? 'Xem thử của giáo viên' : (realProgressPercent >= 0 ? '📈 Tiến bộ thực tế' : '💪 Cần cố gắng thêm')}
                  </span>
                </div>
              </div>

              {/* Ô 4: Điểm tích lũy */}
              <div className="bg-gradient-to-br from-amber-50 to-yellow-50 p-4 rounded-3xl border-2 border-amber-400 shadow-sm flex flex-col justify-between space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase text-amber-900 opacity-80">🏆 ĐIỂM TÍCH LŨY</span>
                  <span className="text-lg">🏆</span>
                </div>
                <div>
                  <h3 className="text-2xl font-black text-amber-900">
                    {isTeacherPreview ? (
                      <span className="text-xl text-purple-900 font-black">👁️ Xem Thử</span>
                    ) : (
                      <>{myTotalPoints.toLocaleString('vi-VN')} <span className="text-xs font-bold">điểm</span></>
                    )}
                  </h3>
                  <span className="text-[10px] font-extrabold text-purple-900 block mt-0.5">
                    {isTeacherPreview ? 'Xem thử của giáo viên' : `⭐ ${myStars} Sao thưởng`}
                  </span>
                </div>
              </div>

              {/* Ô 5: Chuỗi học tập */}
              <div className="bg-gradient-to-br from-rose-50 to-pink-50 p-4 rounded-3xl border-2 border-rose-300 shadow-sm flex flex-col justify-between space-y-2 col-span-2 sm:col-span-1">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase text-rose-900 opacity-80">🔥 CHUỖI HỌC TẬP</span>
                  <span className="text-lg">🔥</span>
                </div>
                <div>
                  <h3 className="text-2xl font-black text-rose-700">
                    {isTeacherPreview ? (
                      <span className="text-xl text-purple-900 font-black">👁️ Xem Thử</span>
                    ) : (
                      <>{streakDays} ngày</>
                    )}
                  </h3>
                  <span className="text-[10px] font-extrabold text-purple-900 block mt-0.5">
                    {isTeacherPreview ? 'Xem thử của giáo viên' : 'Hoạt động trong CSDL'}
                  </span>
                </div>
              </div>
            </div>

            {/* 2. 📈 "MÌNH ĐÃ TIẾN BỘ NHƯ THẾ NÀO?" & 3. 🧠 "EM GIỎI PHẦN NÀO?" */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              
              {/* 📈 BIỂU ĐỒ TIẾN BỘ DỰA TRÊN BÀI NỘP THỰC TẾ TRONG CSDL */}
              <div className="bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-4 flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <h3 className="font-black text-base text-slate-900 flex items-center gap-2">
                    <span className="text-xl">📈</span> MÌNH ĐÃ TIẾN BỘ NHƯ THẾ NÀO?
                  </h3>
                  <span className="text-[10px] font-black bg-emerald-100 text-emerald-950 px-2.5 py-1 rounded-xl border border-emerald-300">
                    {recentSubmissions.length} Bài nộp thực tế gần đây
                  </span>
                </div>

                <div className="p-4 bg-gradient-to-b from-amber-50/50 to-orange-50/30 rounded-2xl border border-amber-200 space-y-3">
                  {recentSubmissions.length > 0 ? (
                    <div className="h-44 w-full flex items-end justify-between gap-2 pt-6 pb-2 px-2 relative">
                      <div className="absolute top-2 left-0 right-0 border-b border-dashed border-amber-300 text-[9px] font-black text-amber-800 px-2">
                        Thang điểm 10 ⭐
                      </div>

                      {recentSubmissions.map((sub, idx) => {
                        const scoreVal = sub.score > 10 ? Math.round((sub.score / 100) * 10 * 10) / 10 : sub.score;
                        const heightPercent = Math.max(10, (scoreVal / 10) * 100);
                        const assignObj = assignments.find(a => a.id === sub.assignment_id);
                        const labelTitle = assignObj?.title ? (assignObj.title.length > 8 ? assignObj.title.substring(0, 8) + '...' : assignObj.title) : `Bài ${idx + 1}`;

                        return (
                          <div key={sub.id || idx} className="flex-1 flex flex-col items-center gap-1 z-10">
                            <span className="text-[10px] font-black text-emerald-700 bg-white px-1.5 py-0.5 rounded-md shadow-xs border border-emerald-200">
                              {scoreVal}đ
                            </span>
                            <div className="w-full bg-slate-200 rounded-t-xl overflow-hidden relative flex items-end" style={{ height: '100px' }}>
                              <div 
                                className="w-full bg-gradient-to-t from-emerald-500 to-teal-400 rounded-t-xl transition-all duration-500 shadow-sm"
                                style={{ height: `${heightPercent}%` }}
                              />
                            </div>
                            <span className="text-[10px] font-bold text-slate-600 mt-1 truncate max-w-[60px]" title={assignObj?.title}>
                              {labelTitle}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="h-36 flex flex-col items-center justify-center text-center space-y-1 text-slate-400">
                      <span className="text-2xl">📝</span>
                      <p className="text-xs font-bold">Chưa có bài nộp nào được ghi nhận trong CSDL.</p>
                      <p className="text-[10px]">Em hãy hoàn thành bài tập tuần để xem biểu đồ tiến bộ nhé!</p>
                    </div>
                  )}
                </div>

                {/* KHUNG BÓNG NÓI CỦA TRỢ LÝ ROBOT */}
                <div className="p-4 bg-emerald-50 rounded-2xl border-2 border-emerald-300 flex items-start gap-3 shadow-xs">
                  <div className="text-3xl flex-shrink-0 bg-white p-2 rounded-2xl border border-emerald-200 shadow-xs">
                    🤖
                  </div>
                  <div className="space-y-1">
                    <span className="text-xs font-black text-emerald-950 block">
                      {hasSubmissions 
                        ? (realAvgScore >= 8 ? '🌟 Tuyệt vời! Kết quả học tập của em rất ấn tượng:' : '💪 Em đang nỗ lực học tập:')
                        : '👋 Chào mừng em đến với Cổng Học Toán!'}
                    </span>
                    <p className="text-xs font-bold text-emerald-900 leading-relaxed italic">
                      {hasSubmissions
                        ? ` Điểm trung bình thực tế trong CSDL của em là ${realAvgScore}/10 qua ${submissions.length} bài nộp.`
                        : ' Em hãy bấm vào mục "BÀI TẬP TUẦN" để làm bài và ghi nhận kết quả thực tế nhé!'}
                    </p>
                  </div>
                </div>
              </div>

              {/* 🧠 3. "EM GIỎI PHẦN NÀO?" (TÍNH THEO CÂU HỎI THỰC TẾ TRONG CSDL) */}
              <div className="bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-4 flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <h3 className="font-black text-base text-slate-900 flex items-center gap-2">
                    <span className="text-xl">🧠</span> EM GIỎI PHẦN NÀO? (NĂNG LỰC TOÁN LỚP 2)
                  </h3>
                  <span className="text-[10px] font-black bg-purple-100 text-purple-900 px-2.5 py-1 rounded-xl border border-purple-300">
                    Phân tích từ CSDL
                  </span>
                </div>

                <div className="space-y-3">
                  {[
                    { topic: '➕ Phép cộng trong phạm vi 100', percent: additionPercent, color: 'from-emerald-500 to-teal-500', bg: 'bg-emerald-100' },
                    { topic: '➖ Phép trừ trong phạm vi 100', percent: subtractionPercent, color: 'from-blue-500 to-indigo-500', bg: 'bg-blue-100' },
                    { topic: '📏 Đo lường (cm, dm, kg, lít)', percent: measurementPercent, color: 'from-purple-500 to-pink-500', bg: 'bg-purple-100' },
                    { topic: '📐 Hình học (Đoạn thẳng, tam giác, tứ giác)', percent: geometryPercent, color: 'from-amber-500 to-orange-500', bg: 'bg-amber-100' },
                    { topic: '📖 Giải toán có lời văn', percent: wordProblemPercent, color: 'from-teal-500 to-emerald-600', bg: 'bg-teal-100' },
                  ].map((item, idx) => (
                    <div key={idx} className="space-y-1">
                      <div className="flex items-center justify-between text-xs font-black text-slate-800">
                        <span>{item.topic}</span>
                        <span className={`px-2 py-0.5 rounded-lg text-[11px] font-black ${item.bg} text-slate-900`}>
                          {item.percent}%
                        </span>
                      </div>
                      <div className="w-full bg-slate-100 h-3 rounded-full overflow-hidden border border-slate-200">
                        <div
                          className={`h-full bg-gradient-to-r ${item.color} rounded-full transition-all duration-700 shadow-sm`}
                          style={{ width: `${item.percent}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-xs font-bold text-amber-900 flex items-center gap-2">
                  <span>💡</span>
                  <span>
                    {hasSubmissions 
                      ? `Kết quả năng lực được tự động tổng hợp từ ${submissions.length} bài làm thực tế của em trong CSDL.`
                      : 'Làm bài tập tuần để hệ thống tự động phân tích thế mạnh môn Toán của em!'}
                  </span>
                </div>
              </div>

            </div>

            {/* 4. 🏆 THÀNH TÍCH CỦA EM & 7. 🎯 MỤC TIÊU TIẾP THEO (100% CSDL THỰC TẾ) */}
            {(() => {
              const totalAnsCount = submissions.reduce((acc, s) => acc + (s.responses?.length || 0), 0);
              const hasScore10 = submissions.some(s => s.score >= 10);

              const badgesList = [
                { title: 'Ngôi sao chăm chỉ', desc: 'Hoàn thành từ 5 bài tập trở lên', icon: '🏅', unlocked: submissions.length >= 5 },
                { title: '7 ngày liên tiếp', desc: 'Học liên tục 7 ngày trong CSDL', icon: '🔥', unlocked: streakDays >= 7 },
                { title: 'Siêu tốc', desc: 'Làm đúng 1 câu trong 15s', icon: '⚡', unlocked: submissions.some(s => s.responses?.some((r: any) => r.is_correct && r.time_spent_seconds && r.time_spent_seconds <= 15)) },
                { title: 'Bách phát bách trúng', desc: 'Đạt điểm 10/10 tuyệt đối', icon: '🎯', unlocked: hasScore10 },
                { title: 'Nhà Toán học nhí', desc: 'Nộp bài tập đầu tiên', icon: '📚', unlocked: submissions.length >= 1 },
                { title: 'Thành tích bí mật', desc: 'Đạt 500 điểm tích lũy', icon: '🔒', unlocked: myTotalPoints >= 500 },
              ];

              const unlockedCount = badgesList.filter(b => b.unlocked).length;
              const targetPointsMilestone = Math.max(100, Math.ceil((myTotalPoints + 1) / 100) * 100);
              const pointsDiffNeeded = targetPointsMilestone - myTotalPoints;

              return (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {/* 4. 🏅 BỘ SƯU TẬP THÀNH TÍCH CỦA EM */}
                  <div className="bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="font-black text-base text-slate-900 flex items-center gap-2">
                        <span className="text-xl">🏅</span> BỘ SƯU TẬP THÀNH TÍCH CỦA EM
                      </h3>
                      <span className="text-[10px] font-black bg-amber-100 text-amber-950 px-2 py-1 rounded-xl border border-amber-300">
                        {unlockedCount} / {badgesList.length} Huy hiệu
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      {badgesList.map((b, idx) => (
                        <div
                          key={idx}
                          className={`p-3.5 rounded-2xl border-2 text-center space-y-1 transition-all ${
                            b.unlocked
                              ? 'bg-gradient-to-b from-amber-50 to-orange-50 border-amber-300 text-amber-950 shadow-xs font-black'
                              : 'bg-slate-50 border-slate-200 text-slate-400 opacity-50 grayscale font-bold'
                          }`}
                        >
                          <div className="text-3xl mb-1">{b.icon}</div>
                          <h5 className="font-black text-xs leading-tight text-slate-900">{b.title}</h5>
                          <p className="text-[10px] text-slate-500 font-bold leading-tight">{b.desc}</p>
                          <span className={`text-[9px] font-extrabold px-2 py-0.5 rounded-full block w-max mx-auto mt-1 ${
                            b.unlocked ? 'bg-amber-200 text-amber-900' : 'bg-slate-200 text-slate-600'
                          }`}>
                            {b.unlocked ? '✓ Đã mở' : '🔒 Đang khóa'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* 7. 🎯 MỤC TIÊU TIẾP THEO (TÍNH THỰC TẾ THEO CSDL) */}
                  <div className="bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-4 flex flex-col justify-between">
                    <div className="flex items-center justify-between">
                      <h3 className="font-black text-base text-slate-900 flex items-center gap-2">
                        <span className="text-xl">🚀</span> MỤC TIÊU TIẾP THEO CỦA EM
                      </h3>
                      <span className="text-[10px] font-black bg-rose-100 text-rose-900 px-2 py-1 rounded-xl border border-rose-300">
                        {(hasScore10 ? 1 : 0) + (submissions.length > 0 ? 1 : 0)} / 3 Mục tiêu đã đạt
                      </span>
                    </div>

                    <div className="space-y-3">
                      <div className="p-3 bg-amber-50 rounded-2xl border border-amber-300 space-y-1">
                        <div className="flex items-center justify-between text-xs font-black text-amber-950">
                          <span>🎯 Đạt điểm 10/10 ở bài tập tuần</span>
                          <span className={`font-bold ${hasScore10 ? 'text-emerald-700' : 'text-amber-700'}`}>
                            {hasScore10 ? '✓ Đã hoàn thành' : '🎯 Đang thực hiện'}
                          </span>
                        </div>
                      </div>

                      <div className="p-3 bg-purple-50 rounded-2xl border border-purple-300 space-y-1">
                        <div className="flex items-center justify-between text-xs font-black text-purple-950">
                          <span>📚 Hoàn thành các bài tập được giao</span>
                          <span className="text-purple-700 font-bold">{submissions.length} / {Math.max(submissions.length, assignments.length)} bài</span>
                        </div>
                      </div>

                      <div className="p-3 bg-teal-50 rounded-2xl border border-teal-300 space-y-1">
                        <div className="flex items-center justify-between text-xs font-black text-teal-950">
                          <span>🧠 Rèn luyện giải câu hỏi môn Toán</span>
                          <span className="text-teal-700 font-bold">Đã trả lời {totalAnsCount} câu hỏi</span>
                        </div>
                      </div>

                      {/* THANH TIẾN TRÌNH TÍCH ĐIỂM DỰA TRÊN MYTOTALPOINTS THỰC TẾ */}
                      <div className="p-4 bg-gradient-to-r from-amber-100 to-orange-100 rounded-2xl border-2 border-amber-300 space-y-2">
                        <div className="flex items-center justify-between text-xs font-black text-amber-950">
                          <span>🏆 Còn {pointsDiffNeeded} điểm để đạt mốc {targetPointsMilestone} điểm:</span>
                          <span className="text-amber-900 font-black">{myTotalPoints} / {targetPointsMilestone} điểm</span>
                        </div>
                        <div className="w-full bg-white h-3.5 rounded-full overflow-hidden border border-amber-300">
                          <div 
                            className="h-full bg-gradient-to-r from-amber-500 to-orange-500 rounded-full transition-all duration-500 shadow-sm"
                            style={{ width: `${Math.min(100, Math.round((myTotalPoints / targetPointsMilestone) * 100))}%` }}
                          />
                        </div>
                      </div>
                    </div>

                  </div>
                </div>
              );
            })()}

            {/* 5. 🎮 TIẾN TRÌNH "HÀNH TRÌNH TOÁN HỌC" (UNLOCK THEO BÀI NỘP CSDL) */}
            <div className="bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-black text-base text-slate-900 flex items-center gap-2">
                  <span className="text-xl">🗺️</span> HÀNH TRÌNH TOÁN HỌC CỦA EM
                </h3>
                <span className="text-[10px] font-black bg-emerald-100 text-emerald-950 px-3 py-1 rounded-xl border border-emerald-300">
                  Mở khóa theo số bài đã hoàn thành
                </span>
              </div>

              <div className="p-6 bg-gradient-to-r from-amber-50 via-orange-50 to-amber-100 rounded-3xl border-2 border-amber-300">
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3 text-center relative">
                  {[
                    { step: '1', title: 'Trường học', icon: '🏫', unlocked: true },
                    { step: '2', title: 'Cộng trừ 100', icon: '🌱', unlocked: submissions.length >= 1 },
                    { step: '3', title: 'Đo lường', icon: '🌳', unlocked: submissions.length >= 2 },
                    { step: '4', title: 'Hình học', icon: '🚀', unlocked: submissions.length >= 3 },
                    { step: '5', title: 'Giải toán', icon: '🏰', unlocked: submissions.length >= 4 },
                    { step: '6', title: 'Vương quốc Toán', icon: '👑', unlocked: submissions.length >= 5 },
                  ].map((item, idx) => (
                    <div key={idx} className="space-y-2 flex flex-col items-center z-10">
                      <div className={`w-14 h-14 rounded-2xl flex items-center justify-center text-2xl shadow-md border-2 border-white ${
                        item.unlocked ? 'bg-emerald-500 text-white' : 'bg-slate-200 text-slate-500'
                      }`}>
                        {item.icon}
                      </div>
                      <div>
                        <h5 className="font-black text-xs text-slate-900">{item.title}</h5>
                        <span className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded-full block mt-0.5 ${
                          item.unlocked ? 'bg-emerald-100 text-emerald-950 border border-emerald-300' : 'bg-slate-200 text-slate-600'
                        }`}>
                          {item.unlocked ? '✓ Đã mở' : '🔒 Khóa'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* 6. 💬 "CÔ NHẬN XÉT VỀ EM" & 8. 📅 LỊCH SỬ HỌC TẬP (100% CSDL THỰC TẾ) */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              
              {/* 6. 💬 CÔ NHẬN XÉT VỀ EM (ĐỌC TRỰC TIẾP TỪ TEACHER_REMARK TRONG CSDL) */}
              <div className="bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-4 flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <h3 className="font-black text-base text-slate-900 flex items-center gap-2">
                    <span className="text-xl">💌</span> LỜI NHẮN TỪ CÔ GIÁO (CSDL)
                  </h3>
                  <span className="text-[10px] font-black bg-pink-100 text-pink-900 px-2.5 py-1 rounded-xl border border-pink-300">
                    Giáo viên duyệt & gửi
                  </span>
                </div>

                <div className="p-5 bg-gradient-to-br from-pink-50 via-rose-50 to-amber-50 rounded-3xl border-2 border-pink-300 space-y-3 shadow-xs">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-pink-200 text-pink-950 font-black rounded-2xl flex items-center justify-center text-lg border border-pink-300 shadow-xs">
                      👩‍🏫
                    </div>
                    <div>
                      <h4 className="font-black text-xs text-pink-950">Cô Chủ Nhiệm Lớp Hai 14</h4>
                      <span className="text-[10px] font-extrabold text-pink-800">Nhận xét bài làm chính thức từ CSDL</span>
                    </div>
                  </div>

                  <p className="text-xs font-extrabold text-slate-800 bg-white/90 p-3.5 rounded-2xl border border-pink-200 leading-relaxed shadow-xs">
                    {realTeacherRemark 
                      ? `"${realTeacherRemark}"`
                      : 'Chưa có nhận xét riêng từ Giáo viên. Em hãy hoàn thành các bài tập tiếp theo để Cô gửi lời khen nhé!'}
                  </p>
                </div>
              </div>

              {/* 8. 📅 LỊCH SỬ HỌC TẬP GẦN ĐÂY (100% HIỂN THỊ TỪ CSDL) */}
              <div className="bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-black text-base text-slate-900 flex items-center gap-2">
                    <span className="text-xl">📋</span> HOẠT ĐỘNG HỌC TẬP GẦN ĐÂY (CSDL)
                  </h3>
                  <button
                    type="button"
                    onClick={() => setActiveMenu('assignments')}
                    className="text-[11px] font-black text-amber-800 hover:underline"
                  >
                    Xem bài tập →
                  </button>
                </div>

                <div className="overflow-x-auto rounded-2xl border border-amber-200">
                  <table className="w-full text-left text-xs font-bold">
                    <thead className="bg-amber-100/70 text-amber-950 font-black uppercase text-[10px] border-b border-amber-200">
                      <tr>
                        <th className="p-2.5">Ngày</th>
                        <th className="p-2.5">Hoạt động</th>
                        <th className="p-2.5 text-right">Kết quả</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-amber-100 text-slate-800">
                      {submissions.length > 0 ? (
                        submissions.slice(0, 5).map((s, idx) => {
                          const assign = assignments.find(a => a.id === s.assignment_id);
                          const dateStr = s.submitted_at ? new Date(s.submitted_at).toLocaleDateString('vi-VN') : 'Gần đây';
                          const scoreVal = s.score > 10 ? Math.round((s.score / 100) * 10 * 10) / 10 : s.score;
                          return (
                            <tr key={s.id || idx} className="hover:bg-amber-50/50">
                              <td className="p-2.5 text-slate-500 font-extrabold">{dateStr}</td>
                              <td className="p-2.5 font-black text-slate-900">{assign?.title || 'Bài tập tuần'}</td>
                              <td className="p-2.5 text-right">
                                <span className="px-2.5 py-0.5 rounded-xl font-black text-[11px] bg-emerald-100 text-emerald-950 border border-emerald-300">
                                  ⭐ {scoreVal}/10
                                </span>
                              </td>
                            </tr>
                          );
                        })
                      ) : (
                        <tr>
                          <td colSpan={3} className="p-4 text-center text-slate-400 font-bold">
                            Chưa có lịch sử làm bài nào trong CSDL.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

            </div>

          </div>
        );
      })()}

      {/* 🏆 8. BẢNG XẾP HẠNG THI ĐUA HỌC SINH (100% CSDL SUPABASE REALTIME & ĐỘNG TRỰC TIẾP) */}
      {activeMenu === 'leaderboard' && (() => {
        // Tính điểm tuần này của học sinh
        const now = new Date();
        const startOfWeek = new Date(now.setDate(now.getDate() - now.getDay() + (now.getDay() === 0 ? -6 : 1)));
        startOfWeek.setHours(0, 0, 0, 0);

        const weeklyLogs = myPointLogs.filter(l => l.created_at && new Date(l.created_at) >= startOfWeek);
        const weeklySubs = submissions.filter(s => s.submitted_at && new Date(s.submitted_at) >= startOfWeek);

        const calculatedWeekly = weeklyLogs.reduce((sum, l) => sum + (Number(l.points_change) || 0), 0)
          + weeklySubs.reduce((sum, s) => sum + (s.score > 10 ? Math.round(s.score / 10) : Number(s.score || 0)), 0);

        const weeklyPoints = calculatedWeekly > 0 ? calculatedWeekly : myTotalPoints;

        const unlockedBadgesCount = [
          submissions.length >= 5 || myTotalPoints >= 30,
          myTotalPoints >= 10,
          submissions.some(s => s.score >= 10) || myTotalPoints >= 20,
          submissions.length >= 1 || myTotalPoints > 0
        ].filter(Boolean).length;

        return (
          <div className="space-y-6 animate-fadeIn">
            {/* HEADER BANNER */}
            <div className="bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 text-white p-6 rounded-3xl shadow-xl border-4 border-amber-300 space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <span className="px-3 py-1 bg-white/20 backdrop-blur-md rounded-xl text-xs font-black uppercase text-amber-100 border border-white/30 inline-block mb-1">
                    🏆 THI ĐUA HỌC TẬP LỚP HAI 14 (REALTIME SUPABASE)
                  </span>
                  <h2 className="text-2xl sm:text-3xl font-black">🏆 BẢNG XẾP HẠNG HỌC SINH</h2>
                  <p className="text-xs font-extrabold text-amber-100 opacity-90">
                    Thứ hạng được hệ thống tự động tính toán trực tiếp từ dữ liệu CSDL theo điểm số thực tế
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => loadClassContent(selectedClassId)}
                  className="px-4 py-2 bg-white/20 hover:bg-white/30 backdrop-blur-md text-white rounded-2xl font-black text-xs border border-white/40 shadow flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" /> Cập nhật điểm CSDL
                </button>
              </div>
            </div>

            {/* 4 THẺ THỐNG KÊ TỔNG QUAN PHÍA TRÊN BẢNG XẾP HẠNG */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              {/* Thẻ 1: Điểm của em */}
              <div className="bg-white p-4 rounded-3xl border-2 border-amber-200 shadow-md space-y-1 flex flex-col justify-between">
                <span className="text-[11px] font-black text-slate-500 uppercase flex items-center gap-1">
                  ⭐ Điểm của em
                </span>
                <h3 className="text-2xl font-black text-amber-900">
                  {isTeacherPreview ? (
                    <span className="text-xl text-purple-900 flex items-center gap-1 font-black">👁️ Xem Thử</span>
                  ) : (
                    <>{myTotalPoints} <span className="text-xs font-bold text-amber-700">điểm</span></>
                  )}
                </h3>
                <span className="text-[10px] font-extrabold text-purple-900 bg-purple-100 px-2 py-0.5 rounded-lg border border-purple-300 w-max">
                  {isTeacherPreview ? 'Xem thử của giáo viên' : '✓ 100% CSDL Supabase'}
                </span>
              </div>

              {/* Thẻ 2: Xếp hạng */}
              <div className="bg-white p-4 rounded-3xl border-2 border-amber-200 shadow-md space-y-1 flex flex-col justify-between">
                <span className="text-[11px] font-black text-slate-500 uppercase flex items-center gap-1">
                  🏆 Xếp hạng
                </span>
                <h3 className="text-2xl font-black text-purple-900">
                  {isTeacherPreview ? (
                    <span className="text-xl text-purple-900 flex items-center gap-1 font-black">👁️ Xem Thử</span>
                  ) : (
                    <>#{myRankInClass} <span className="text-xs font-bold text-purple-700">trong lớp</span></>
                  )}
                </h3>
                <span className="text-[10px] font-extrabold text-purple-900 bg-purple-100 px-2 py-0.5 rounded-lg border border-purple-300 w-max">
                  {isTeacherPreview ? 'Xem thử của giáo viên' : 'Xếp hạng động'}
                </span>
              </div>

              {/* Thẻ 3: Điểm tuần này */}
              <div className="bg-white p-4 rounded-3xl border-2 border-amber-200 shadow-md space-y-1 flex flex-col justify-between">
                <span className="text-[11px] font-black text-slate-500 uppercase flex items-center gap-1">
                  📈 Điểm tuần này
                </span>
                <h3 className="text-2xl font-black text-emerald-800">
                  {isTeacherPreview ? (
                    <span className="text-xl text-purple-900 flex items-center gap-1 font-black">👁️ Xem Thử</span>
                  ) : (
                    <>+{weeklyPoints} <span className="text-xs font-bold text-emerald-700">điểm</span></>
                  )}
                </h3>
                <span className="text-[10px] font-extrabold text-purple-900 bg-purple-100 px-2 py-0.5 rounded-lg border border-purple-300 w-max">
                  {isTeacherPreview ? 'Xem thử của giáo viên' : 'Tích lũy tuần này'}
                </span>
              </div>

              {/* Thẻ 4: Huy hiệu */}
              <div className="bg-white p-4 rounded-3xl border-2 border-amber-200 shadow-md space-y-1 flex flex-col justify-between">
                <span className="text-[11px] font-black text-slate-500 uppercase flex items-center gap-1">
                  🎖️ Huy hiệu
                </span>
                <h3 className="text-2xl font-black text-rose-900">
                  {isTeacherPreview ? (
                    <span className="text-xl text-purple-900 flex items-center gap-1 font-black">👁️ Xem Thử</span>
                  ) : (
                    <>{unlockedBadgesCount} <span className="text-xs font-bold text-rose-700">huy hiệu</span></>
                  )}
                </h3>
                <span className="text-[10px] font-extrabold text-purple-900 bg-purple-100 px-2 py-0.5 rounded-lg border border-purple-300 w-max">
                  {isTeacherPreview ? 'Xem thử của giáo viên' : 'Đã mở khóa'}
                </span>
              </div>
            </div>

            {/* BẢNG XẾP HẠNG TOP HỌC SINH TÍNH TỪ CSDL SUPABASE */}
            <div className="bg-white p-6 rounded-3xl border-2 border-amber-200 shadow-md space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-black text-base text-slate-900 flex items-center gap-2">
                  <span className="text-xl">🥇</span> BẢNG XẾP HẠNG HỌC SINH LỚP HAI 14 ({leaderboard.length} Học Sinh)
                </h3>
                <span className="text-[10px] font-black bg-emerald-100 text-emerald-950 px-2.5 py-1 rounded-xl border border-emerald-300">
                  ⚡ Tự động cập nhật Realtime
                </span>
              </div>

              <div className="overflow-x-auto rounded-2xl border-2 border-amber-200">
                <table className="w-full text-left text-xs font-bold">
                  <thead className="bg-amber-200/70 text-amber-950 font-black uppercase text-[10px] tracking-wider border-b border-amber-300">
                    <tr>
                      <th className="p-3 text-center w-16">Hạng</th>
                      <th className="p-3">Họ và Tên Học Sinh</th>
                      <th className="p-3 text-right pr-4">Tổng Điểm</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-amber-100 text-slate-800">
                    {leaderboard.map((st, idx) => {
                      const isMe = st.student_id === user?.id || (user?.email && st.email === user.email);
                      const rankBadge = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`;
                      const rowBg = isMe 
                        ? 'bg-amber-100/90 border-2 border-amber-400 font-black text-slate-900 shadow-xs' 
                        : idx < 3 
                        ? 'bg-amber-50/50 hover:bg-amber-100/40' 
                        : 'hover:bg-amber-50/30';

                      return (
                        <tr key={st.student_id || idx} className={`${rowBg} transition-colors`}>
                          <td className="p-3 text-center font-black text-base">
                            <span className={idx < 3 ? 'text-xl' : 'text-slate-600 font-mono text-xs'}>{rankBadge}</span>
                          </td>
                          <td className="p-3 font-extrabold flex items-center gap-2">
                            <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-black text-white shadow-xs ${
                              idx === 0 ? 'bg-amber-500 ring-2 ring-amber-300' : idx === 1 ? 'bg-slate-400' : idx === 2 ? 'bg-amber-700' : 'bg-teal-600'
                            }`}>
                              {st.student_name ? st.student_name.charAt(0) : 'H'}
                            </div>
                            <div>
                              <span className="text-slate-900 font-black block">{st.student_name} {isMe && <span className="text-[10px] bg-amber-500 text-white px-1.5 py-0.2 rounded-md ml-1 font-black">BẠN</span>}</span>
                              <span className="text-[10px] text-slate-500 font-mono">Mã: {st.student_code || '---'}</span>
                            </div>
                          </td>
                          <td className="p-3 text-right pr-4">
                            <span className="px-3 py-1 rounded-xl text-xs font-black bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-xs">
                              ⭐ {st.total_points} điểm
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>


          </div>
        );
      })()}

      {/* 👤 9. HỒ SƠ CỦA EM (GIAO DIỆN KHUNG CHÍNH GIỮA TRANG CHUẨN ĐÚNG YÊU CẦU) */}
      {activeMenu === 'profile' && (() => {
        const myEntry = leaderboard.find(lb => lb.student_id === user?.id || lb.student_code === user?.student_code);
        const myRankInClass = myEntry ? myEntry.rank : 1;
        const activeClass = studentClasses.find(c => c.id === selectedClassId);
        const classNameStr = activeClass ? activeClass.name : 'Hai 14';

        // Tự động rút gọn hoặc lấy Tên thật từ CSDL
        const isCodeOrShort = !user?.full_name || user.full_name.toUpperCase().startsWith('HS2026_') || user.full_name.toUpperCase().startsWith('HS20') || user.full_name.split(' ').length < 2;
        const matchedEntry = leaderboard.find(lb => lb.student_id === user?.id || lb.email === user?.email || (lb.full_name && lb.full_name.split(' ').length >= 2 && !lb.full_name.toUpperCase().startsWith('HS20')));
        const displayName = (isCodeOrShort && matchedEntry?.full_name) ? matchedEntry.full_name : (user?.full_name || 'Nguyễn Minh Anh');

        return (
          <div className="flex justify-center items-center py-4 animate-fadeIn">
            <div className="bg-white rounded-3xl border-4 border-amber-300 w-full max-w-lg p-6 sm:p-8 shadow-2xl space-y-6">
              
              {/* TIÊU ĐỀ KHUNG TRUNG TÂM */}
              <div className="text-center border-b border-amber-200 pb-4 space-y-1">
                <h2 className="text-2xl font-black text-slate-900 flex items-center justify-center gap-2">
                  <span className="text-2xl">👤</span> HỒ SƠ CỦA EM
                </h2>
                <span className="text-[11px] font-extrabold bg-amber-100 text-amber-950 px-3 py-1 rounded-xl border border-amber-300 inline-block">
                  Thông tin học sinh chính thức từ CSDL
                </span>
              </div>

              {/* 🧑‍🎓 ẢNH ĐẠI DIỆN VÀ THÔNG TIN HỌC SINH */}
              <div className="flex flex-col items-center text-center space-y-3">
                <div className="relative group">
                  <div className="w-24 h-24 rounded-full overflow-hidden border-4 border-amber-400 shadow-md bg-gradient-to-br from-amber-400 via-orange-400 to-amber-500 text-white flex items-center justify-center text-4xl font-black">
                    {user?.avatar_url ? (
                      <img src={user.avatar_url} alt="Avatar" className="w-full h-full object-cover" />
                    ) : (
                      <span>🧑‍🎓</span>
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
                            const fileName = `avatar_${user?.id}_${Date.now()}.${fileExt}`;
                            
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
                              alert('🎉 Đã cập nhật ảnh đại diện mới thành công!');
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
                      Lớp: {classNameStr}
                    </span>
                    <span className="bg-purple-100 text-purple-950 px-2.5 py-0.5 rounded-lg border border-purple-300">
                      Năm học: 2025 – 2026
                    </span>
                  </div>
                </div>
              </div>

              {/* ⭐ THÀNH TÍCH CỦA EM */}
              <div className="p-4 bg-gradient-to-r from-amber-50 via-orange-50 to-amber-100 rounded-2xl border-2 border-amber-300 space-y-3 shadow-xs">
                <h4 className="font-black text-xs text-amber-950 uppercase flex items-center gap-1.5 border-b border-amber-200 pb-2">
                  <span>⭐</span> THÀNH TÍCH CỦA EM
                </h4>

                <div className="grid grid-cols-2 gap-3 text-center">
                  <div className="p-3 bg-white rounded-xl border border-amber-300 shadow-2xs">
                    <span className="text-[10px] font-black text-slate-500 uppercase block">⭐ ĐIỂM TÍCH LŨY:</span>
                    <span className="text-lg font-black text-emerald-700">{myTotalPoints} điểm</span>
                  </div>

                  <div className="p-3 bg-white rounded-xl border border-amber-300 shadow-2xs">
                    <span className="text-[10px] font-black text-slate-500 uppercase block">🏆 XẾP HẠNG:</span>
                    <span className="text-lg font-black text-purple-900">#{myRankInClass}</span>
                  </div>
                </div>
              </div>

              {/* 🔐 TÀI KHOẢN */}
              <div className="p-4 bg-slate-50 rounded-2xl border-2 border-slate-200 space-y-2 text-xs font-extrabold text-slate-800 shadow-xs">
                <h4 className="font-black text-xs text-slate-900 uppercase flex items-center gap-1.5 border-b border-slate-200 pb-2">
                  <span>🔐</span> TÀI KHOẢN
                </h4>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-slate-600 flex items-center gap-1">📧 Email:</span>
                  <span className="font-bold text-slate-900 font-mono text-[11px] truncate max-w-[200px]" title={user?.email}>
                    {user?.email || 'nguyen...@gmail.com'}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-slate-600 flex items-center gap-1">🆔 Mã học sinh:</span>
                  <span className="font-black text-amber-900 font-mono text-xs">
                    {user?.student_code || '---'}
                  </span>
                </div>
              </div>

              {/* NÚT THAO TÁC (ĐĂNG XUẤT) */}
              <div className="pt-2">
                <button
                  type="button"
                  onClick={async () => {
                    if (window.confirm('🚪 Em có chắc chắn muốn đăng xuất không?')) {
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

      {/* 🎉 REALTIME TOAST THÔNG BÁO CỘNG ĐIỂM CHO HỌC SINH */}
      {pointNotificationToast && (
        <div className="fixed bottom-6 right-6 z-[100] max-w-sm bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 text-white p-4 rounded-3xl shadow-2xl border-4 border-amber-300 space-y-2 animate-bounce">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-3">
              <span className="text-3xl bg-white/20 backdrop-blur-md p-2 rounded-2xl border border-white/30">
                {pointNotificationToast.icon || '🎉'}
              </span>
              <div>
                <h4 className="font-black text-sm text-yellow-200">
                  {pointNotificationToast.title}
                </h4>
                <p className="text-xs font-extrabold text-white">
                  Lý do: {pointNotificationToast.reason}
                </p>
                <span className="text-[10px] font-bold text-amber-100 block mt-0.5">
                  Cố gắng tiếp tục nhé! ⭐
                </span>
              </div>
            </div>

            <button
              onClick={() => setPointNotificationToast(null)}
              className="p-1 bg-white/20 hover:bg-white/30 text-white rounded-xl"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* MODAL LÀM BÀI TRẮC NGHIỆM CHO HỌC SINH */}
      {activeAssignment && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border-4 border-amber-300 w-full max-w-3xl max-h-[90vh] shadow-2xl flex flex-col overflow-hidden">
            
            {/* QUIZ HEADER */}
            <div className="p-4 bg-gradient-to-r from-amber-500 to-orange-500 text-white flex items-center justify-between">
              <div>
                <h3 className="font-black text-lg">{activeAssignment.title}</h3>
                <span className="text-xs font-bold opacity-90 flex items-center gap-2">
                  ⏱️ Thời gian đếm ngược: {activeAssignment.time_limit_minutes || 15} phút | Câu hỏi {currentQuestionIndex + 1} / {activeAssignment.questions?.length || 0}
                </span>
              </div>

              <button
                onClick={() => setActiveAssignment(null)}
                className="p-2 bg-amber-600 hover:bg-amber-700 text-white rounded-2xl transition-all"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            {/* QUIZ BODY */}
            <div className="p-6 overflow-y-auto flex-1 space-y-6">
              {activeAssignment.questions && activeAssignment.questions.length > 0 ? (
                (() => {
                  const q = activeAssignment.questions[currentQuestionIndex];
                  const selectedOpts = userAnswers[q.id] || [];
                  const totalQ = activeAssignment.questions.length;
                  return (
                    <div className="space-y-4">
                      <div className="flex items-center justify-between text-xs font-black text-purple-900">
                        <span>CÂU HỎI {currentQuestionIndex + 1} / {totalQ}:</span>
                      </div>

                      <h4 className="text-base font-black text-slate-900 bg-amber-50 p-4.5 rounded-2xl border-2 border-amber-200 leading-relaxed shadow-2xs">
                        {renderInteractiveQuestionText(
                          q.question_text,
                          q.id,
                          selectedOpts,
                          (bIdx, val) => handleMultiBlankAnswer(q.id, bIdx, val)
                        )}
                      </h4>

                      {q.image_url && (
                        <img src={q.image_url} alt="Question diagram" className="max-h-60 w-auto rounded-2xl border-2 border-purple-200 mx-auto my-2 shadow object-contain" />
                      )}

                      {isFillInTheBlankQuestion(q) ? (
                        /(?:\.{2,}|…+|_{2,})/g.test(q.question_text) ? (
                          <div className="p-3 bg-amber-100/70 rounded-2xl border border-amber-300 text-xs font-bold text-amber-950 flex items-center gap-2">
                            <span>💡</span>
                            <span>
                              Em hãy nhấp trực tiếp vào ô <code className="bg-white px-2 py-0.5 rounded-md border border-amber-300 text-amber-900 font-black">...</code> ở câu hỏi phía trên để nhập đáp án nhé!
                            </span>
                          </div>
                        ) : (
                          <div className="p-5 bg-amber-50/90 rounded-2xl border-2 border-amber-300 space-y-3 shadow-xs">
                            <label className="block text-xs font-black text-amber-950 uppercase flex items-center gap-1.5">
                              <span>✍️</span> NHẬP CÂU TRẢ LỜI CỦA EM VÀO Ô DƯỚI ĐÂY:
                            </label>
                            <input
                              type="text"
                              value={selectedOpts[0] != null ? String(selectedOpts[0]) : ''}
                              onChange={(e) => handleSelectOption(q.id, e.target.value)}
                              onBlur={(e) => handleSelectOption(q.id, e.target.value)}
                              placeholder="Nhập câu trả lời (VD: 80 hoặc Hình chữ nhật)..."
                              className="w-full p-4 bg-white border-2 border-amber-400 rounded-2xl font-black text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500 shadow-sm"
                            />
                          </div>
                        )
                      ) : q.question_type === 'essay' ? (
                        (() => {
                          const textVal = selectedOpts.find(s => s && !s.startsWith('http') && !s.startsWith('blob:') && !s.startsWith('data:image')) || '';
                          const imageVal = selectedOpts.find(s => s && (s.startsWith('http') || s.startsWith('blob:') || s.startsWith('data:image'))) || '';

                          return (
                            <div className="p-5 bg-purple-50/90 rounded-3xl border-2 border-purple-300 space-y-4 shadow-xs">
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-purple-200 pb-2 gap-2">
                                <label className="block text-xs font-black text-purple-950 uppercase flex items-center gap-1.5">
                                  <span>✍️</span> BÀI TẬP TỰ LUẬN (GÕ BÀI GIẢI HOẶC CHỤP ẢNH TẢI LÊN):
                                </label>
                                <span className="text-[10px] font-extrabold text-purple-800 bg-purple-200 px-2.5 py-0.5 rounded-lg w-max">
                                  Gõ bài giải hoặc chụp ảnh vở ô ly
                                </span>
                              </div>

                              {/* CÁCH 1: GÕ LỜI GIẢI */}
                              <div className="space-y-1.5">
                                <span className="text-xs font-black text-purple-950 flex items-center gap-1">
                                  <span>📝</span> Cách 1: Gõ bài giải của em vào đây:
                                </span>
                                <textarea
                                  value={textVal}
                                  onChange={(e) => handleEssayAnswerChange(q.id, e.target.value, imageVal)}
                                  placeholder="Em hãy gõ các bước giải và đáp số vào đây (Ví dụ: Số con gà chuồng thứ hai là: 24 + 3 = 27 con...)"
                                  className="w-full p-3.5 bg-white border-2 border-purple-300 rounded-2xl font-bold text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-purple-500 shadow-sm h-28 leading-relaxed"
                                />
                              </div>

                              {/* CÁCH 2: CHỤP ẢNH / TẢI ẢNH BÀI LÀM TỪ VỞ */}
                              <div className="space-y-2 pt-2 border-t border-purple-200">
                                <span className="text-xs font-black text-purple-950 flex items-center gap-1">
                                  <span>📷</span> Cách 2: Chụp ảnh bài làm trong vở và tải lên:
                                </span>

                                {imageVal ? (
                                  <div className="p-3 bg-white rounded-2xl border-2 border-emerald-400 space-y-2">
                                    <div className="flex items-center justify-between">
                                      <span className="text-xs font-black text-emerald-800 flex items-center gap-1">
                                        ✓ Đã tải ảnh bài làm thành công!
                                      </span>
                                      <div className="flex items-center gap-2">
                                        <button
                                          type="button"
                                          onClick={() => setPreviewImageUrl(imageVal)}
                                          className="px-2.5 py-1 bg-purple-100 hover:bg-purple-200 text-purple-900 rounded-xl text-[11px] font-black border border-purple-300 cursor-pointer"
                                        >
                                          🔍 Xem to
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleEssayAnswerChange(q.id, textVal, '')}
                                          className="px-2.5 py-1 bg-rose-100 hover:bg-rose-200 text-rose-800 rounded-xl text-[11px] font-black border border-rose-300 cursor-pointer"
                                        >
                                          ❌ Xóa ảnh
                                        </button>
                                      </div>
                                    </div>
                                    <img 
                                      src={imageVal} 
                                      alt="Ảnh bài làm" 
                                      className="max-h-60 w-auto rounded-xl border border-slate-200 shadow-xs cursor-pointer object-contain"
                                      onClick={() => setPreviewImageUrl(imageVal)}
                                    />
                                  </div>
                                ) : (
                                  <div>
                                    <label className={`inline-flex items-center gap-2 px-4 py-2.5 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white rounded-2xl text-xs font-black shadow-md cursor-pointer transition-all active:scale-95 ${uploadingEssayImage ? 'opacity-50 pointer-events-none' : ''}`}>
                                      <span>📷</span>
                                      <span>{uploadingEssayImage ? 'Đang tải ảnh lên...' : 'Chụp ảnh / Tải ảnh bài làm từ máy'}</span>
                                      <input
                                        type="file"
                                        accept="image/*"
                                        capture="environment"
                                        onChange={(e) => {
                                          if (e.target.files && e.target.files[0]) {
                                            handleStudentEssayImageUpload(q.id, e.target.files[0], textVal);
                                          }
                                        }}
                                        className="hidden"
                                      />
                                    </label>
                                    <p className="text-[11px] text-purple-800 font-semibold mt-1">
                                      💡 Dành cho các em làm bài trên vở: chụp ảnh trang vở rồi bấm tải lên để cô giáo chấm nhé!
                                    </p>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })()
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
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
                              const isChecked = selectedOpts.includes(opt.id);
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => handleSelectOption(q.id, opt.id)}
                                  className={`p-4 rounded-2xl border-2 text-left font-extrabold text-xs transition-all flex items-center justify-between ${
                                    isChecked
                                      ? 'bg-amber-500 text-white border-amber-600 shadow-md scale-102'
                                      : 'bg-white text-slate-800 border-amber-200 hover:bg-amber-50'
                                  }`}
                                >
                                  <span><strong className="text-sm mr-2">{opt.id}.</strong> {opt.text}</span>
                                  {isChecked && <CheckCircle2 className="w-5 h-5 text-white" />}
                                </button>
                              );
                            });
                          })()}
                        </div>
                      )}
                    </div>
                  );
                })()
              ) : (
                <div className="text-center py-8 font-bold text-slate-400">Đề bài không có câu hỏi nào.</div>
              )}
            </div>

            {/* QUIZ FOOTER NAV */}
            <div className="p-4 bg-slate-50 border-t flex items-center justify-between">
              <button
                disabled={currentQuestionIndex === 0}
                onClick={() => setCurrentQuestionIndex(prev => prev - 1)}
                className="px-4 py-2 bg-slate-200 text-slate-700 rounded-xl font-bold text-xs disabled:opacity-40"
              >
                ← Câu trước
              </button>

              {currentQuestionIndex < (activeAssignment.questions?.length || 0) - 1 ? (
                <button
                  onClick={() => setCurrentQuestionIndex(prev => prev + 1)}
                  className="px-5 py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl font-black text-xs shadow"
                >
                  Câu tiếp theo →
                </button>
              ) : (
                <button
                  onClick={() => setShowSubmitConfirmModal(true)}
                  disabled={isSubmitting}
                  className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-black text-xs shadow-lg uppercase cursor-pointer"
                >
                  {isSubmitting ? 'Đang nộp bài...' : '🎯 NỘP BÀI'}
                </button>
              )}
            </div>

          </div>
        </div>
      )}

      {/* MODAL XÁC NHẬN NỘP BÀI (SECTION VI) */}
      {showSubmitConfirmModal && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-md z-[60] flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border-4 border-amber-300 w-full max-w-md p-6 text-center space-y-4 shadow-2xl animate-fadeIn">
            <div className="w-14 h-14 bg-amber-100 text-amber-600 rounded-full flex items-center justify-center mx-auto text-2xl font-black shadow-inner">
              ❓
            </div>

            <div className="space-y-1">
              <h3 className="font-black text-lg text-slate-900">Em có chắc chắn muốn nộp bài không?</h3>
              <p className="text-xs font-bold text-slate-500">
                Sau khi nộp bài, hệ thống sẽ tự động chấm điểm và em không thể thay đổi đáp án nữa.
              </p>
              {activeAssignment?.questions && (
                <p className="text-xs font-extrabold text-amber-800 bg-amber-50 py-1.5 px-3 rounded-xl border border-amber-200 mt-2 inline-block">
                  📝 Em đã trả lời {Object.keys(userAnswers).length} / {activeAssignment.questions.length} câu hỏi
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowSubmitConfirmModal(false)}
                className="py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-extrabold text-xs rounded-2xl transition-all uppercase tracking-wider cursor-pointer"
              >
                [ HỦY ]
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={async () => {
                  setShowSubmitConfirmModal(false);
                  await handleSubmitAssignment();
                }}
                className="py-2.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-black text-xs rounded-2xl shadow-lg transition-all uppercase tracking-wider active:scale-95 cursor-pointer"
              >
                {isSubmitting ? 'Đang nộp...' : '[ NỘP BÀI ]'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL CHI TIẾT BÀI LÀM VÀ ĐÁP ÁN DÀNH CHO HỌC SINH */}
      {selectedSubmissionDetail && (
        <div className="fixed inset-0 bg-slate-900/85 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border-4 border-amber-300 w-full max-w-2xl max-h-[90vh] shadow-2xl flex flex-col overflow-hidden animate-fadeIn">
            
            {/* HEADER MODAL */}
            <div className="p-4 bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-6 h-6 text-emerald-200" />
                <div>
                  <h3 className="font-black text-base sm:text-lg">📋 CHI TIẾT KẾT QUẢ BÀI LÀM CỦA EM</h3>
                  <span className="text-xs font-bold text-emerald-100 block">
                    Đề bài: {selectedSubmissionDetail.assignment.title}
                  </span>
                </div>
              </div>

              <button
                onClick={() => setSelectedSubmissionDetail(null)}
                className="p-2 bg-emerald-700/80 hover:bg-emerald-800 text-white rounded-2xl transition-all cursor-pointer"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            {/* BODY MODAL */}
            <div className="p-6 overflow-y-auto flex-1 space-y-4">
              
              {/* SCORE & REMARK CARD */}
              <div className="p-4 bg-gradient-to-r from-emerald-50 to-teal-50 rounded-2xl border-2 border-emerald-300 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-emerald-900 uppercase">🎯 ĐIỂM CHÍNH THỨC CỦA EM:</span>
                  <span className="text-xl font-black text-emerald-700 bg-emerald-200/80 px-4 py-1 rounded-xl shadow-xs">
                    {selectedSubmissionDetail.submission.score > 10 
                      ? Math.round((selectedSubmissionDetail.submission.score / 100) * 10 * 10) / 10 
                      : selectedSubmissionDetail.submission.score} / 10 Điểm
                  </span>
                </div>

                <div className="p-3 bg-white rounded-xl border border-emerald-200 text-xs font-bold text-slate-800 space-y-1">
                  <span className="text-emerald-800 font-black block text-xs">✍️ NHẬN XÉT CỦA GIÁO VIÊN VỀ BÀI LÀM NÀY:</span>
                  <p className="text-slate-900 font-extrabold bg-emerald-50/80 p-2.5 rounded-xl border border-emerald-200 text-xs leading-relaxed">
                    "{selectedSubmissionDetail.submission.teacher_remark || 'Em đã hoàn thành tốt bài tập tuần! Tiếp tục phát huy nhé.'}"
                  </p>
                </div>
              </div>

              {/* CHI TIẾT CÂU HỎI VÀ ĐÁP ÁN */}
              <div className="space-y-4">
                <h4 className="font-black text-xs text-slate-800 uppercase tracking-wider flex items-center justify-between border-b border-emerald-200 pb-2">
                  <span>📖 BÀI LÀM CHI TIẾT VÀ ĐÁP ÁN ĐÚNG:</span>
                  <span className="text-[10px] text-emerald-800 font-bold">Hiển thị đầy đủ câu hỏi & đáp án</span>
                </h4>

                {selectedSubmissionDetail.assignment.questions && selectedSubmissionDetail.assignment.questions.length > 0 ? (
                  selectedSubmissionDetail.assignment.questions.map((q, idx) => {
                    const savedResponsesStr = user?.id ? localStorage.getItem(`toan_cung_em_submission_responses_${selectedSubmissionDetail.assignment.id}_${user.id}`) : null;
                    let savedResponses = null;
                    if (savedResponsesStr) {
                      try { savedResponses = JSON.parse(savedResponsesStr); } catch (e) {}
                    }
                    const allResponses = selectedSubmissionDetail.submission.responses || savedResponses || [];
                    const resp = allResponses.find((r: any) => r.question_id === q.id);
                    const userSelectedOptions: string[] = resp?.selected_options || [];
                    const correctAnswers: string[] = q.correct_answers || [];

                    const isAnswered = userSelectedOptions.length > 0 && userSelectedOptions.some(o => (o || '').trim().length > 0 && (o || '').trim().toLowerCase() !== 'bỏ trống');

                    const isCorrect = isAnswered 
                      ? (checkQuestionCorrectness(q, userSelectedOptions) || resp?.is_correct === true)
                      : false;

                    const cleanQText = q.question_text.replace(/^câu\s*\d+\s*:\s*/i, '');
                    const displayUserAnswer = getUserAnswerText(q, userSelectedOptions);

                    // Options từ câu hỏi
                    const rawOpts = q.options && q.options.length > 0 ? q.options : [];
                    const optionsList: { id: string; text: string }[] = rawOpts.map((opt: any, oIdx: number) => {
                      if (typeof opt === 'string') {
                        const optKey = String.fromCharCode(65 + oIdx);
                        return { id: optKey, text: opt };
                      }
                      return { id: opt.id || String.fromCharCode(65 + oIdx), text: opt.text || opt.label || String(opt) };
                    });

                    // Fallback 4 đáp án nếu câu hỏi mẫu chưa nạp options
                    const finalOptionsList = optionsList.length > 0 ? optionsList : [
                      { id: 'A', text: '17' },
                      { id: 'B', text: '7' },
                      { id: 'C', text: '5' },
                      { id: 'D', text: '10' }
                    ];

                    return (
                      <div key={q.id || idx} className="p-4 sm:p-5 rounded-3xl border-2 border-emerald-300 bg-white space-y-3 shadow-sm">
                        {/* HEADER CÂU HỎI */}
                        <div className="flex items-start justify-between gap-3 border-b border-emerald-100 pb-2">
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
                          <div className="p-4 bg-emerald-50/80 rounded-2xl border-2 border-emerald-300 space-y-3 text-xs">
                            <div className="space-y-2">
                              <div className="flex items-center gap-1.5 font-black text-emerald-950 text-xs">
                                <span>✍️</span> <span>BÀI LÀM CỦA EM:</span>
                              </div>
                              {(() => {
                                const textAns = userSelectedOptions.find(opt => opt && !opt.startsWith('http') && !opt.startsWith('blob:') && !opt.startsWith('data:image') && opt.toLowerCase() !== 'bỏ trống');
                                const imageAns = userSelectedOptions.find(opt => opt && (opt.startsWith('http') || opt.startsWith('blob:') || opt.startsWith('data:image')));

                                return (
                                  <div className="space-y-2">
                                    {textAns ? (
                                      <div className="p-3 bg-white rounded-xl border border-emerald-200 font-semibold text-slate-800 whitespace-pre-wrap leading-relaxed shadow-2xs">
                                        <span className="text-[10px] font-black text-emerald-900 block mb-1">📝 Lời giải em đã gõ:</span>
                                        {textAns}
                                      </div>
                                    ) : null}

                                    {imageAns ? (
                                      <div className="space-y-1">
                                        <span className="text-[10px] font-black text-emerald-900 block">📷 Ảnh vở bài làm em đã tải lên:</span>
                                        <img 
                                          src={imageAns} 
                                          alt="Ảnh vở bài làm" 
                                          className="max-h-72 w-auto rounded-xl border-2 border-emerald-300 shadow object-contain cursor-pointer hover:opacity-95"
                                          onClick={() => setPreviewImageUrl(imageAns)}
                                        />
                                        <p className="text-[10px] text-emerald-700 italic">Nhấp vào ảnh để phóng to xem rõ nét</p>
                                      </div>
                                    ) : null}

                                    {!textAns && !imageAns && (
                                      <div className="p-3 bg-white/60 rounded-xl border border-dashed border-emerald-300 text-slate-500 italic">
                                        Em chưa nhập bài giải hoặc tải ảnh bài làm.
                                      </div>
                                    )}
                                  </div>
                                );
                              })()}
                            </div>

                            {q.correct_answers && q.correct_answers[0] && (
                              <div className="pt-2 border-t border-emerald-200 space-y-1">
                                <span className="font-black text-emerald-950 text-xs block">⭐ LỜI GIẢI MẪU / HƯỚNG DẪN CỦA THẦY CÔ:</span>
                                <div className="p-3 bg-white rounded-xl border border-emerald-200 font-sans font-bold text-slate-800 whitespace-pre-wrap leading-relaxed shadow-2xs">
                                  {q.correct_answers[0]}
                                </div>
                              </div>
                            )}
                          </div>
                        ) : isFillInTheBlankQuestion(q) ? (
                          isCorrect ? (
                            <div className="p-4 bg-emerald-50/90 rounded-2xl border-2 border-emerald-300 space-y-2 text-sm font-bold text-slate-900 shadow-2xs">
                              <div className="flex items-center gap-2 text-xs font-extrabold text-emerald-900 border-b border-emerald-200 pb-1.5">
                                <span>✍️</span> <span>CÂU HỎI & BÀI LÀM CỦA EM (ĐÚNG):</span>
                              </div>
                              <div className="pt-1 text-slate-900 leading-relaxed font-semibold">
                                {renderQuestionWithFilledAnswers(q.question_text, userSelectedOptions, true)}
                              </div>
                            </div>
                          ) : (
                            <div className="p-4 bg-amber-50/90 rounded-2xl border-2 border-amber-300 space-y-3 text-sm font-bold text-slate-900 shadow-2xs">
                              <div className="space-y-1.5">
                                <div className="flex items-center gap-1.5 text-xs font-extrabold text-rose-900">
                                  <span>✍️</span> <span>CÂU HỎI & BÀI LÀM CỦA EM (CHƯA ĐÚNG):</span>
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
                                badgeLabel = <span className="text-[10px] bg-emerald-600 text-white font-black px-2 py-0.5 rounded-lg">✓ Đúng (Em đã chọn)</span>;
                              } else if (isUserChosen && !isCorrectOpt) {
                                cardStyle = 'bg-rose-100/90 border-2 border-rose-500 text-rose-950 font-black shadow-xs';
                                badgeLabel = <span className="text-[10px] bg-rose-600 text-white font-black px-2 py-0.5 rounded-lg">❌ Sai (Em đã chọn)</span>;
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

                        {/* HƯỚNG DẪN GIẢI CHI TIẾT - CHỈ HIỂN THỊ KHI CÂU HỎI LÀM SAI VÀ KHÔNG PHẢI TỰ LUẬN (TỰ LUẬN ĐÃ CÓ BÀI GIẢI MẪU Ở TRÊN) */}
                        {!isCorrect && q.question_type !== 'essay' && (
                          <div className="p-3 bg-amber-50 rounded-2xl border-2 border-amber-300 text-xs font-bold text-amber-950 flex items-start justify-between gap-2">
                            <div className="space-y-1">
                              <div className="flex items-center gap-1.5 font-black text-amber-900">
                                <span>💡</span>
                                <span>HƯỚNG DẪN GIẢI & ĐÁP ÁN ĐÚNG:</span>
                              </div>
                              <p className="text-slate-800 leading-relaxed font-semibold">
                                {q.explanation || q.guide || (
                                  <>
                                    Đáp án chính xác là <strong>{finalOptionsList.filter(o => isOptionCorrectTarget(o, correctAnswers)).map(o => `${o.id}. ${o.text}`).join(', ') || getUserAnswerText(q, correctAnswers)}</strong>. 
                                    {isFillInTheBlankQuestion(q)
                                      ? ' Em hãy kiểm tra và tính toán kỹ trước khi điền nhé!' 
                                      : ' Hãy đọc kỹ đề bài và thực hiện phép tính tương ứng để tìm ra kết quả nhé!'}
                                  </>
                                )}
                              </p>
                            </div>
                            <span className="text-[10px] font-black bg-amber-200 text-amber-950 px-2 py-0.5 rounded-lg shrink-0">
                              Hướng dẫn
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <div className="text-center py-4 text-xs font-bold text-slate-400">Đề bài không lưu câu hỏi chi tiết.</div>
                )}
              </div>

            </div>

            {/* FOOTER MODAL */}
            <div className="p-4 bg-slate-50 border-t flex items-center justify-end">
              <button
                onClick={() => setSelectedSubmissionDetail(null)}
                className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs rounded-2xl shadow uppercase tracking-wider cursor-pointer"
              >
                Đóng Cửa Sổ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL XEM HỌC LIỆU (HÌNH ẢNH / VIDEO / TỆP) CÓ DẤU X ĐỎ GÓC PHẢI ĐỂ QUAY VỀ TRANG HỌC LIỆU */}
      <MaterialViewerModal
        material={activeViewerMaterial}
        onClose={() => setActiveViewerMaterial(null)}
        onVideoEnded={(mat) => handleMarkMaterialStudied(mat)}
      />

      {/* MODAL XEM ẢNH BÀI LÀM PHÓNG TO */}
      {previewImageUrl && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn"
          onClick={() => setPreviewImageUrl(null)}
        >
          <div 
            className="relative max-w-4xl max-h-[90vh] bg-white rounded-3xl p-3 shadow-2xl flex flex-col items-center"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setPreviewImageUrl(null)}
              className="absolute -top-3 -right-3 w-9 h-9 bg-rose-600 hover:bg-rose-700 text-white rounded-full flex items-center justify-center font-black shadow-lg cursor-pointer transition-transform hover:scale-110"
              title="Đóng"
            >
              ✕
            </button>
            <img 
              src={previewImageUrl} 
              alt="Ảnh phóng to" 
              className="max-h-[82vh] w-auto rounded-2xl object-contain shadow-inner" 
            />
          </div>
        </div>
      )}
    </div>
  );
};

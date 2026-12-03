import React, { useState, useEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import { 
  Trophy, Star, Sparkles, CheckCircle2, XCircle, RotateCcw, 
  ArrowRight, Flame, Volume2, VolumeX, Home, Heart, Award
} from 'lucide-react';
import { UserProfile } from '../../types';
import { addStudentPointLog } from '../../services/supabase';

export interface MathConquestGameProps {
  user: UserProfile | null;
  classId?: string;
  mode: 'official' | 'practice';
  onClose: () => void;
  onScoreEarned?: (points: number, stars: number, reason: string) => void;
}

interface Question {
  id: number;
  expression: string;
  num1: number;
  op: '+' | '-';
  num2: number;
  correctAnswer: number;
  options: number[];
  hint: string;
}

// Bộ tạo câu hỏi phép cộng trừ trong phạm vi 20 chuẩn Toán lớp 2
function generateQuestions(): Question[] {
  const questions: Question[] = [];
  const additionPool = [
    { n1: 9, n2: 5, hint: 'Tách 5 = 1 + 4. Ta có: 9 + 1 = 10; 10 + 4 = 14' },
    { n1: 8, n2: 7, hint: 'Tách 7 = 2 + 5. Ta có: 8 + 2 = 10; 10 + 5 = 15' },
    { n1: 7, n2: 6, hint: 'Tách 6 = 3 + 3. Ta có: 7 + 3 = 10; 10 + 3 = 13' },
    { n1: 6, n2: 8, hint: 'Tách 6 = 4 + 2. Ta có: 8 + 2 = 10; 10 + 4 = 14' },
    { n1: 9, n2: 9, hint: 'Tách 9 = 1 + 8. Ta có: 9 + 1 = 10; 10 + 8 = 18' },
    { n1: 8, n2: 5, hint: 'Tách 5 = 2 + 3. Ta có: 8 + 2 = 10; 10 + 3 = 13' },
    { n1: 7, n2: 8, hint: 'Tách 7 = 5 + 2. Ta có: 8 + 2 = 10; 10 + 5 = 15' },
    { n1: 9, n2: 4, hint: 'Tách 4 = 1 + 3. Ta có: 9 + 1 = 10; 10 + 3 = 13' },
    { n1: 8, n2: 4, hint: 'Tách 4 = 2 + 2. Ta có: 8 + 2 = 10; 10 + 2 = 12' },
    { n1: 7, n2: 5, hint: 'Tách 5 = 3 + 2. Ta có: 7 + 3 = 10; 10 + 2 = 12' },
    { n1: 9, n2: 7, hint: 'Tách 7 = 1 + 6. Ta có: 9 + 1 = 10; 10 + 6 = 16' },
    { n1: 6, n2: 9, hint: 'Tách 6 = 5 + 1. Ta có: 9 + 1 = 10; 10 + 5 = 15' },
    { n1: 8, n2: 8, hint: 'Tách 8 = 2 + 6. Ta có: 8 + 2 = 10; 10 + 6 = 16' },
    { n1: 9, n2: 8, hint: 'Tách 8 = 1 + 7. Ta có: 9 + 1 = 10; 10 + 7 = 17' },
    { n1: 7, n2: 9, hint: 'Tách 7 = 6 + 1. Ta có: 9 + 1 = 10; 10 + 6 = 16' },
  ];

  const subtractionPool = [
    { n1: 11, n2: 5, hint: 'Tách 5 = 1 + 4. Ta có: 11 - 1 = 10; 10 - 4 = 6' },
    { n1: 12, n2: 7, hint: 'Tách 7 = 2 + 5. Ta có: 12 - 2 = 10; 10 - 5 = 5' },
    { n1: 13, n2: 8, hint: 'Tách 8 = 3 + 5. Ta có: 13 - 3 = 10; 10 - 5 = 5' },
    { n1: 14, n2: 6, hint: 'Tách 6 = 4 + 2. Ta có: 14 - 4 = 10; 10 - 2 = 8' },
    { n1: 15, n2: 9, hint: 'Tách 9 = 5 + 4. Ta có: 15 - 5 = 10; 10 - 4 = 6' },
    { n1: 16, n2: 8, hint: 'Tách 8 = 6 + 2. Ta có: 16 - 6 = 10; 10 - 2 = 8' },
    { n1: 17, n2: 9, hint: 'Tách 9 = 7 + 2. Ta có: 17 - 7 = 10; 10 - 2 = 8' },
    { n1: 13, n2: 7, hint: 'Tách 7 = 3 + 4. Ta có: 13 - 3 = 10; 10 - 4 = 6' },
    { n1: 15, n2: 8, hint: 'Tách 8 = 5 + 3. Ta có: 15 - 5 = 10; 10 - 3 = 7' },
    { n1: 14, n2: 9, hint: 'Tách 9 = 4 + 5. Ta có: 14 - 4 = 10; 10 - 5 = 5' },
    { n1: 11, n2: 8, hint: 'Tách 8 = 1 + 7. Ta có: 11 - 1 = 10; 10 - 7 = 3' },
    { n1: 12, n2: 9, hint: 'Tách 9 = 2 + 7. Ta có: 12 - 2 = 10; 10 - 7 = 3' },
    { n1: 16, n2: 7, hint: 'Tách 7 = 6 + 1. Ta có: 16 - 6 = 10; 10 - 1 = 9' },
    { n1: 14, n2: 5, hint: 'Tách 5 = 4 + 1. Ta có: 14 - 4 = 10; 10 - 1 = 9' },
    { n1: 18, n2: 9, hint: 'Tách 9 = 8 + 1. Ta có: 18 - 8 = 10; 10 - 1 = 9' }
  ];

  // Trộn và lấy 5 câu cộng + 5 câu trừ ngẫu nhiên
  const shuffledAdd = [...additionPool].sort(() => 0.5 - Math.random()).slice(0, 5);
  const shuffledSub = [...subtractionPool].sort(() => 0.5 - Math.random()).slice(0, 5);
  const combined = [...shuffledAdd.map(a => ({ ...a, op: '+' as const })), ...shuffledSub.map(s => ({ ...s, op: '-' as const }))]
    .sort(() => 0.5 - Math.random());

  combined.forEach((item, idx) => {
    const isAdd = item.op === '+';
    const correct = isAdd ? item.n1 + item.n2 : item.n1 - item.n2;
    
    // Tạo 3 đáp án sai hợp lý (quanh đáp án đúng)
    const distractors = new Set<number>();
    const offsets = [-2, -1, 1, 2, -3, 3];
    for (const offset of offsets.sort(() => 0.5 - Math.random())) {
      const val = correct + offset;
      if (val >= 0 && val <= 20 && val !== correct) {
        distractors.add(val);
      }
      if (distractors.size === 3) break;
    }
    while (distractors.size < 3) {
      const randVal = Math.floor(Math.random() * 20);
      if (randVal !== correct) distractors.add(randVal);
    }

    const options = [correct, ...Array.from(distractors)].sort(() => 0.5 - Math.random());

    questions.push({
      id: idx + 1,
      expression: `${item.n1} ${item.op} ${item.n2} = ?`,
      num1: item.n1,
      op: item.op,
      num2: item.n2,
      correctAnswer: correct,
      options,
      hint: item.hint
    });
  });

  return questions;
}

// Âm thanh Web Audio API nhẹ nhàng, không phụ thuộc file ngoài
function playTone(type: 'correct' | 'wrong' | 'victory') {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();

    if (type === 'correct') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.15); // A5
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.25);
      osc.start();
      osc.stop(ctx.currentTime + 0.25);
    } else if (type === 'wrong') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(260, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(180, ctx.currentTime + 0.2);
      gain.gain.setValueAtTime(0.2, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.2);
      osc.start();
      osc.stop(ctx.currentTime + 0.2);
    } else if (type === 'victory') {
      const notes = [523.25, 659.25, 783.99, 1046.50]; // C5, E5, G5, C6
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, ctx.currentTime + idx * 0.12);
        gain.gain.setValueAtTime(0.3, ctx.currentTime + idx * 0.12);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + idx * 0.12 + 0.35);
        osc.start(ctx.currentTime + idx * 0.12);
        osc.stop(ctx.currentTime + idx * 0.12 + 0.35);
      });
    }
  } catch (e) {
    // Web Audio không hỗ trợ thì bỏ qua âm thanh mượt mà
  }
}

export const MathConquestGame: React.FC<MathConquestGameProps> = ({
  user,
  classId = '38546e64-1664-4fed-b1ca-82fbe5e2d194',
  mode,
  onClose,
  onScoreEarned
}) => {
  // Trò chơi vào là mở trực tiếp Câu 1 ngay lập tức, không qua màn hình chờ
  const [questions, setQuestions] = useState<Question[]>(() => generateQuestions());
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedAnswer, setSelectedAnswer] = useState<number | null>(null);
  const [isAnswerChecked, setIsAnswerChecked] = useState(false);
  const [isCorrect, setIsCorrect] = useState(false);
  
  // Thành tích & Điểm số
  const [correctCount, setCorrectCount] = useState(0);
  const [streak, setStreak] = useState(0);
  const [maxStreak, setMaxStreak] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [isGameOver, setIsGameOver] = useState(false);
  const [elapsedTime, setElapsedTime] = useState(0);
  const [isSavingScore, setIsSavingScore] = useState(false);
  const [savedSuccessMsg, setSavedSuccessMsg] = useState<string | null>(null);
  const [answeredCount, setAnsweredCount] = useState(0);
  const [wrongInfo, setWrongInfo] = useState<{ question: Question; chosen: number } | null>(null);

  const timerRef = useRef<any>(null);

  // Đếm thời gian chơi
  useEffect(() => {
    if (!isGameOver) {
      timerRef.current = setInterval(() => {
        setElapsedTime(prev => prev + 1);
      }, 1000);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [isGameOver]);

  const currentQ = questions[currentIndex] || questions[0];

  // Xử lý chọn đáp án: Đúng → câu tiếp theo; Sai → dừng trò chơi ngay
  const handleSelectOption = (chosen: number) => {
    if (isAnswerChecked || isGameOver) return;

    setSelectedAnswer(chosen);
    setIsAnswerChecked(true);

    const correct = chosen === currentQ.correctAnswer;
    setIsCorrect(correct);
    setAnsweredCount(currentIndex + 1);

    if (correct) {
      if (soundEnabled) playTone('correct');
      confetti({ particleCount: 35, spread: 55, origin: { y: 0.7 } });
      const newStreak = streak + 1;
      setStreak(newStreak);
      if (newStreak > maxStreak) setMaxStreak(newStreak);
      const newCorrect = correctCount + 1;
      setCorrectCount(newCorrect);
      const isLast = currentIndex >= questions.length - 1;

      setTimeout(() => {
        if (isLast) {
          finishGame(newCorrect, currentIndex + 1, null);
        } else {
          setCurrentIndex(prev => prev + 1);
          setSelectedAnswer(null);
          setIsAnswerChecked(false);
          setIsCorrect(false);
        }
      }, 900);
    } else {
      if (soundEnabled) playTone('wrong');
      setStreak(0);
      const wrong = { question: currentQ, chosen };
      setWrongInfo(wrong);
      // Cho bé nhìn thấy đáp án đúng/sai 1.2 giây rồi dừng trò chơi
      setTimeout(() => finishGame(correctCount, currentIndex + 1, wrong), 1200);
    }
  };

  // Kết thúc lượt chơi và lưu kết quả vào bảng thành tích
  const finishGame = async (
    finalCorrect: number,
    completed: number,
    wrong: { question: Question; chosen: number } | null
  ) => {
    setIsGameOver(true);
    if (timerRef.current) clearInterval(timerRef.current);
    if (!wrong) {
      if (soundEnabled) playTone('victory');
      confetti({ particleCount: 100, spread: 80, origin: { y: 0.5 } });
    }

    // Tính điểm thưởng: Mỗi câu đúng được 2 điểm thi đua và 1 sao
    const earnedPoints = finalCorrect * 2;
    const earnedStars = finalCorrect;

    // Lưu lịch sử lượt chơi tại thiết bị (bảng thành tích cá nhân)
    try {
      const historyKey = `math_conquest_history_${user?.id || 'guest'}`;
      const history = JSON.parse(localStorage.getItem(historyKey) || '[]');
      history.unshift({
        date: new Date().toISOString(),
        mode,
        completed,
        correct: finalCorrect,
        stars: earnedStars,
        time: elapsedTime,
        wrong: wrong ? `${wrong.question.num1} ${wrong.question.op} ${wrong.question.num2} = ${wrong.question.correctAnswer} (bé chọn ${wrong.chosen})` : null
      });
      localStorage.setItem(historyKey, JSON.stringify(history.slice(0, 50)));
    } catch (e) {
      console.warn('Không lưu được lịch sử lượt chơi:', e);
    }

    if (finalCorrect === 0) return;

    // Lưu điểm nếu là chế độ chính thức và có tài khoản học sinh
    if (mode === 'official' && user?.id) {
      setIsSavingScore(true);
      try {
        await addStudentPointLog({
          class_id: classId,
          student_id: user.id,
          student_name: user.full_name,
          points_change: earnedPoints,
          stars_change: earnedStars,
          reason: `Trò chơi Bé Chinh Phục Toán Học: đúng ${finalCorrect}/${questions.length} câu${wrong ? ' (dừng do trả lời sai)' : ''}`,
          icon: '🏆',
          type: 'reward'
        });

        const successText = `🎉 Đã cộng +${earnedPoints} điểm thi đua & ${earnedStars} ⭐ vào tài khoản của em!`;
        setSavedSuccessMsg(successText);
        if (onScoreEarned) {
          onScoreEarned(earnedPoints, earnedStars, `Game Bé Chinh Phục Toán Học (${finalCorrect}/10)`);
        }
      } catch (err) {
        console.warn('Lỗi ghi nhận điểm game vào CSDL:', err);
        // Lưu offline vào LocalStorage để đảm bảo quyền lợi
        const localKey = `toan_cung_em_game_score_${user.id}`;
        localStorage.setItem(localKey, JSON.stringify({
          game: 'Bé Chinh Phục Toán Học',
          score: earnedPoints,
          stars: earnedStars,
          time: new Date().toISOString()
        }));
        setSavedSuccessMsg(`✓ Đã lưu thành tích cục bộ: +${earnedPoints} điểm & ${earnedStars} ⭐!`);
      } finally {
        setIsSavingScore(false);
      }
    } else {
      // Chế độ luyện tập hoặc khách ẩn danh
      localStorage.setItem('math_conquest_guest_best', JSON.stringify({
        correctCount: finalCorrect,
        total: questions.length,
        time: elapsedTime,
        date: new Date().toISOString()
      }));
    }
  };

  // Khởi động lại lượt chơi mới
  const handleRestart = () => {
    setQuestions(generateQuestions());
    setCurrentIndex(0);
    setSelectedAnswer(null);
    setIsAnswerChecked(false);
    setIsCorrect(false);
    setCorrectCount(0);
    setStreak(0);
    setMaxStreak(0);
    setIsGameOver(false);
    setElapsedTime(0);
    setSavedSuccessMsg(null);
    setAnsweredCount(0);
    setWrongInfo(null);
  };

  // Xác định danh hiệu dựa trên kết quả
  const getBadgeInfo = () => {
    if (correctCount === 10) return { title: '👑 Thần Đồng Toán Học Cực Đỉnh', color: 'from-amber-400 to-yellow-500', stars: '⭐⭐⭐⭐⭐' };
    if (correctCount >= 8) return { title: '🎖️ Dũng Sĩ Phép Tính Xuất Sắc', color: 'from-emerald-400 to-teal-500', stars: '⭐⭐⭐⭐' };
    if (correctCount >= 5) return { title: '🌟 Ngôi Sao Toán Học Chăm Chỉ', color: 'from-blue-400 to-indigo-500', stars: '⭐⭐⭐' };
    return { title: '🌱 Mầm Non Toán Học Đang Tiến Bộ', color: 'from-purple-400 to-pink-500', stars: '⭐⭐' };
  };

  const badge = getBadgeInfo();

  return (
    <div className="fixed inset-0 bg-slate-900/85 backdrop-blur-md z-50 flex items-center justify-center p-3 sm:p-4 animate-fadeIn">
      <div className="bg-gradient-to-b from-amber-50 to-orange-50 rounded-3xl border-4 border-amber-300 w-full max-w-3xl max-h-[92vh] shadow-2xl flex flex-col overflow-hidden">
        
        {/* THANH ĐIỀU HƯỚNG TRÊN CÙNG CỦA GAME */}
        <div className="p-3.5 sm:p-4 bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 text-white flex items-center justify-between shadow-md">
          <div className="flex items-center gap-2 sm:gap-3">
            <span className="text-2xl sm:text-3xl">🏆</span>
            <div>
              <h3 className="font-black text-sm sm:text-base tracking-wide flex items-center gap-2">
                BÉ CHINH PHỤC TOÁN HỌC
                <span className="hidden sm:inline-block text-[10px] font-black bg-white/20 px-2 py-0.5 rounded-lg border border-white/30">
                  Toán Lớp 2 • Phạm vi 20
                </span>
              </h3>
              <p className="text-[11px] text-amber-100 font-extrabold flex items-center gap-2">
                <span>{user?.full_name ? `Học sinh: ${user.full_name}` : 'Chế độ: Học sinh trải nghiệm'}</span>
                <span>•</span>
                <span className="bg-amber-700/60 px-2 py-0.5 rounded-md">
                  {mode === 'official' ? '🎯 Tính Điểm' : '🔄 Luyện Tập'}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setSoundEnabled(!soundEnabled)}
              className="p-2 bg-white/20 hover:bg-white/30 rounded-xl text-white transition-all cursor-pointer"
              title={soundEnabled ? 'Tắt âm thanh' : 'Bật âm thanh'}
            >
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4 opacity-60" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 bg-rose-500 hover:bg-rose-600 rounded-xl text-white font-black transition-all cursor-pointer shadow-md"
              title="Đóng game và quay về Kho trò chơi"
            >
              ✕
            </button>
          </div>
        </div>

        {/* NỘI DUNG CHÍNH CỦA TRÒ CHƠI */}
        <div className="p-4 sm:p-6 overflow-y-auto flex-1 flex flex-col justify-between space-y-4">
          
          {!isGameOver ? (
            <>
              {/* THANH THỐNG KÊ TIẾN TRÌNH & SAO TÍCH LŨY */}
              <div className="flex items-center justify-between gap-2 p-3 bg-white rounded-2xl border-2 border-amber-200 shadow-xs text-xs font-black">
                <div className="flex items-center gap-1.5 text-amber-900">
                  <span className="text-base">📝</span>
                  <span>Câu {currentIndex + 1} / {questions.length}</span>
                </div>

                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-1 text-amber-600 bg-amber-50 px-2.5 py-1 rounded-xl border border-amber-200">
                    <Star className="w-4 h-4 fill-amber-400 text-amber-500" />
                    <span>{correctCount} Sao</span>
                  </div>

                  {streak > 1 && (
                    <div className="flex items-center gap-1 text-rose-600 bg-rose-50 px-2.5 py-1 rounded-xl border border-rose-200 animate-pulse">
                      <Flame className="w-4 h-4 fill-rose-500 text-rose-500" />
                      <span>{streak} liên tiếp!</span>
                    </div>
                  )}

                  <div className="text-slate-500 font-bold hidden sm:block">
                    ⏱️ {elapsedTime}s
                  </div>
                </div>
              </div>

              {/* THANH TIẾN TRÌNH (PROGRESS BAR) */}
              <div className="w-full bg-amber-100 rounded-full h-2.5 overflow-hidden border border-amber-200">
                <div 
                  className="bg-gradient-to-r from-amber-400 to-orange-500 h-2.5 rounded-full transition-all duration-300"
                  style={{ width: `${((currentIndex + 1) / questions.length) * 100}%` }}
                />
              </div>

              {/* KHU VỰC CÂU HỎI CHÍNH */}
              <div className="p-6 sm:p-8 bg-white rounded-3xl border-3 border-amber-300 shadow-md text-center space-y-4 my-auto">
                <span className="text-xs font-black text-amber-800 uppercase tracking-wider bg-amber-100 px-3 py-1 rounded-full border border-amber-200 inline-block">
                  🎯 Hãy tính kết quả của phép tính sau:
                </span>

                <div className="text-4xl sm:text-6xl font-black text-slate-900 tracking-wider py-2 font-mono flex items-center justify-center gap-3">
                  <span className="text-amber-600">{currentQ.num1}</span>
                  <span className="text-orange-500">{currentQ.op}</span>
                  <span className="text-amber-600">{currentQ.num2}</span>
                  <span className="text-slate-400">=</span>
                  <span className="w-16 h-16 sm:w-20 sm:h-20 bg-amber-50 border-3 border-dashed border-amber-400 rounded-2xl flex items-center justify-center text-amber-700 shadow-inner">
                    {selectedAnswer !== null ? selectedAnswer : '?'}
                  </span>
                </div>

                {/* HÌNH ẢNH TRỢ GIÚP MINH HỌA DÀNH CHO HỌC SINH LỚP 2 */}
                <div className="flex flex-wrap items-center justify-center gap-1.5 max-w-md mx-auto pt-1">
                  <div className="flex items-center gap-1 bg-amber-50 px-2.5 py-1 rounded-xl border border-amber-200 text-xs font-extrabold text-amber-900">
                    <span>🍎 {currentQ.num1} quả</span>
                    <span>{currentQ.op}</span>
                    <span>🍏 {currentQ.num2} quả</span>
                  </div>
                </div>
              </div>

              {/* KHU VỰC 4 THẺ ĐÁP ÁN ĐỂ HỌC SINH NHẤN CHỌN */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {currentQ.options.map((opt, oIdx) => {
                  let btnStyle = 'bg-white hover:bg-amber-50 text-slate-800 border-2 border-amber-200 hover:border-amber-400';
                  
                  if (isAnswerChecked) {
                    if (opt === currentQ.correctAnswer) {
                      btnStyle = 'bg-emerald-500 text-white border-2 border-emerald-600 font-black shadow-lg scale-105';
                    } else if (opt === selectedAnswer && !isCorrect) {
                      btnStyle = 'bg-rose-500 text-white border-2 border-rose-600 font-black opacity-80';
                    } else {
                      btnStyle = 'bg-slate-100 text-slate-400 border-slate-200 opacity-50';
                    }
                  }

                  return (
                    <button
                      key={oIdx}
                      type="button"
                      disabled={isAnswerChecked}
                      onClick={() => handleSelectOption(opt)}
                      className={`py-4 sm:py-5 px-3 rounded-2xl font-black text-2xl sm:text-3xl shadow transition-all duration-150 transform active:scale-95 cursor-pointer flex flex-col items-center justify-center gap-1 ${btnStyle}`}
                    >
                      <span>{opt}</span>
                    </button>
                  );
                })}
              </div>

              {/* KHUNG GỢI Ý & PHẢN HỒI KHI TRẢ LỜI */}
              {isAnswerChecked && (
                <div className={`p-4 rounded-2xl border-2 text-xs font-bold animate-fadeIn flex flex-col sm:flex-row items-center justify-between gap-3 ${
                  isCorrect 
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-950' 
                    : 'bg-amber-50 border-amber-300 text-amber-950'
                }`}>
                  <div className="flex items-center gap-2.5 text-left">
                    {isCorrect ? (
                      <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0" />
                    ) : (
                      <XCircle className="w-6 h-6 text-rose-500 shrink-0" />
                    )}
                    <div>
                      <p className="font-black text-sm">
                        {isCorrect ? '🎉 Xuất sắc! Bé đã trả lời rất chính xác!' : '💡 Cố lên nào! Cùng xem cách tính nhé:'}
                      </p>
                      <p className="text-slate-700 mt-0.5">
                        {currentQ.hint}
                      </p>
                    </div>
                  </div>

                  {!isCorrect && (
                    <span className="px-4 py-2 bg-rose-100 text-rose-700 rounded-xl font-black text-xs shrink-0">
                      ⛔ Trò chơi dừng lại
                    </span>
                  )}
                </div>
              )}
            </>
          ) : (
            /* MÀN HÌNH TỔNG KẾT */
            <div className="p-6 sm:p-8 bg-white rounded-3xl border-3 border-amber-300 shadow-xl text-center space-y-6 my-auto animate-fadeIn">
              
              <div className="w-20 h-20 bg-gradient-to-tr from-amber-400 to-yellow-300 rounded-3xl flex items-center justify-center text-4xl mx-auto shadow-lg border-2 border-yellow-200">
                {wrongInfo ? '💪' : '🏆'}
              </div>

              <div className="space-y-2">
                <span className="text-xs font-black text-amber-800 uppercase tracking-widest bg-amber-100 px-3 py-1 rounded-full border border-amber-200">
                  {wrongInfo ? '⛔ KẾT THÚC LƯỢT CHƠI' : '🎉 HOÀN THÀNH THỬ THÁCH'}
                </span>
                <h2 className="text-2xl sm:text-3xl font-black text-slate-900">
                  Bé Chinh Phục Toán Học
                </h2>
                <div className={`p-2.5 bg-gradient-to-r ${badge.color} text-white font-black text-sm sm:text-base rounded-2xl max-w-sm mx-auto shadow-md`}>
                  {badge.title}
                </div>
                <div className="text-xl tracking-widest pt-1">
                  {badge.stars}
                </div>
              </div>

              {/* BẢNG TỔNG KẾT KẾT QUẢ */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 max-w-lg mx-auto">
                <div className="p-3 bg-amber-50 rounded-2xl border border-amber-200">
                  <span className="text-[10px] font-bold text-slate-500 block uppercase">Câu đã làm</span>
                  <span className="text-xl font-black text-amber-900">{answeredCount} / {questions.length}</span>
                </div>
                <div className="p-3 bg-amber-50 rounded-2xl border border-amber-200">
                  <span className="text-[10px] font-bold text-slate-500 block uppercase">Trả lời đúng</span>
                  <span className="text-xl font-black text-emerald-700">{correctCount} câu</span>
                </div>
                <div className="p-3 bg-amber-50 rounded-2xl border border-amber-200">
                  <span className="text-[10px] font-bold text-slate-500 block uppercase">Tổng số sao</span>
                  <span className="text-xl font-black text-yellow-600">{correctCount} ⭐</span>
                </div>
                <div className="p-3 bg-amber-50 rounded-2xl border border-amber-200">
                  <span className="text-[10px] font-bold text-slate-500 block uppercase">Thời gian</span>
                  <span className="text-xl font-black text-slate-700">{elapsedTime}s</span>
                </div>
              </div>

              {/* CÂU TRẢ LỜI SAI & ĐÁP ÁN ĐÚNG */}
              {wrongInfo && (
                <div className="p-4 bg-rose-50 border-2 border-rose-200 rounded-2xl max-w-md mx-auto text-left space-y-1.5">
                  <p className="text-xs font-black text-rose-700 uppercase">❌ Câu bé trả lời sai (Câu {answeredCount})</p>
                  <p className="text-2xl font-black text-slate-800 font-mono">
                    {wrongInfo.question.num1} {wrongInfo.question.op} {wrongInfo.question.num2} = <span className="line-through text-rose-500">{wrongInfo.chosen}</span>{' '}
                    <span className="text-emerald-600">{wrongInfo.question.correctAnswer}</span>
                  </p>
                  <p className="text-xs font-bold text-slate-700">
                    ✅ Đáp án đúng: <b className="text-emerald-700">{wrongInfo.question.correctAnswer}</b>
                  </p>
                  <p className="text-xs text-slate-600">💡 {wrongInfo.question.hint}</p>
                </div>
              )}


              {/* THÔNG BÁO GHI ĐIỂM HỌC SINH */}
              {isSavingScore ? (
                <p className="text-xs font-bold text-amber-700 animate-pulse">
                  ⏳ Đang đồng bộ điểm thưởng vào Bảng xếp hạng Lớp Hai 14...
                </p>
              ) : savedSuccessMsg ? (
                <div className="p-3 bg-emerald-50 border-2 border-emerald-300 rounded-2xl text-xs font-extrabold text-emerald-950 max-w-md mx-auto">
                  {savedSuccessMsg}
                </div>
              ) : (
                <p className="text-xs font-extrabold text-slate-500">
                  {user?.full_name ? `Học sinh: ${user.full_name} • Lớp Hai 14` : 'Chế độ luyện tập: Điểm lưu tại thiết bị'}
                </p>
              )}

              {/* NÚT HÀNH ĐỘNG KẾT THÚC */}
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleRestart}
                  className="w-full sm:w-auto px-6 py-3 bg-amber-500 hover:bg-amber-600 text-white font-extrabold text-xs rounded-2xl shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer uppercase"
                >
                  <span>🔄 Chơi Lại</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full sm:w-auto px-6 py-3 bg-slate-800 hover:bg-slate-900 text-white font-extrabold text-xs rounded-2xl shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer uppercase"
                >
                  <span>🏠 Về Kho Trò Chơi</span>
                </button>
              </div>

            </div>
          )}

        </div>

      </div>
    </div>
  );
};

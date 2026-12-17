import React, { useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { Volume2, VolumeX } from 'lucide-react';
import { UserProfile } from '../../types';
import { addStudentPointLog } from '../../services/supabase';

export interface FroggyJumpGameProps {
  user: UserProfile | null;
  classId?: string;
  mode: 'official' | 'practice';
  onClose: () => void;
  onScoreEarned?: (points: number, stars: number, reason: string) => void;
}

interface FrogQuestion {
  a: number;
  op: '+' | '-';
  b: number;
  answer: number;
  options: number[];
}

const TOTAL_QUESTIONS = 15;
const MAX_LIVES = 3;
const GAME_NAME = 'Chú ếch nhảy';

const shuffle = <T,>(arr: T[]): T[] => [...arr].sort(() => Math.random() - 0.5);

// Bảng cộng, bảng trừ trong phạm vi 20 (Toán 2): a + b ≤ 20, ưu tiên phép tính qua 10
function buildQuestions(): FrogQuestion[] {
  const pool: Omit<FrogQuestion, 'options'>[] = [];
  for (let a = 2; a <= 9; a++) {
    for (let b = 2; b <= 9; b++) {
      if (a + b > 10) {
        pool.push({ a, op: '+', b, answer: a + b });
        pool.push({ a: a + b, op: '-', b, answer: a });
      }
    }
  }
  return shuffle(pool).slice(0, TOTAL_QUESTIONS).map(q => {
    const wrong = new Set<number>();
    for (const d of shuffle([-3, -2, -1, 1, 2, 3])) {
      const v = q.answer + d;
      if (v >= 0 && v <= 20) wrong.add(v);
      if (wrong.size === 2) break;
    }
    return { ...q, options: shuffle([q.answer, ...wrong]) };
  });
}

function beep(kind: 'jump' | 'splash' | 'win', enabled: boolean) {
  if (!enabled) return;
  try {
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    const ctx = new Ctx();
    const notes = kind === 'jump' ? [523, 784] : kind === 'splash' ? [300, 150] : [523, 659, 784, 1047];
    notes.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = kind === 'splash' ? 'triangle' : 'sine';
      osc.frequency.value = f;
      osc.connect(gain);
      gain.connect(ctx.destination);
      const t = ctx.currentTime + i * 0.11;
      gain.gain.setValueAtTime(0.22, t);
      gain.gain.exponentialRampToValueAtTime(0.01, t + 0.25);
      osc.start(t);
      osc.stop(t + 0.25);
    });
  } catch (e) {
    console.warn('Không phát được âm thanh:', e);
  }
}

type PadState = 'idle' | 'correct' | 'wrong';

export const FroggyJumpGame: React.FC<FroggyJumpGameProps> = ({
  user,
  classId = '38546e64-1664-4fed-b1ca-82fbe5e2d194',
  mode,
  onClose,
  onScoreEarned
}) => {
  const [questions, setQuestions] = useState<FrogQuestion[]>(buildQuestions);
  const [index, setIndex] = useState(0);
  const [lives, setLives] = useState(MAX_LIVES);
  const [correct, setCorrect] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [padState, setPadState] = useState<PadState>('idle');
  const [mistakes, setMistakes] = useState<{ q: FrogQuestion; chosen: number }[]>([]);
  const [isOver, setIsOver] = useState(false);
  const [sound, setSound] = useState(true);
  const [seconds, setSeconds] = useState(0);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (isOver) return;
    timer.current = setInterval(() => setSeconds(s => s + 1), 1000);
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [isOver]);

  const q = questions[index];

  const finish = async (finalCorrect: number, finalMistakes: typeof mistakes) => {
    setIsOver(true);
    const won = finalCorrect === TOTAL_QUESTIONS;
    if (won) {
      beep('win', sound);
      confetti({ particleCount: 120, spread: 90, origin: { y: 0.5 } });
    }
    const points = finalCorrect * 2;
    const stars = finalCorrect;
    try {
      const key = `froggy_history_${user?.id || 'guest'}`;
      const history = JSON.parse(localStorage.getItem(key) || '[]');
      history.unshift({ date: new Date().toISOString(), mode, correct: finalCorrect, mistakes: finalMistakes.length, time: seconds });
      localStorage.setItem(key, JSON.stringify(history.slice(0, 50)));
    } catch (e) {
      console.warn('Không lưu được lịch sử:', e);
    }
    if (mode !== 'official' || !user?.id || finalCorrect === 0) return;
    try {
      const reason = `Trò chơi ${GAME_NAME}: đúng ${finalCorrect}/${TOTAL_QUESTIONS} câu`;
      await addStudentPointLog({
        class_id: classId,
        student_id: user.id,
        student_name: user.full_name,
        points_change: points,
        stars_change: stars,
        reason,
        icon: '🐸',
        type: 'reward'
      });
      setSaveMsg(`🎉 Đã cộng +${points} điểm thi đua & ${stars} ⭐ vào tài khoản của em!`);
      onScoreEarned?.(points, stars, reason);
    } catch (err) {
      console.warn('Lỗi lưu điểm Chú ếch nhảy:', err);
      setSaveMsg('⚠️ Chưa lưu được điểm, em hãy báo thầy cô nhé!');
    }
  };

  const handlePick = (value: number) => {
    if (picked !== null || isOver) return;
    setPicked(value);
    const isRight = value === q.answer;
    const isLast = index === TOTAL_QUESTIONS - 1;

    if (isRight) {
      setPadState('correct');
      beep('jump', sound);
      const newCorrect = correct + 1;
      setCorrect(newCorrect);
      setTimeout(() => {
        if (isLast) return finish(newCorrect, mistakes);
        setIndex(i => i + 1);
        setPicked(null);
        setPadState('idle');
      }, 900);
    } else {
      setPadState('wrong');
      beep('splash', sound);
      const newLives = lives - 1;
      const newMistakes = [...mistakes, { q, chosen: value }];
      setLives(newLives);
      setMistakes(newMistakes);
      setTimeout(() => {
        if (newLives <= 0 || isLast) return finish(correct, newMistakes);
        setIndex(i => i + 1);
        setPicked(null);
        setPadState('idle');
      }, 1400);
    }
  };

  const restart = () => {
    setQuestions(buildQuestions());
    setIndex(0);
    setLives(MAX_LIVES);
    setCorrect(0);
    setPicked(null);
    setPadState('idle');
    setMistakes([]);
    setIsOver(false);
    setSeconds(0);
    setSaveMsg(null);
  };

  const badge =
    correct === TOTAL_QUESTIONS ? '👑 Ếch Vàng Toán Học'
    : correct >= 11 ? '🥇 Ếch Nhảy Siêu Đẳng'
    : correct >= 6 ? '🌟 Ếch Con Chăm Chỉ'
    : '🌱 Nòng Nọc Đang Lớn';

  return (
    <div className="fixed inset-0 bg-slate-900/85 backdrop-blur-md z-50 flex items-center justify-center p-3 sm:p-4">
      <div className="bg-gradient-to-b from-lime-50 to-emerald-50 rounded-3xl border-4 border-lime-400 w-full max-w-3xl max-h-[92vh] shadow-2xl flex flex-col overflow-hidden">

        {/* HEADER */}
        <div className="p-3.5 sm:p-4 bg-gradient-to-r from-lime-600 via-green-600 to-emerald-600 text-white flex items-center justify-between">
          <div className="flex items-center gap-2 sm:gap-3">
            <span className="text-3xl">🐸</span>
            <div>
              <h3 className="font-black text-sm sm:text-base tracking-wide">CHÚ ẾCH NHẢY</h3>
              <p className="text-[11px] text-lime-100 font-extrabold">
                {user?.full_name ? `Học sinh: ${user.full_name}` : 'Học sinh trải nghiệm'} • {mode === 'official' ? '🎯 Tính điểm' : '🔄 Luyện tập'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setSound(!sound)} className="p-2 bg-white/20 hover:bg-white/30 rounded-xl cursor-pointer" title={sound ? 'Tắt âm thanh' : 'Bật âm thanh'}>
              {sound ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4 opacity-60" />}
            </button>
            <button type="button" onClick={onClose} className="p-2 px-3 bg-rose-500 hover:bg-rose-600 rounded-xl font-black cursor-pointer" title="Về kho trò chơi">✕</button>
          </div>
        </div>

        <div className="p-4 sm:p-6 overflow-y-auto flex-1 space-y-4">
          {!isOver ? (
            <>
              {/* THANH TRẠNG THÁI */}
              <div className="flex items-center justify-between p-3 bg-white rounded-2xl border-2 border-lime-200 text-xs font-black">
                <span className="text-green-900">🪷 Lá sen {index + 1} / {TOTAL_QUESTIONS}</span>
                <span className="text-lg tracking-wider" title="Số mạng còn lại">
                  {Array.from({ length: MAX_LIVES }, (_, i) => (i < lives ? '❤️' : '🤍')).join('')}
                </span>
                <span className="text-amber-600">⭐ {correct}</span>
                <span className="text-slate-500 hidden sm:inline">⏱️ {seconds}s</span>
              </div>

              {/* CÂU HỎI */}
              <div className="p-5 bg-white rounded-3xl border-2 border-lime-300 text-center">
                <p className="text-xs font-black text-green-800 uppercase mb-2">Giúp chú ếch nhảy lên lá sen có đáp án đúng!</p>
                <p className="text-5xl sm:text-6xl font-black text-green-700 font-mono">
                  {q.a} {q.op} {q.b} = <span className="text-amber-500">{picked ?? '?'}</span>
                </p>
              </div>

              {/* AO NƯỚC & LÁ SEN */}
              <div className="relative rounded-3xl bg-gradient-to-b from-sky-300 to-sky-500 border-4 border-sky-200 pt-24 pb-6 px-3 overflow-hidden">
                <div className="absolute left-1/2 top-3 -translate-x-1/2">
                  <div
                    className={`text-6xl transition-all duration-500 ${
                      padState === 'correct' ? 'scale-125 -translate-y-2' : padState === 'wrong' ? 'translate-y-24 opacity-0' : 'animate-bounce'
                    }`}
                  >
                    🐸
                  </div>
                </div>
                {padState === 'wrong' && <div className="absolute left-1/2 top-24 -translate-x-1/2 text-4xl animate-ping">💦</div>}

                <div className="grid grid-cols-3 gap-3 sm:gap-6">
                  {q.options.map(opt => {
                    let style = 'bg-green-500 hover:bg-green-400 border-green-700 hover:-translate-y-1';
                    if (picked !== null) {
                      if (opt === q.answer) style = 'bg-emerald-400 border-yellow-300 ring-4 ring-yellow-300 scale-105';
                      else if (opt === picked) style = 'bg-rose-400 border-rose-700 opacity-70';
                      else style = 'bg-green-700/60 border-green-800 opacity-50';
                    }
                    return (
                      <button
                        key={opt}
                        type="button"
                        disabled={picked !== null}
                        onClick={() => handlePick(opt)}
                        className={`h-24 sm:h-28 rounded-[50%] border-b-8 text-white text-4xl sm:text-5xl font-black shadow-lg transition-all cursor-pointer ${style}`}
                        aria-label={`Lá sen số ${opt}`}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
              </div>

              {padState === 'wrong' && (
                <p className="text-center text-sm font-black text-rose-600">
                  Ùm! Chú ếch rơi xuống nước rồi. Đáp án đúng là <span className="text-emerald-600">{q.answer}</span>
                </p>
              )}
            </>
          ) : (
            /* TỔNG KẾT */
            <div className="p-6 bg-white rounded-3xl border-2 border-lime-300 text-center space-y-5">
              <div className="text-6xl">{lives > 0 ? '🏆' : '🐸💦'}</div>
              <span className="inline-block text-xs font-black text-green-800 bg-lime-100 px-3 py-1 rounded-full border border-lime-300">
                {lives > 0 ? '🎉 CHÚ ẾCH ĐÃ VỀ ĐÍCH' : '⛔ HẾT MẠNG RỒI'}
              </span>
              <div className="p-2.5 bg-gradient-to-r from-lime-500 to-emerald-600 text-white font-black rounded-2xl max-w-xs mx-auto">{badge}</div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 max-w-lg mx-auto">
                {[
                  ['Câu đã làm', `${correct + mistakes.length} / ${TOTAL_QUESTIONS}`],
                  ['Trả lời đúng', `${correct} câu`],
                  ['Tổng số sao', `${correct} ⭐`],
                  ['Thời gian', `${seconds}s`]
                ].map(([label, value]) => (
                  <div key={label} className="p-3 bg-lime-50 rounded-2xl border border-lime-200">
                    <span className="text-[10px] font-bold text-slate-500 block uppercase">{label}</span>
                    <span className="text-xl font-black text-green-800">{value}</span>
                  </div>
                ))}
              </div>

              {mistakes.length > 0 && (
                <div className="p-4 bg-rose-50 border-2 border-rose-200 rounded-2xl max-w-md mx-auto text-left space-y-1">
                  <p className="text-xs font-black text-rose-700 uppercase">❌ Các câu bé trả lời sai</p>
                  {mistakes.map((m, i) => (
                    <p key={i} className="text-lg font-black font-mono text-slate-800">
                      {m.q.a} {m.q.op} {m.q.b} = <span className="line-through text-rose-500">{m.chosen}</span>{' '}
                      <span className="text-emerald-600">{m.q.answer}</span>
                    </p>
                  ))}
                </div>
              )}

              {saveMsg && <div className="p-3 bg-emerald-50 border-2 border-emerald-300 rounded-2xl text-xs font-extrabold text-emerald-900 max-w-md mx-auto">{saveMsg}</div>}

              <div className="flex flex-col sm:flex-row justify-center gap-3">
                <button type="button" onClick={restart} className="px-6 py-3 bg-lime-600 hover:bg-lime-700 text-white font-extrabold text-xs rounded-2xl shadow-lg cursor-pointer uppercase">🔄 Chơi lại</button>
                <button type="button" onClick={onClose} className="px-6 py-3 bg-slate-800 hover:bg-slate-900 text-white font-extrabold text-xs rounded-2xl shadow-lg cursor-pointer uppercase">🏠 Về kho trò chơi</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

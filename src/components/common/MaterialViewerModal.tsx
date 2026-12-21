import React from 'react';
import { LearningMaterial } from '../../types';
import { getMaterialBadgeLabel } from '../../utils/materialFilters';

interface MaterialViewerModalProps {
  material: LearningMaterial | null;
  onClose: () => void;
  onVideoEnded?: (material: LearningMaterial) => void;
}

export const MaterialViewerModal: React.FC<MaterialViewerModalProps> = ({
  material,
  onClose,
  onVideoEnded
}) => {
  if (!material) return null;

  const url = material.file_url || '';
  const lowerUrl = url.toLowerCase();
  const isVideo = material.file_type === 'video' || /\.(mp4|webm|mov)(\?|$)/i.test(lowerUrl);
  const isImage = material.file_type === 'image' || /\.(png|jpe?g|gif|webp|svg|bmp)(\?|$)/i.test(lowerUrl);
  const isPdf = lowerUrl.includes('.pdf');
  const isOffice = material.file_type === 'ppt' || material.file_type === 'word' || /\.(pptx?|docx?)(\?|$)/i.test(lowerUrl);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-5 bg-slate-900/85 backdrop-blur-sm animate-fadeIn"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-4xl max-h-[92vh] bg-white rounded-3xl border-4 border-amber-300 shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* NÚT DẤU X ĐỎ NỔI BẬT Ở GÓC TRÊN BÊN PHẢI */}
        <button
          type="button"
          onClick={onClose}
          className="absolute -top-3.5 -right-3.5 z-20 w-11 h-11 bg-rose-600 hover:bg-rose-700 text-white rounded-full border-4 border-white flex items-center justify-center text-lg font-black shadow-xl cursor-pointer transition-transform hover:scale-110 active:scale-95"
          title="Đóng và quay về trang Học liệu"
          aria-label="Đóng học liệu"
        >
          ✕
        </button>

        {/* THANH TIÊU ĐỀ HỌC LIỆU */}
        <div className="px-4 sm:px-5 py-3.5 bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 text-white rounded-t-[20px] flex items-center justify-between gap-3 pr-12">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="px-2.5 py-1 bg-white/25 text-white text-[11px] font-black rounded-xl shrink-0">
              {getMaterialBadgeLabel(material)}
            </span>
            <h3 className="font-black text-sm sm:text-base truncate">
              {material.title}
            </h3>
          </div>
        </div>

        {/* NỘI DUNG HÌNH ẢNH / VIDEO / TÀI LIỆU */}
        <div className="p-3 sm:p-5 overflow-y-auto flex-1 flex flex-col items-center justify-center bg-amber-50/40 rounded-b-[20px]">
          {isVideo ? (
            <video
              controls
              autoPlay
              src={url}
              onEnded={() => onVideoEnded?.(material)}
              className="w-full max-h-[75vh] rounded-2xl border-2 border-amber-300 bg-black shadow-lg"
            />
          ) : isImage ? (
            <img
              src={url}
              alt={material.title}
              className="max-h-[75vh] w-auto max-w-full rounded-2xl object-contain border-2 border-amber-200 bg-white shadow-md"
            />
          ) : isPdf ? (
            <iframe
              src={url}
              title={material.title}
              className="w-full h-[75vh] rounded-2xl border-2 border-amber-300 bg-white"
            />
          ) : isOffice && url.startsWith('http') ? (
            <iframe
              src={`https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(url)}`}
              title={material.title}
              className="w-full h-[75vh] rounded-2xl border-2 border-amber-300 bg-white"
            />
          ) : (
            <div className="text-center py-10 space-y-3">
              <p className="text-sm font-extrabold text-slate-700">
                Định dạng tệp này không hỗ trợ xem trực tiếp trong khung.
              </p>
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                className="inline-block px-5 py-2.5 bg-amber-500 hover:bg-amber-600 text-white font-black text-xs rounded-2xl shadow"
              >
                📥 Tải tệp về máy để xem
              </a>
            </div>
          )}

          {material.description && (
            <p className="mt-3 text-xs font-bold text-slate-700 text-center max-w-2xl">
              {material.description}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, FileCode2, FileText } from 'lucide-react';
import {
  downloadLocalIntelligenceReport,
  type LocalReportFormat,
  type LocalReportPayload,
} from '../services/localReportExportService';

interface ExportLocalReportButtonsProps {
  payload: LocalReportPayload;
}

export function ExportLocalReportButtons({ payload }: ExportLocalReportButtonsProps) {
  const [recentFormat, setRecentFormat] = useState<LocalReportFormat | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleDownload = (format: LocalReportFormat) => {
    downloadLocalIntelligenceReport(payload, format);
    setRecentFormat(format);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setRecentFormat(null);
    }, 2200);
  };

  return (
    <div className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => handleDownload('md')}
        className={`min-h-[44px] sm:min-h-[36px] inline-flex items-center justify-center gap-1.5 font-mono text-xs px-3.5 py-1.5 uppercase border whitespace-nowrap shrink-0 transition-all active:scale-95 cursor-pointer ${
          recentFormat === 'md'
            ? 'bg-emerald-500/15 border-emerald-500 text-emerald-400 font-bold'
            : 'bg-[#11141a] border-[#2e3542] text-[#e5e7eb] hover:border-[#c9813a] hover:text-[#c9813a]'
        }`}
      >
        {recentFormat === 'md' ? (
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <FileCode2 className="w-3.5 h-3.5 shrink-0 text-[#c9813a]" />
        )}
        <span>{recentFormat === 'md' ? 'MD Salvo' : 'Baixar .MD'}</span>
      </button>

      <button
        type="button"
        onClick={() => handleDownload('txt')}
        className={`min-h-[44px] sm:min-h-[36px] inline-flex items-center justify-center gap-1.5 font-mono text-xs px-3.5 py-1.5 uppercase border whitespace-nowrap shrink-0 transition-all active:scale-95 cursor-pointer ${
          recentFormat === 'txt'
            ? 'bg-emerald-500/15 border-emerald-500 text-emerald-400 font-bold'
            : 'bg-[#11141a] border-[#2e3542] text-[#e5e7eb] hover:border-[#c9813a] hover:text-[#c9813a]'
        }`}
      >
        {recentFormat === 'txt' ? (
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <FileText className="w-3.5 h-3.5 shrink-0 text-[#c9813a]" />
        )}
        <span>{recentFormat === 'txt' ? 'TXT Salvo' : 'Baixar .TXT'}</span>
      </button>
    </div>
  );
}

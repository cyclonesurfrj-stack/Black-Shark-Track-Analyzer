import { useEffect, useRef, useState } from 'react';
import { FileDown, CheckCircle2, Loader2, AlertCircle } from 'lucide-react';
import type { TacticalPdfReportPayload } from '../services/pdfReportService';

interface ExportPdfButtonProps {
  payload: TacticalPdfReportPayload;
}

type ExportStatus = 'idle' | 'generating' | 'success' | 'error';

export function ExportPdfButton({ payload }: ExportPdfButtonProps) {
  const [status, setStatus] = useState<ExportStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  const handleExport = async () => {
    if (status === 'generating') return;

    setStatus('generating');
    setErrorMessage(null);

    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
    }

    try {
      const { generateAndDownloadTacticalPdf } = await import('../services/pdfReportService');
      generateAndDownloadTacticalPdf(payload);
      setStatus('success');
      resetTimerRef.current = window.setTimeout(() => {
        setStatus('idle');
      }, 2500);
    } catch (err) {
      setStatus('error');
      setErrorMessage(
        err instanceof Error ? err.message : 'Falha ao gerar o dossiê PDF.',
      );
    }
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={handleExport}
        disabled={status === 'generating'}
        className={`min-h-[36px] flex items-center justify-center gap-2 font-mono text-xs px-4 py-1.5 uppercase transition-colors border cursor-pointer disabled:opacity-60 disabled:cursor-wait ${
          status === 'success'
            ? 'bg-green-500/15 border-green-500 text-green-400'
            : status === 'error'
              ? 'bg-red-950 border-red-500 text-red-400 hover:bg-red-900'
              : 'bg-[#c9813a] border-[#c9813a] text-black font-bold hover:bg-white hover:border-white'
        }`}
      >
        {status === 'generating' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
        {status === 'success' && <CheckCircle2 className="w-3.5 h-3.5" />}
        {status === 'error' && <AlertCircle className="w-3.5 h-3.5" />}
        {status === 'idle' && <FileDown className="w-3.5 h-3.5" />}

        <span>
          {status === 'generating'
            ? 'COMPILANDO PDF...'
            : status === 'success'
              ? 'DOSSIÊ EXPORTADO'
              : status === 'error'
                ? 'TENTAR NOVAMENTE'
                : 'BAIXAR DOSSIÊ PDF'}
        </span>
      </button>

      {status === 'error' && errorMessage && (
        <p role="alert" className="font-mono text-[10px] text-red-400">
          {errorMessage}
        </p>
      )}
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { Database, Copy, CheckCircle2 } from 'lucide-react';
import { RekordboxData } from '../services/analyzerService';

interface RekordboxDisplayProps {
  data: RekordboxData;
}

export function RekordboxDisplay({ data }: RekordboxDisplayProps) {
  const [copied, setCopied] = useState(false);
  const timeoutRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
      }
    };
  }, []);

  const handleCopy = () => {
    const textToCopy = `BPM: ${data.bpm} | Key: ${data.camelot_key} | Genre: ${data.genre} | Energy: ${data.energy_rating}/5 | ${data.comments}`;
    void navigator.clipboard
      .writeText(textToCopy)
      .then(() => {
        setCopied(true);
        if (timeoutRef.current !== null) {
          window.clearTimeout(timeoutRef.current);
        }
        timeoutRef.current = window.setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => {
        setCopied(false);
      });
  };

  const handleDownload = () => {
    const textContent = `TACTICAL ANALYZER - METADADOS
================================
BPM: ${data.bpm} (${data.bpm_confidence})
CAMELOT KEY: ${data.camelot_key} (${data.key_confidence})
GÊNERO: ${data.genre} (${data.genre_confidence})
SUBGÊNEROS/INFLUÊNCIAS: ${data.genre_details}
ENERGIA: ${data.energy_rating}/5

COMENTÁRIOS PARA REKORDBOX:
${data.comments}`;

    const blob = new Blob([textContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Metadados_${data.camelot_key}_${data.bpm}BPM.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="tactical-border w-full p-4 bg-[#0a0a0a] mt-4">
      <div className="flex border-b border-[#1a1a1a] pb-2 mb-3 items-start sm:items-center justify-between flex-col sm:flex-row gap-2">
         <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-[#c9813a]" />
            <h2 className="font-display text-lg tracking-widest text-[#cfcfcf] uppercase m-0">Tags ID3 / Rekordbox</h2>
         </div>
         <div className="flex items-center gap-2">
           <button 
             onClick={handleCopy}
             className="flex items-center gap-2 font-mono text-[10px] text-[#c9813a] hover:bg-[#c9813a] hover:text-[#000] border border-[#c9813a] px-2 py-1 transition-colors"
           >
             {copied ? <CheckCircle2 className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
             {copied ? 'COPIADO' : 'COPIAR TAGS'}
           </button>
           <button 
             onClick={handleDownload}
             className="flex items-center gap-2 font-mono text-[10px] text-[#000] bg-[#c9813a] hover:bg-white border border-[#c9813a] px-2 py-1 transition-colors"
           >
             BAIXAR .TXT
           </button>
         </div>
      </div>
      
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3">
         <div className="bg-[#1a1a1a] p-2 border border-[#333] relative">
           <div className="flex justify-between items-start mb-1">
             <p className="font-mono text-[9px] text-[#666] uppercase">BPM Exato</p>
             <span className={`font-mono text-[8px] px-1 py-0.5 rounded-sm ${data.bpm_confidence === 'Alta' ? 'text-green-500 bg-green-500/10' : data.bpm_confidence === 'Média' ? 'text-yellow-500 bg-yellow-500/10' : 'text-red-500 bg-red-500/10'}`}>{data.bpm_confidence}</span>
           </div>
           <p className="font-display text-xl text-[#cfcfcf] leading-none">{data.bpm}</p>
         </div>
         <div className="bg-[#1a1a1a] p-2 border border-[#333] relative">
           <div className="flex justify-between items-start mb-1">
             <p className="font-mono text-[9px] text-[#666] uppercase">Camelot Key</p>
             <span className={`font-mono text-[8px] px-1 py-0.5 rounded-sm ${data.key_confidence === 'Alta' ? 'text-green-500 bg-green-500/10' : data.key_confidence === 'Média' ? 'text-yellow-500 bg-yellow-500/10' : 'text-red-500 bg-red-500/10'}`}>{data.key_confidence}</span>
           </div>
           <p className="font-display text-xl text-[#cfcfcf] leading-none">{data.camelot_key}</p>
         </div>
         <div className="bg-[#1a1a1a] p-2 border border-[#333] relative">
           <div className="flex justify-between items-start mb-1">
             <p className="font-mono text-[9px] text-[#666] uppercase">Gênero</p>
             <span className={`font-mono text-[8px] px-1 py-0.5 rounded-sm ${data.genre_confidence === 'Alta' ? 'text-green-500 bg-green-500/10' : data.genre_confidence === 'Média' ? 'text-yellow-500 bg-yellow-500/10' : 'text-red-500 bg-red-500/10'}`}>{data.genre_confidence}</span>
           </div>
           <p className="font-display text-xl text-[#cfcfcf] leading-none whitespace-nowrap overflow-hidden text-ellipsis title" title={data.genre}>{data.genre}</p>
         </div>
         <div className="bg-[#1a1a1a] p-2 border border-[#333]">
           <p className="font-mono text-[9px] text-[#666] mb-1 uppercase">Energia</p>
           <p className="font-display text-xl text-[#cfcfcf] leading-none">{data.energy_rating}/5</p>
         </div>
      </div>

      <div className="bg-[#1a1a1a] p-3 border border-[#333] mb-3">
         <p className="font-mono text-[9px] text-[#666] mb-1 uppercase">Subgêneros & Influências</p>
         <p className="font-mono text-xs text-[#cfcfcf]">{data.genre_details}</p>
      </div>
      
      <div className="bg-[#1a1a1a] p-3 border border-[#333]">
         <p className="font-mono text-[9px] text-[#666] mb-1 uppercase">Rekordbox Comments</p>
         <p className="font-mono text-xs text-[#cfcfcf] whitespace-pre-wrap">{data.comments}</p>
      </div>
    </div>
  );
}

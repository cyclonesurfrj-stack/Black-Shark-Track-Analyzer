import Markdown from 'react-markdown';
import { Cpu } from 'lucide-react';

interface SoundDesignDisplayProps {
  data: string;
}

export function SoundDesignDisplay({ data }: SoundDesignDisplayProps) {
  return (
    <div className="tactical-border w-full p-6 bg-[#0a0a0a]">
      <div className="flex border-b border-[#1a1a1a] pb-2 mb-4 items-center justify-between">
         <div className="flex items-center gap-2">
            <Cpu className="w-5 h-5 text-[#c9813a]" />
            <h2 className="font-display text-xl tracking-widest text-[#cfcfcf] uppercase m-0">Engenharia Reversa: Sound Design</h2>
         </div>
         <span className="font-mono text-[10px] text-[#c9813a] border border-[#c9813a] px-1 py-0.5">MÓDULO DE DEEP-DIVE</span>
      </div>
      <div className="markdown-body font-mono text-sm">
        <Markdown>{data}</Markdown>
      </div>
    </div>
  );
}

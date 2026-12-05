import { User, Music } from 'lucide-react';

export function TrackIdentityDisplay({ title, artist }: { title?: string; artist?: string }) {
  return (
    <div className="tactical-border w-full p-4 bg-[#0a0a0a] mb-4 flex flex-col sm:flex-row divide-y sm:divide-y-0 sm:divide-x divide-[#1a1a1a]">
      <div className="flex-1 p-2 flex items-center gap-3">
        <div className="p-2 bg-[#1a1a1a] border border-[#333]">
          <Music className="w-5 h-5 text-[#c9813a]" />
        </div>
        <div className="min-w-0">
           <p className="font-mono text-[9px] text-[#666] mb-0.5 uppercase">TÍTULO DA FAIXA</p>
           <p className="font-display text-lg text-[#cfcfcf] leading-tight truncate">{title || "NÃO IDENTIFICADO"}</p>
        </div>
      </div>
      <div className="flex-1 p-2 flex items-center gap-3">
        <div className="p-2 bg-[#1a1a1a] border border-[#333]">
          <User className="w-5 h-5 text-[#c9813a]" />
        </div>
        <div className="min-w-0">
           <p className="font-mono text-[9px] text-[#666] mb-0.5 uppercase">ARTISTA ORIGINADOR</p>
           <p className="font-display text-lg text-[#cfcfcf] leading-tight truncate">{artist || "NÃO IDENTIFICADO"}</p>
        </div>
      </div>
    </div>
  );
}

import { Network, Disc3, ExternalLink } from 'lucide-react';
import type { GroundingIntel, TrackIdentity } from '../types/analysis';

interface AiReferenceDisplayProps {
  data: TrackIdentity | null;
  grounding?: GroundingIntel | null;
}

export function AiReferenceDisplay({ data, grounding }: AiReferenceDisplayProps) {
  const hasIdentity = Boolean(data?.title || data?.artist);
  const hasGrounding = Boolean(grounding?.summary || (grounding?.sources && grounding.sources.length > 0));

  if (!hasIdentity && !hasGrounding) return null;

  return (
    <div className="bg-[#111] p-4 border border-[#333] mb-4">
      <div className="flex items-center gap-2 mb-2 pb-2 border-b border-[#222]">
        <Network className="w-4 h-4 text-[#c9813a]" />
        <h3 className="font-display tracking-widest text-[#cfcfcf] uppercase text-sm">
          Correlação Sonora & Verificação Web (Grounding)
        </h3>
      </div>

      {hasIdentity && data && (
        <div className="flex items-start gap-3 bg-[#0a0a0a] p-3 border border-[#222] mb-3">
          <div className="p-2 border border-[#333] bg-[#050505] mt-0.5">
            <Disc3 className="w-5 h-5 text-[#c9813a]" />
          </div>
          <div className="flex flex-col min-w-0">
            <div className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-2 mb-1">
              <span className="font-display text-lg text-[#cfcfcf] uppercase truncate" title={data.title}>
                {data.title}
              </span>
              <span className="font-mono text-xs text-[#c9813a] uppercase truncate" title={data.artist}>
                / {data.artist}
              </span>
            </div>
            <p className="font-mono text-[10px] text-[#777]">
              *Aproximação baseada em características acústicas similares, útil como referência de mixagem/estilo.
            </p>
          </div>
        </div>
      )}

      {hasGrounding && grounding && (
        <div className="bg-[#0a0a0a] p-3 border border-[#222]">
          <p className="font-mono text-[10px] text-[#c9813a] uppercase mb-1.5">
            Verificação Discográfica (Google Search Grounding)
          </p>
          <p className="font-mono text-xs text-[#cfcfcf] leading-relaxed whitespace-pre-line">
            {grounding.summary}
          </p>

          {grounding.sources.length > 0 && (
            <div className="mt-3 pt-2.5 border-t border-[#1e1e1e] flex flex-wrap gap-x-4 gap-y-2">
              {grounding.sources.map((src) => (
                <a
                  key={src.uri}
                  href={src.uri}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#c9813a] hover:text-white underline underline-offset-2 max-w-full"
                >
                  <ExternalLink className="w-3 h-3 shrink-0" />
                  <span className="truncate max-w-[240px]">{src.title}</span>
                </a>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

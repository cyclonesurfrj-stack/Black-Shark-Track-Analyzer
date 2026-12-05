import { useState } from 'react';
import { Check, Copy, Disc3, ShieldCheck } from 'lucide-react';
import type { AudioMetadata } from '../services/metadataParser';
import type {
  DspAnalysisResult,
  RekordboxData,
  TrackIdentity,
} from '../types/analysis';

export type { AudioMetadata };

interface AudioMetadataDisplayProps {
  data: AudioMetadata;
  dsp?: DspAnalysisResult | null;
  rekordbox?: RekordboxData | null;
  trackIdentity?: TrackIdentity | null;
  isLoadingAnalysis?: boolean;
}

interface CrossCheckRow {
  parameter: string;
  embeddedValue: string;
  analyzedValue: string;
  verdictLabel: string;
  verdictTone: 'match' | 'octave' | 'divergence' | 'neutral';
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function normalizeComparable(text?: string): string {
  if (!text) return '';
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function buildCrossCheckRows(
  meta: AudioMetadata,
  dsp?: DspAnalysisResult | null,
  rekordbox?: RekordboxData | null,
  trackIdentity?: TrackIdentity | null,
): CrossCheckRow[] {
  const rows: CrossCheckRow[] = [];

  // 1. BPM Cross-Check (Hard Tag TBPM vs Physical DSP BPM)
  if (dsp) {
    const measuredStr = `${dsp.bpm.toFixed(2)} BPM (DSP)`;
    if (meta.encodedBpm !== undefined) {
      const diff = dsp.bpm - meta.encodedBpm;
      const absDiff = Math.abs(diff);
      const isHalfOrDouble =
        Math.abs(dsp.bpm - meta.encodedBpm * 2) <= 1.2 ||
        Math.abs(dsp.bpm * 2 - meta.encodedBpm) <= 1.2;

      if (absDiff <= 0.65) {
        rows.push({
          parameter: 'Andamento (BPM)',
          embeddedValue: `${meta.encodedBpm.toFixed(2)} BPM`,
          analyzedValue: measuredStr,
          verdictLabel: `CONVERGENTE (${diff >= 0 ? '+' : ''}${diff.toFixed(2)})`,
          verdictTone: 'match',
        });
      } else if (isHalfOrDouble) {
        rows.push({
          parameter: 'Andamento (BPM)',
          embeddedValue: `${meta.encodedBpm.toFixed(2)} BPM`,
          analyzedValue: measuredStr,
          verdictLabel: 'RELAÇÃO OITAVA (÷2 / ×2)',
          verdictTone: 'octave',
        });
      } else {
        rows.push({
          parameter: 'Andamento (BPM)',
          embeddedValue: `${meta.encodedBpm.toFixed(2)} BPM`,
          analyzedValue: measuredStr,
          verdictLabel: `DIVERGENTE (${diff >= 0 ? '+' : ''}${diff.toFixed(2)} BPM)`,
          verdictTone: 'divergence',
        });
      }
    } else {
      rows.push({
        parameter: 'Andamento (BPM)',
        embeddedValue: 'Sem tag TBPM no binário',
        analyzedValue: measuredStr,
        verdictLabel: 'EXTRAÍDO VIA DSP',
        verdictTone: 'neutral',
      });
    }
  }

  // 2. Musical Key Cross-Check (TKEY vs Camelot Analisada)
  if (rekordbox?.camelot_key) {
    if (meta.initialKey) {
      const sameKey =
        normalizeComparable(meta.initialKey) === normalizeComparable(rekordbox.camelot_key);
      rows.push({
        parameter: 'Tonalidade (Key)',
        embeddedValue: meta.initialKey,
        analyzedValue: `${rekordbox.camelot_key} (${rekordbox.key_confidence})`,
        verdictLabel: sameKey ? 'CONVERGENTE' : 'COMPARAR NOTAÇÃO / CAMELOT',
        verdictTone: sameKey ? 'match' : 'octave',
      });
    } else {
      rows.push({
        parameter: 'Tonalidade (Key)',
        embeddedValue: 'Sem tag TKEY no binário',
        analyzedValue: `${rekordbox.camelot_key} (${rekordbox.key_confidence})`,
        verdictLabel: 'DETECTADA NA ANÁLISE',
        verdictTone: 'neutral',
      });
    }
  }

  // 3. Genre Cross-Check
  if (rekordbox?.genre) {
    if (meta.genre) {
      const normEmb = normalizeComparable(meta.genre);
      const normAna = normalizeComparable(rekordbox.genre);
      const related =
        normEmb.length > 2 && (normAna.includes(normEmb) || normEmb.includes(normAna));
      rows.push({
        parameter: 'Assinatura de Gênero',
        embeddedValue: meta.genre,
        analyzedValue: rekordbox.genre,
        verdictLabel: related ? 'CONVERGENTE' : 'RECLASSIFICADO PELA SONORIDADE',
        verdictTone: related ? 'match' : 'divergence',
      });
    } else {
      rows.push({
        parameter: 'Assinatura de Gênero',
        embeddedValue: 'Sem tag TCON no binário',
        analyzedValue: rekordbox.genre,
        verdictLabel: 'CLASSIFICADO NA ANÁLISE',
        verdictTone: 'neutral',
      });
    }
  }

  // 4. Authorship / Identity Cross-Check
  if (trackIdentity && (trackIdentity.artist || trackIdentity.title)) {
    const embIdentity = `${meta.artist || 'N/D'} — ${meta.title || 'N/D'}`;
    const anaIdentity = `${trackIdentity.artist || 'N/D'} — ${trackIdentity.title || 'N/D'}`;
    const normA = normalizeComparable(meta.artist);
    const normB = normalizeComparable(trackIdentity.artist);
    const artistMatches =
      normA.length > 2 && normB.length > 2 && (normA.includes(normB) || normB.includes(normA));

    rows.push({
      parameter: 'Autoria / Identidade',
      embeddedValue: embIdentity,
      analyzedValue: anaIdentity,
      verdictLabel: artistMatches ? 'IDENTIDADE CONFIRMADA' : 'REFERÊNCIA ESTILÍSTICA',
      verdictTone: artistMatches ? 'match' : 'neutral',
    });
  }

  return rows;
}

export function AudioMetadataDisplay({
  data,
  dsp,
  rekordbox,
  trackIdentity,
  isLoadingAnalysis = false,
}: AudioMetadataDisplayProps) {
  const [copiedHash, setCopiedHash] = useState(false);
  const [failedCoverUrl, setFailedCoverUrl] = useState<string | null>(null);

  const hasCover =
    Boolean(data.coverArtDataUrl) && data.coverArtDataUrl !== failedCoverUrl;

  const crossCheckRows = buildCrossCheckRows(data, dsp, rekordbox, trackIdentity);

  const handleCopySha = async () => {
    if (!data.sha256 || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(data.sha256);
      setCopiedHash(true);
      window.setTimeout(() => setCopiedHash(false), 2000);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  return (
    <section
      aria-label="Leitura Criptográfica de Metadados Locais e Cross-Check"
      className="tactical-border bg-[#0a0a0a] p-4 sm:p-5 flex flex-col gap-4"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#1d2128] pb-3">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="w-4 h-4 text-[#c9813a] shrink-0" />
          <div>
            <h3 className="font-display tracking-widest text-[#e5e7eb] uppercase text-base sm:text-lg m-0">
              Auditoria Criptográfica Local (ID3 / Binário)
            </h3>
            <p className="font-mono text-[10px] text-[#8b939e] tabular-nums">
              {data.containerFormat || 'Áudio Digital'}
              <span className="mx-1.5" aria-hidden="true">·</span>
              Fonte: {data.tagSource || 'N/D'}
              <span className="mx-1.5" aria-hidden="true">·</span>
              {formatFileSize(data.fileSizeBytes)}
              {isLoadingAnalysis ? ' · Extraído localmente antes da análise remota' : ''}
            </p>
          </div>
        </div>

        {data.sha256 && (
          <button
            type="button"
            onClick={() => void handleCopySha()}
            title={`SHA-256 completo: ${data.sha256}`}
            className="min-h-[44px] sm:min-h-[34px] px-3 py-1 bg-[#11151d] border border-[#252c38] hover:border-[#c9813a] font-mono text-[10px] text-[#cbd5e1] inline-flex items-center gap-1.5 tabular-nums whitespace-nowrap shrink-0 transition-all active:scale-95 cursor-pointer"
          >
            {copiedHash ? (
              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-[#c9813a] shrink-0" />
            )}
            <span>
              {copiedHash
                ? 'SHA-256 Copiado'
                : `SHA-256: ${data.sha256.slice(0, 10)}…${data.sha256.slice(-6)}`}
            </span>
          </button>
        )}
      </div>

      {/* Cover Art Thumbnail + Hard Embedded Tag Fields */}
      <div className="flex flex-col sm:flex-row gap-4 items-start">
        <div className="w-24 h-24 sm:w-28 sm:h-28 shrink-0 border border-[#252a34] bg-[#0f131a] flex items-center justify-center overflow-hidden">
          {hasCover && data.coverArtDataUrl ? (
            <img
              src={data.coverArtDataUrl}
              alt={`Capa embutida de ${data.title || 'faixa de áudio'}`}
              referrerPolicy="no-referrer"
              onError={() => setFailedCoverUrl(data.coverArtDataUrl ?? null)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="flex flex-col items-center justify-center text-center p-2">
              <Disc3 className="w-8 h-8 text-[#475569] mb-1" />
              <span className="font-mono text-[9px] text-[#64748b] uppercase leading-tight">
                Sem Capa ID3
              </span>
            </div>
          )}
        </div>

        <div className="flex-1 w-full grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
          <div className="bg-[#0e1117] border border-[#1d222c] p-2.5">
            <span className="text-[9px] text-[#737b86] block uppercase">Autor Original</span>
            <span
              className="text-xs text-[#e5e7eb] font-semibold truncate block mt-0.5"
              title={data.artist || 'Não codificado'}
            >
              {data.artist || 'Não codificado'}
            </span>
          </div>

          <div className="bg-[#0e1117] border border-[#1d222c] p-2.5">
            <span className="text-[9px] text-[#737b86] block uppercase">Título Original</span>
            <span
              className="text-xs text-[#e5e7eb] font-semibold truncate block mt-0.5"
              title={data.title || 'Não codificado'}
            >
              {data.title || 'Não codificado'}
            </span>
          </div>

          <div className="bg-[#0e1117] border border-[#1d222c] p-2.5">
            <span className="text-[9px] text-[#737b86] block uppercase">Ano da Gravação</span>
            <span className="text-xs text-[#c9813a] font-bold block mt-0.5">
              {data.year || 'Ausente'}
            </span>
          </div>

          <div className="bg-[#0e1117] border border-[#1d222c] p-2.5">
            <span className="text-[9px] text-[#737b86] block uppercase">BPM Codificado (ID3)</span>
            <span className="text-xs text-[#22d3ee] font-bold block mt-0.5">
              {data.encodedBpm !== undefined ? `${data.encodedBpm.toFixed(2)} BPM` : 'Ausente'}
            </span>
          </div>

          <div className="bg-[#0e1117] border border-[#1d222c] p-2.5">
            <span className="text-[9px] text-[#737b86] block uppercase">Tonalidade ID3 (TKEY)</span>
            <span className="text-xs text-[#e5e7eb] block mt-0.5">
              {data.initialKey || 'Ausente'}
            </span>
          </div>

          <div className="bg-[#0e1117] border border-[#1d222c] p-2.5">
            <span className="text-[9px] text-[#737b86] block uppercase">Gênero Incorporado</span>
            <span
              className="text-xs text-[#e5e7eb] truncate block mt-0.5"
              title={data.genre || 'Ausente'}
            >
              {data.genre || 'Ausente'}
            </span>
          </div>

          <div className="bg-[#0e1117] border border-[#1d222c] p-2.5">
            <span className="text-[9px] text-[#737b86] block uppercase">Álbum / Label</span>
            <span
              className="text-xs text-[#cbd5e1] truncate block mt-0.5"
              title={data.album || 'Ausente'}
            >
              {data.album || 'Ausente'}
            </span>
          </div>

          <div className="bg-[#0e1117] border border-[#1d222c] p-2.5">
            <span className="text-[9px] text-[#737b86] block uppercase">Software / Encoder</span>
            <span
              className="text-xs text-[#cbd5e1] truncate block mt-0.5"
              title={data.encoderSoftware || data.isrc || 'Não declarado'}
            >
              {data.encoderSoftware || (data.isrc ? `ISRC ${data.isrc}` : 'Não declarado')}
            </span>
          </div>
        </div>
      </div>

      {/* Cross-Check Matrix (Hard Embedded Tags vs Cold Acoustic & Analytical Measurement) */}
      {crossCheckRows.length > 0 && (
        <div className="border-t border-[#1d2128] pt-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-2.5">
            <h4 className="font-mono text-xs font-bold uppercase tracking-wider text-[#c9813a]">
              Cross-Check Forense · Tags Duras vs. Análise Acústica Fria
            </h4>
            <span className="font-mono text-[10px] text-[#8b939e]">
              Verificação cruzada contra adulteração ou catalogação imprecisa
            </span>
          </div>

          <div className="overflow-x-auto border border-[#1f242d]">
            <table className="w-full text-left border-collapse font-mono text-xs tabular-nums">
              <thead>
                <tr className="bg-[#11151d] border-b border-[#1f242d] text-[10px] text-[#8b939e] uppercase">
                  <th className="py-2 px-3 font-semibold">Parâmetro</th>
                  <th className="py-2 px-3 font-semibold">Tag Dura (Arquivo)</th>
                  <th className="py-2 px-3 font-semibold">Análise Fria (DSP / Motor)</th>
                  <th className="py-2 px-3 font-semibold">Diagnóstico Cross-Check</th>
                </tr>
              </thead>
              <tbody>
                {crossCheckRows.map((row) => {
                  const verdictColor =
                    row.verdictTone === 'match'
                      ? 'text-emerald-400 font-bold'
                      : row.verdictTone === 'octave'
                        ? 'text-[#22d3ee] font-semibold'
                        : row.verdictTone === 'divergence'
                          ? 'text-amber-400 font-bold'
                          : 'text-[#94a3b8]';

                  return (
                    <tr
                      key={row.parameter}
                      className="border-b border-[#181c24] bg-[#0b0e13] text-[#d1d5db]"
                    >
                      <td className="py-2 px-3 font-semibold text-[#e5e7eb]">
                        {row.parameter}
                      </td>
                      <td className="py-2 px-3 text-[#cbd5e1]">{row.embeddedValue}</td>
                      <td className="py-2 px-3 text-[#f3b673] font-semibold">
                        {row.analyzedValue}
                      </td>
                      <td className={`py-2 px-3 ${verdictColor}`}>{row.verdictLabel}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

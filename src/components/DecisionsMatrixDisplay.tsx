import { ShieldCheck, Radio, SlidersHorizontal, Mic2 } from 'lucide-react';
import type { DecisionsAssessment } from '../types/analysis';

interface DecisionsMatrixDisplayProps {
  data: DecisionsAssessment;
}

function getScoreTone(percent: number): { bar: string; text: string; label: string } {
  if (percent >= 72) {
    return { bar: 'bg-green-500', text: 'text-green-400', label: 'Alto' };
  }
  if (percent >= 45) {
    return { bar: 'bg-yellow-500', text: 'text-yellow-400', label: 'Médio' };
  }
  return { bar: 'bg-red-500', text: 'text-red-400', label: 'Baixo' };
}

export function DecisionsMatrixDisplay({ data }: DecisionsMatrixDisplayProps) {
  const rubrics = [
    {
      title: 'Prontidão de Club',
      metric: data.clubReadiness,
      icon: ShieldCheck,
    },
    {
      title: 'Tradução de Sub-Grave (PA)',
      metric: data.lowEndTranslation,
      icon: Radio,
    },
    {
      title: 'Limpeza de Mix-In / Mix-Out',
      metric: data.mixInCleanliness,
      icon: SlidersHorizontal,
    },
  ];

  const vocalTone = data.vocalClashRisk.highRisk
    ? { bar: 'bg-yellow-500', text: 'text-yellow-400', status: 'Risco Elevado de Choque Vocal' }
    : { bar: 'bg-green-500', text: 'text-green-400', status: 'Baixo Risco (Instrumental / Limpo)' };

  return (
    <section className="tactical-border w-full p-5 bg-[#0a0a0a]">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#1f1f1f] pb-3 mb-4">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="w-5 h-5 text-[#c9813a] shrink-0" />
          <h2 className="font-display text-xl tracking-widest text-[#ececec] uppercase m-0">
            Matriz Calibrada de Pista (Decisions API)
          </h2>
        </div>
        <div className="font-mono text-[11px] text-[#9a9a9a] tabular-nums">
          <span>Slot Recomendado: </span>
          <strong className="text-[#c9813a] uppercase">{data.setSlot.slotLabel}</strong>
          <span className="mx-1.5" aria-hidden="true">·</span>
          <span>Confiança {data.setSlot.confidencePercent}%</span>
        </div>
      </div>

      {/* Rubric Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
        {rubrics.map(({ title, metric, icon: Icon }) => {
          const tone = getScoreTone(metric.normalizedPercent);
          return (
            <div
              key={title}
              className="bg-[#121212] border border-[#262626] p-4 flex flex-col justify-between gap-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Icon className="w-4 h-4 text-[#c9813a] shrink-0" />
                  <h3 className="font-mono text-xs text-[#ececec] uppercase">{title}</h3>
                </div>
                <span className={`font-mono text-xs font-bold tabular-nums ${tone.text}`}>
                  {metric.normalizedPercent}% · {tone.label}
                </span>
              </div>

              <div className="w-full h-2 bg-[#080808] border border-[#262626]">
                <div
                  className={`h-full ${tone.bar}`}
                  style={{ width: `${metric.normalizedPercent}%` }}
                />
              </div>

              <p className="font-mono text-[11px] text-[#b8b8b8] leading-snug">
                {metric.topLabel}
              </p>

              <p className="font-mono text-[10px] text-[#777] tabular-nums">
                Índice calibrado: {metric.score.toFixed(2)}/{metric.maxScore} · Confiança: {metric.confidencePercent}%
              </p>
            </div>
          );
        })}
      </div>

      {/* Bottom Row: Vocal Clash Risk + Set Slot Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* Vocal Clash Probability */}
        <div className="lg:col-span-5 bg-[#121212] border border-[#262626] p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Mic2 className="w-4 h-4 text-[#c9813a] shrink-0" />
              <h3 className="font-mono text-xs text-[#ececec] uppercase">
                Risco de Choque Vocal
              </h3>
            </div>
            <span className={`font-mono text-xs font-bold tabular-nums ${vocalTone.text}`}>
              {data.vocalClashRisk.probabilityPercent}%
            </span>
          </div>

          <div className="w-full h-2 bg-[#080808] border border-[#262626]">
            <div
              className={`h-full ${vocalTone.bar}`}
              style={{ width: `${data.vocalClashRisk.probabilityPercent}%` }}
            />
          </div>

          <p className={`font-mono text-[11px] ${vocalTone.text}`}>
            {vocalTone.status}
          </p>
          <p className="font-mono text-[10px] text-[#777] tabular-nums">
            Probabilidade calibrada de vocais densos em transições · Confiança: {data.vocalClashRisk.confidencePercent}%
          </p>
        </div>

        {/* Set Slot Distribution */}
        <div className="lg:col-span-7 bg-[#121212] border border-[#262626] p-4">
          <p className="font-mono text-[10px] text-[#888] uppercase mb-3">
            Distribuição de Probabilidade por Horário do Set
          </p>
          <div className="space-y-2 font-mono text-[11px] tabular-nums">
            {data.setSlot.probabilities.map((item) => {
              const isWinner = item.key === data.setSlot.slot;
              return (
                <div key={item.key} className="grid grid-cols-12 items-center gap-2">
                  <span
                    className={`col-span-4 truncate ${
                      isWinner ? 'text-[#c9813a] font-bold' : 'text-[#b0b0b0]'
                    }`}
                  >
                    {item.label}
                  </span>
                  <div className="col-span-6 h-2 bg-[#080808] border border-[#262626]">
                    <div
                      className={`h-full ${isWinner ? 'bg-[#c9813a]' : 'bg-[#444]'}`}
                      style={{ width: `${item.percent}%` }}
                    />
                  </div>
                  <span
                    className={`col-span-2 text-right ${
                      isWinner ? 'text-[#ececec] font-bold' : 'text-[#888]'
                    }`}
                  >
                    {item.percent}%
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

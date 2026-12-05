import { Target, AlertOctagon, CheckCircle2 } from 'lucide-react';
import { ClubReadinessData } from '../services/analyzerService';

interface ClubReadinessDisplayProps {
  data: ClubReadinessData;
}

export function ClubReadinessDisplay({ data }: ClubReadinessDisplayProps) {
  const getLevelColor = (level: string) => {
    switch (level) {
      case 'Alta': return 'text-green-500 border-green-500/50 bg-green-500/10';
      case 'Média': return 'text-yellow-500 border-yellow-500/50 bg-yellow-500/10';
      case 'Baixa': return 'text-red-500 border-red-500/50 bg-red-500/10';
      default: return 'text-[#c9813a] border-[#c9813a]/50 bg-[#c9813a]/10';
    }
  };

  const getLevelIcon = (level: string) => {
    switch (level) {
      case 'Alta': return <CheckCircle2 className="w-5 h-5 flex-shrink-0" />;
      case 'Média': return <Target className="w-5 h-5 flex-shrink-0" />;
      case 'Baixa': return <AlertOctagon className="w-5 h-5 flex-shrink-0" />;
      default: return <Target className="w-5 h-5 flex-shrink-0" />;
    }
  };

  return (
    <div className={`tactical-border w-full p-4 mb-4 border flex flex-col sm:flex-row items-center gap-4 ${getLevelColor(data.level)}`}>
      <div className="flex items-center gap-3">
        {getLevelIcon(data.level)}
        <div>
          <h2 className="font-display text-sm tracking-widest uppercase m-0 opacity-80">CLUB READINESS</h2>
          <p className="font-display text-2xl font-bold uppercase leading-none">{data.level}</p>
        </div>
      </div>
      <div className="hidden sm:block w-px h-10 bg-current opacity-20"></div>
      <div className="flex-1 text-center sm:text-left">
        <p className="font-mono text-xs opacity-90 leading-tight">
          {data.justification}
        </p>
      </div>
    </div>
  );
}

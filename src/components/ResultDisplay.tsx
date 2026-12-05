import Markdown from 'react-markdown';

interface ResultDisplayProps {
  data: string;
}

export function ResultDisplay({ data }: ResultDisplayProps) {
  return (
    <div className="tactical-border w-full p-6 bg-[#0a0a0a] min-h-[300px]">
      <div className="flex border-b border-[#1a1a1a] pb-2 mb-4 items-center justify-between">
         <h2 className="font-display text-xl tracking-widest text-[#c9813a] uppercase m-0">Saída de Inteligência Tática</h2>
         <span className="font-mono text-xs text-[#cfcfcf]">STATUS: VERIFICADO</span>
      </div>
      <div className="markdown-body font-mono text-sm">
        <Markdown>{data}</Markdown>
      </div>
    </div>
  );
}

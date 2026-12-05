import { Skull } from 'lucide-react';

export function Header() {
  return (
    <header className="w-full border-b border-[#1a1a1a] bg-[#080808] p-6 relative z-10">
      <div className="max-w-7xl mx-auto flex items-center justify-between">
        <div className="flex items-center gap-4">
          <div className="tactical-border p-2 bg-[#0a0a0a]">
            <Skull className="w-8 h-8 text-[#c9813a]" />
          </div>
          <div>
            <h1 className="font-display text-3xl tracking-widest text-white uppercase m-0 leading-none">
              Black Shark
            </h1>
            <h2 className="font-mono text-xs text-[#c9813a] tracking-[0.2em] mt-1">
              TACTICAL TRACK ANALYZER // v1.0
            </h2>
          </div>
        </div>
        <div className="hidden sm:block text-right">
           <p className="font-mono text-[10px] text-[#cfcfcf]">SYS.ONLINE</p>
           <p className="font-mono text-[10px] text-[#cfcfcf]">SEC.LEVEL: <span className="text-[#c9813a]">ALPHA</span></p>
        </div>
      </div>
    </header>
  );
}

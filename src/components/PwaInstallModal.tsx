import { useState, useEffect } from 'react';
import { Skull, Download, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt(): Promise<void>;
}

export function PwaInstallModal() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showModal, setShowModal] = useState(false);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      // Show modal slightly after start or immediately if they trigger it
      setShowModal(true);
    };

    window.addEventListener('beforeinstallprompt', handler);

    return () => {
      window.removeEventListener('beforeinstallprompt', handler);
    };
  }, []);

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;

    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;

    if (outcome === 'accepted') {
      setDeferredPrompt(null);
      setShowModal(false);
    }
  };

  const handleClose = () => {
    setShowModal(false);
  };

  if (!showModal) return null;

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 z-50">
      <div className="tactical-border bg-[#050505] max-w-sm w-full p-6 relative">
        <button 
          onClick={handleClose}
          className="absolute top-4 right-4 text-[#cfcfcf] hover:text-[#c9813a] transition-colors"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex flex-col items-center text-center space-y-4">
          <div className="w-16 h-16 border border-[#c9813a] bg-[#1a1a1a] flex items-center justify-center relative">
            <div className="absolute inset-x-0 bottom-0 h-1/2 bg-[#c9813a]/10" />
            <Skull className="w-8 h-8 text-[#c9813a] relative z-10" />
            
            {/* Tactical brackets */}
            <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-[#c9813a]" />
            <div className="absolute top-0 right-0 w-2 h-2 border-t border-r border-[#c9813a]" />
            <div className="absolute bottom-0 left-0 w-2 h-2 border-b border-l border-[#c9813a]" />
            <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-[#c9813a]" />
          </div>

          <div>
            <h2 className="font-display text-xl tracking-widest text-[#cfcfcf] uppercase mb-1">
              Instalação Tática
            </h2>
            <p className="font-mono text-xs text-[#888]">
              TACTICAL ANALYZER
            </p>
          </div>

          <p className="font-mono text-sm text-[#cfcfcf] py-2 border-y border-[#1a1a1a]">
            Instale o sistema localmente (PWA offline) para máxima performance. Proibido atalho simples. Garantia de imersão total.
          </p>

          <button
            onClick={handleInstallClick}
            className="w-full relative px-6 py-3 font-display uppercase tracking-widest text-[#000] text-sm group overflow-hidden bg-[#c9813a] flex items-center justify-center gap-2"
          >
            <div className="absolute inset-0 bg-white/20 translate-y-full group-hover:translate-y-0 transition-transform duration-300" />
            <Download className="w-4 h-4 relative z-10" />
            <span className="relative z-10 text-white font-bold tracking-[0.2em] mix-blend-difference">INICIAR DOWNLOAD</span>
          </button>
        </div>
      </div>
    </div>
  );
}

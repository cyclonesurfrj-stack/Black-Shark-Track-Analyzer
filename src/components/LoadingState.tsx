import { Radar } from 'lucide-react';
import { motion } from 'motion/react';

interface LoadingStateProps {
  message: string;
}

export function LoadingState({ message }: LoadingStateProps) {
  return (
    <div className="w-full flex flex-col items-center justify-center p-12">
      <motion.div
        animate={{ rotate: 360 }}
        transition={{ repeat: Infinity, duration: 2, ease: "linear" }}
        className="mb-6 relative"
      >
        <Radar className="w-16 h-16 text-[#c9813a]" strokeWidth={1.5} />
        <div className="absolute inset-0 border-2 border-t-transparent border-[#c9813a] rounded-full animate-spin" style={{ animationDuration: '3s' }} />
      </motion.div>
      <p className="font-display text-2xl tracking-widest text-[#c9813a] uppercase animate-pulse">
        {message}
      </p>
      <p className="font-mono text-xs text-[#cfcfcf] mt-2">
        AGUARDANDO PROCESSAMENTO DE SINAL...
      </p>
    </div>
  );
}

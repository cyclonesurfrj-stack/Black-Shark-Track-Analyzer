import { useCallback, useState, type ChangeEvent, type DragEvent } from 'react';
import { UploadCloud, AlertCircle } from 'lucide-react';

interface DropzoneProps {
  onFileSelect: (file: File) => void;
  disabled: boolean;
}

export function Dropzone({ onFileSelect, disabled }: DropzoneProps) {
  const [isDragOver, setIsDragOver] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const validateAndSelect = useCallback((file: File) => {
    const validExts = ['.mp3', '.wav', '.m4a', '.flac', '.ogg', '.aif', '.aiff'];
    const isAudio =
      file.type.startsWith('audio/') ||
      validExts.some((ext) => file.name.toLowerCase().endsWith(ext));

    if (isAudio) {
      setValidationError(null);
      onFileSelect(file);
    } else {
      setValidationError(
        'PAYLOAD INVÁLIDA. Apenas MP3, WAV, M4A, FLAC, OGG ou AIFF são suportados.',
      );
    }
  }, [onFileSelect]);

  const handleDragOver = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!disabled) {
      setIsDragOver(true);
    }
  }, [disabled]);

  const handleDragLeave = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
  }, []);

  const handleDrop = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    if (!disabled && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0];
      validateAndSelect(file);
    }
  }, [disabled, validateAndSelect]);

  const handleFileInput = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    if (!disabled && e.target.files && e.target.files.length > 0) {
      const file = e.target.files[0];
      validateAndSelect(file);
    }
  }, [disabled, validateAndSelect]);

  return (
    <div className="w-full flex flex-col gap-3">
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`tactical-border w-full flex flex-col items-center justify-center p-10 sm:p-12 transition-colors cursor-pointer ${
          isDragOver ? 'bg-[#1a1a1a] border-[#c9813a]' : 'bg-[#0a0a0a] border-[#1a1a1a]'
        } ${disabled ? 'opacity-50 cursor-not-allowed' : 'hover:border-[#c9813a]'}`}
        onClick={() => !disabled && document.getElementById('fileUpload')?.click()}
      >
        <UploadCloud className="w-12 h-12 mb-4 text-[#c9813a]" />
        <p className="font-display text-2xl tracking-widest text-[#c9813a] mb-2 uppercase text-center">
          {isDragOver ? 'SOLTE A PAYLOAD AGORA' : 'FAÇA O UPLOAD DO ÁUDIO ALVO'}
        </p>
        <p className="font-mono text-xs text-[#cfcfcf] text-center">
          ARRASTE E SOLTE OU CLIQUE PARA BUSCAR (MP3, WAV, M4A, FLAC, OGG, AIFF)
        </p>

        <input
          type="file"
          id="fileUpload"
          className="hidden"
          accept=".mp3,.wav,.m4a,.flac,.ogg,.aif,.aiff,audio/*"
          onChange={handleFileInput}
          disabled={disabled}
        />
      </div>

      {validationError && (
        <div
          role="alert"
          className="tactical-border border-red-900 bg-[#1a0f0f] px-4 py-3 flex items-center gap-3"
        >
          <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
          <p className="font-mono text-xs text-red-400 uppercase">{validationError}</p>
        </div>
      )}
    </div>
  );
}

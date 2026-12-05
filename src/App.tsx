import { useCallback, useRef, useState } from 'react';
import { AlertTriangle, Info } from 'lucide-react';
import { Header } from './components/Header';
import { Dropzone } from './components/Dropzone';
import { ResultDisplay } from './components/ResultDisplay';
import { LoadingState } from './components/LoadingState';
import { WaveformDisplay } from './components/WaveformDisplay';
import { SoundDesignDisplay } from './components/SoundDesignDisplay';
import { MixMasterDisplay } from './components/MixMasterDisplay';
import { RekordboxDisplay } from './components/RekordboxDisplay';
import { ClubReadinessDisplay } from './components/ClubReadinessDisplay';
import { TrackIdentityDisplay } from './components/TrackIdentityDisplay';
import { AudioMetadataDisplay, type AudioMetadata } from './components/AudioMetadataDisplay';
import { PwaInstallModal } from './components/PwaInstallModal';
import { AiReferenceDisplay } from './components/AiReferenceDisplay';
import { ExportPdfButton } from './components/ExportPdfButton';
import { ExportLocalReportButtons } from './components/ExportLocalReportButtons';
import { BpmDetectorPanel } from './components/BpmDetectorPanel';
import { DecisionsMatrixDisplay } from './components/DecisionsMatrixDisplay';
import { EnergyTimelinePanel } from './components/EnergyTimelinePanel';
import { SpectrometerPanel } from './components/SpectrometerPanel';
import { TopEndAuditPanel } from './components/TopEndAuditPanel';
import { extractAudioMetadata } from './services/metadataParser';
import { analyzeAudioDspWithSpectrometry } from './services/dspBpmEngine';
import { analyzeTrackMultiModel } from './services/analyzerService';
import type { TacticalPdfReportPayload } from './services/pdfReportService';
import type {
  DspAnalysisResult,
  PlaybackSyncState,
  SpectrometryData,
  SubBassWaveformProfile,
  TrackAnalysisBundle,
} from './types/analysis';

export default function App() {
  const [loading, setLoading] = useState(false);
  const [progressMsg, setProgressMsg] = useState('INICIALIZANDO MOTOR ANALÍTICO...');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [dspData, setDspData] = useState<DspAnalysisResult | null>(null);
  const [spectrometryData, setSpectrometryData] = useState<SpectrometryData | null>(null);
  const [waveformProfile, setWaveformProfile] = useState<SubBassWaveformProfile | null>(null);
  const [analysisBundle, setAnalysisBundle] = useState<TrackAnalysisBundle | null>(null);
  const [audioMetadata, setAudioMetadata] = useState<AudioMetadata | null>(null);
  const [targetName, setTargetName] = useState<string | null>(null);
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [seekRequest, setSeekRequest] = useState<{ time: number; seq: number } | null>(null);
  const [mainTransportCmd, setMainTransportCmd] = useState<{
    action: 'play' | 'pause';
    seq: number;
  } | null>(null);
  const [muteMainTrack, setMuteMainTrack] = useState(false);
  const [mainTransportState, setMainTransportState] = useState<{
    isPlaying: boolean;
    playbackRate: number;
  }>({ isPlaying: false, playbackRate: 1.0 });
  const playbackRef = useRef<PlaybackSyncState>({
    currentTime: 0,
    duration: 0,
    isPlaying: false,
  });

  const handleSeekToSeconds = useCallback((seconds: number) => {
    setSeekRequest((prev) => ({
      time: seconds,
      seq: (prev?.seq ?? 0) + 1,
    }));
  }, []);

  const handleRequestMainTrackTransport = useCallback((action: 'play' | 'pause') => {
    setMainTransportCmd((prev) => ({
      action,
      seq: (prev?.seq ?? 0) + 1,
    }));
  }, []);

  const handleRequestMainTrackMute = useCallback((muted: boolean) => {
    setMuteMainTrack(muted);
  }, []);

  const handleFileSelect = async (file: File) => {
    setLoading(true);
    setErrorMsg(null);
    setDspData(null);
    setSpectrometryData(null);
    setWaveformProfile(null);
    setAnalysisBundle(null);
    setAudioMetadata(null);
    setTargetName(file.name);
    setAudioFile(file);
    setSeekRequest(null);
    setMainTransportCmd(null);
    setMuteMainTrack(false);
    setMainTransportState({ isPlaying: false, playbackRate: 1.0 });
    playbackRef.current = { currentTime: 0, duration: 0, isPlaying: false };

    let extractedMeta: AudioMetadata | null = null;
    let measuredDsp: DspAnalysisResult | null = null;

    try {
      setProgressMsg('Varrendo assinatura criptográfica SHA-256, tags ID3/RIFF e capa embutida...');

      // Stream local binary metadata immediately so cover art, SHA-256 and hard tags appear during loading
      const metaPromise = extractAudioMetadata(file).then((extracted) => {
        setAudioMetadata(extracted);
        return extracted;
      });

      const [metaResult, dspResult] = await Promise.allSettled([
        metaPromise,
        analyzeAudioDspWithSpectrometry(file, (msg) => setProgressMsg(msg)),
      ]);

      if (metaResult.status === 'fulfilled') {
        extractedMeta = metaResult.value;
      }

      if (dspResult.status === 'fulfilled') {
        measuredDsp = dspResult.value.dsp;
        setDspData(dspResult.value.dsp);
        setSpectrometryData(dspResult.value.spectrometry);
        setWaveformProfile(dspResult.value.waveformProfile);
      }

      const bundle = await analyzeTrackMultiModel(
        file,
        measuredDsp,
        extractedMeta,
        (msg) => setProgressMsg(msg),
      );
      setAnalysisBundle(bundle);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro inesperado durante a análise.');
    } finally {
      setLoading(false);
    }
  };

  const handleReset = () => {
    setAnalysisBundle(null);
    setDspData(null);
    setSpectrometryData(null);
    setWaveformProfile(null);
    setAudioMetadata(null);
    setErrorMsg(null);
    setTargetName(null);
    setAudioFile(null);
    setSeekRequest(null);
    setMainTransportCmd(null);
    setMuteMainTrack(false);
    setMainTransportState({ isPlaying: false, playbackRate: 1.0 });
    playbackRef.current = { currentTime: 0, duration: 0, isPlaying: false };
  };

  const hasResults = Boolean(analysisBundle || dspData || spectrometryData);

  const reportPayload: TacticalPdfReportPayload = {
    targetFileName: targetName || audioFile?.name || 'track_alvo',
    fileSizeBytes: audioFile?.size,
    dsp: dspData,
    decisions: analysisBundle?.decisions ?? null,
    grounding: analysisBundle?.grounding ?? null,
    audioMetadata,
    trackIdentity: analysisBundle?.trackIdentity ?? null,
    clubReadiness: analysisBundle?.clubReadiness ?? null,
    rekordbox: analysisBundle?.rekordbox ?? null,
    structure: analysisBundle?.structure ?? null,
    trackReview: analysisBundle?.trackReview ?? null,
    soundDesign: analysisBundle?.soundDesign ?? null,
    mixMaster: analysisBundle?.mixMaster ?? null,
  };

  return (
    <div className="min-h-screen bg-[#080808] flex flex-col items-center">
      <Header />

      <main className="flex-1 w-full max-w-5xl mx-auto p-4 sm:p-6 flex flex-col gap-6 mt-2 z-10 relative">
        {/* Directive banner */}
        <div className="tactical-border p-4 bg-[#0a0a0a] flex items-start gap-4">
          <AlertTriangle className="w-5 h-5 text-[#c9813a] shrink-0 mt-0.5" />
          <p className="font-mono text-xs text-[#cfcfcf] leading-relaxed">
            <strong className="text-[#c9813a] uppercase">Escopo Analítico:</strong> Envie a faixa alvo para varredura determinística de BPM, 1º Downbeat, Tempo Drift, Espectrometria de Precisão 15 Hz – 2200 Hz (sem corte em 20 Hz, 12 bandas separadas) e medições físicas (LUFS, True Peak, Fase Estéreo), seguidas por análise multi-modelo server-side.
          </p>
        </div>

        {!loading && !hasResults && (
          <Dropzone onFileSelect={handleFileSelect} disabled={loading} />
        )}

        {loading && (
          <div className="flex flex-col gap-5">
            <div className="tactical-border p-8 bg-[#0a0a0a]">
              <LoadingState message={progressMsg} />
            </div>
            {audioMetadata && (
              <AudioMetadataDisplay data={audioMetadata} isLoadingAnalysis />
            )}
          </div>
        )}

        {errorMsg && !loading && (
          <div className="tactical-border border-red-900/70 p-6 bg-[#1a0f0f]">
            <h3 className="font-display text-xl tracking-widest text-red-500 uppercase">
              Falha no Pipeline Analítico
            </h3>
            <p className="font-mono text-sm text-red-300 mt-2">{errorMsg}</p>
            <div className="mt-5 flex flex-wrap gap-3">
              {audioFile && (
                <button
                  type="button"
                  onClick={() => void handleFileSelect(audioFile)}
                  className="min-h-[40px] px-5 py-2 bg-[#c9813a] text-black font-mono text-xs font-bold hover:bg-white transition-colors uppercase cursor-pointer"
                >
                  Tentar Novamente
                </button>
              )}
              <button
                type="button"
                onClick={handleReset}
                className="min-h-[40px] px-5 py-2 bg-red-950 font-mono text-xs text-red-300 hover:bg-red-900 transition-colors uppercase border border-red-800 cursor-pointer"
              >
                Selecionar Outro Arquivo
              </button>
            </div>
          </div>
        )}

        {hasResults && !loading && (
          <div className="flex flex-col gap-5 animate-in fade-in slide-in-from-bottom-4 duration-500">
            {/* Results Action Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#141414] p-3.5 border border-[#2a2a2a]">
              <div className="min-w-0">
                <p className="font-mono text-xs text-[#cfcfcf] truncate">
                  ALVO: <span className="text-[#c9813a]">{targetName}</span>
                </p>
                {analysisBundle && (
                  <p className="font-mono text-[10px] text-[#888] mt-0.5">
                    {analysisBundle.engineMeta.primaryModel} ({analysisBundle.engineMeta.thinkingLevel})
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    {analysisBundle.engineMeta.decisionsModel}
                    {analysisBundle.engineMeta.usedFilesApi ? ' · Files API' : ''}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <ExportLocalReportButtons payload={reportPayload} />
                <ExportPdfButton payload={reportPayload} />
                <button
                  type="button"
                  onClick={handleReset}
                  className="min-h-[44px] sm:min-h-[36px] font-mono text-xs px-4 py-1.5 border border-[#c9813a] text-[#c9813a] hover:bg-[#c9813a] hover:text-black transition-all active:scale-95 uppercase cursor-pointer"
                >
                  Novo Alvo
                </button>
              </div>
            </div>

            {/* Partial Module Warnings (if any non-fatal sub-module failed) */}
            {analysisBundle && analysisBundle.warnings.length > 0 && (
              <div className="bg-[#16130d] border border-yellow-600/40 p-3.5 flex items-start gap-3">
                <Info className="w-4 h-4 text-yellow-500 shrink-0 mt-0.5" />
                <div className="font-mono text-[11px] text-yellow-200/90 space-y-1">
                  <p className="uppercase text-yellow-400 font-bold">
                    Avisos Parciais de Módulo
                  </p>
                  {analysisBundle.warnings.map((w, idx) => (
                    <p key={idx}>
                      {w.module}: {w.message}
                    </p>
                  ))}
                </div>
              </div>
            )}

            {/* Target Identity */}
            <TrackIdentityDisplay
              title={
                audioMetadata?.title ||
                targetName?.replace(/\.[^/.]+$/, '') ||
                'NÃO IDENTIFICADO'
              }
              artist={audioMetadata?.artist || 'DESCONHECIDO'}
            />

            {/* Primary Feature: Surgical Deterministic BPM Detector & Physical DSP */}
            {dspData && (
              <BpmDetectorPanel
                dsp={dspData}
                aiBpm={analysisBundle?.rekordbox?.bpm}
                onSeekToSeconds={audioFile ? handleSeekToSeconds : undefined}
              />
            )}

            {/* Interactive Waveform synchronized with 1st Downbeat, Structure, Pitch-Lock Speed Control & Spectrometer */}
            {audioFile && (
              <WaveformDisplay
                file={audioFile}
                waveformProfile={waveformProfile}
                dspBpm={dspData?.bpm ?? null}
                structureData={analysisBundle?.structure ?? null}
                firstDownbeatSeconds={dspData?.firstDownbeatSeconds ?? null}
                seekRequest={seekRequest}
                playbackRef={playbackRef}
                externalTransportCmd={mainTransportCmd}
                externalMuteTrack={muteMainTrack}
                onTransportStateChange={setMainTransportState}
              />
            )}

            {/* Real-Time Top-End & Percussion Space Audit (Deck 3 · Zero Bass) */}
            {audioFile && (
              <TopEndAuditPanel
                baseBpm={dspData?.bpm ?? analysisBundle?.rekordbox?.bpm ?? null}
                trackPlaybackRate={mainTransportState.playbackRate}
                isMainTrackPlaying={mainTransportState.isPlaying}
                onRequestMainTrackTransport={handleRequestMainTrackTransport}
                onRequestMainTrackMute={handleRequestMainTrackMute}
              />
            )}

            {/* Recharts Frequency & Hertz Energy Level Time-Series Chart (Synchronized with Waveform) */}
            {spectrometryData && (
              <EnergyTimelinePanel
                data={spectrometryData}
                structureData={analysisBundle?.structure ?? null}
                firstDownbeatSeconds={dspData?.firstDownbeatSeconds ?? null}
                playbackRef={playbackRef}
                onSeekToSeconds={audioFile ? handleSeekToSeconds : undefined}
              />
            )}

            {/* High-Resolution 15 Hz – 2200 Hz Precision Spectrometer (Zero 20 Hz Cut) */}
            {spectrometryData && (
              <SpectrometerPanel
                data={spectrometryData}
                playbackRef={playbackRef}
                onSeekToSeconds={audioFile ? handleSeekToSeconds : undefined}
              />
            )}

            {/* Calibrated Club Readiness & Decisions API Matrix */}
            {analysisBundle?.clubReadiness && (
              <ClubReadinessDisplay data={analysisBundle.clubReadiness} />
            )}
            {analysisBundle?.decisions && (
              <DecisionsMatrixDisplay data={analysisBundle.decisions} />
            )}

            {/* Cryptographic Local Metadata & Forensic Cross-Check */}
            {audioMetadata && (
              <AudioMetadataDisplay
                data={audioMetadata}
                dsp={dspData}
                rekordbox={analysisBundle?.rekordbox ?? null}
                trackIdentity={analysisBundle?.trackIdentity ?? null}
              />
            )}
            {(analysisBundle?.trackIdentity || analysisBundle?.grounding) && (
              <AiReferenceDisplay
                data={analysisBundle.trackIdentity}
                grounding={analysisBundle.grounding}
              />
            )}

            {/* Rekordbox DJ Tags */}
            {analysisBundle?.rekordbox && (
              <RekordboxDisplay data={analysisBundle.rekordbox} />
            )}

            {/* Deep Engineering Markdown Reports */}
            {(analysisBundle?.trackReview || analysisBundle?.soundDesign) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {analysisBundle.trackReview && (
                  <ResultDisplay data={analysisBundle.trackReview} />
                )}
                {analysisBundle.soundDesign && (
                  <SoundDesignDisplay data={analysisBundle.soundDesign} />
                )}
              </div>
            )}

            {analysisBundle?.mixMaster && (
              <MixMasterDisplay data={analysisBundle.mixMaster} />
            )}
          </div>
        )}
      </main>

      <PwaInstallModal />
    </div>
  );
}

import { jsPDF } from 'jspdf';
import type {
  ClubReadinessData,
  DecisionsAssessment,
  DspAnalysisResult,
  GroundingIntel,
  RekordboxData,
  SpectrometrySummary,
  TrackIdentity,
  TrackSection,
} from '../types/analysis';
import type { AudioMetadata } from './metadataParser';

export interface TacticalPdfReportPayload {
  targetFileName: string;
  fileSizeBytes?: number;
  dsp?: DspAnalysisResult | null;
  decisions?: DecisionsAssessment | null;
  grounding?: GroundingIntel | null;
  audioMetadata: AudioMetadata | null;
  trackIdentity: TrackIdentity | null;
  clubReadiness: ClubReadinessData | null;
  rekordbox: RekordboxData | null;
  structure: TrackSection[] | null;
  trackReview: string | null;
  soundDesign: string | null;
  mixMaster: string | null;
}

type RgbColor = readonly [number, number, number];

const COLORS = {
  bg: [8, 8, 8] as RgbColor,
  panel: [14, 14, 14] as RgbColor,
  card: [24, 24, 24] as RgbColor,
  border: [44, 44, 44] as RgbColor,
  borderSubtle: [28, 28, 28] as RgbColor,
  accent: [201, 129, 58] as RgbColor,
  textPrimary: [235, 235, 235] as RgbColor,
  textSecondary: [207, 207, 207] as RgbColor,
  textMuted: [130, 130, 130] as RgbColor,
  green: [34, 197, 94] as RgbColor,
  greenBg: [16, 40, 24] as RgbColor,
  yellow: [234, 179, 8] as RgbColor,
  yellowBg: [44, 36, 14] as RgbColor,
  red: [239, 68, 68] as RgbColor,
  redBg: [46, 18, 18] as RgbColor,
} as const;

const PAGE = {
  width: 210,
  height: 297,
  marginX: 14,
  headerHeight: 24,
  footerHeight: 14,
} as const;

const CONTENT_WIDTH = PAGE.width - PAGE.marginX * 2;
const CONTENT_TOP = PAGE.headerHeight + 6;
const CONTENT_BOTTOM = PAGE.height - PAGE.footerHeight - 4;

/**
 * Normalizes text to WinAnsi / ISO-8859-1 safe glyphs supported natively by jsPDF built-in fonts,
 * preserving all Portuguese diacritics while converting curly quotes, dashes, and unsupported symbols.
 */
function sanitizePdfText(raw: string): string {
  return raw
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '-')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '')
    .trim();
}

function formatSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return 'N/D';
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTimestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function buildSafePdfFilename(rawName: string): string {
  const withoutExt = rawName.replace(/\.[^/.]+$/, '');
  const slug = withoutExt
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);

  return `BlackShark_Dossie_${slug || 'Track'}.pdf`;
}

function getLevelPalette(level: 'Alta' | 'Média' | 'Baixa'): {
  fg: RgbColor;
  bg: RgbColor;
  ratio: number;
} {
  switch (level) {
    case 'Alta':
      return { fg: COLORS.green, bg: COLORS.greenBg, ratio: 1 };
    case 'Média':
      return { fg: COLORS.yellow, bg: COLORS.yellowBg, ratio: 0.6 };
    case 'Baixa':
      return { fg: COLORS.red, bg: COLORS.redBg, ratio: 0.25 };
  }
}

function drawCornerBrackets(
  doc: jsPDF,
  x: number,
  y: number,
  w: number,
  h: number,
  len: number,
  color: RgbColor = COLORS.accent,
): void {
  doc.setDrawColor(...color);
  doc.setLineWidth(0.5);

  // Top-left
  doc.line(x, y, x + len, y);
  doc.line(x, y, x, y + len);
  // Top-right
  doc.line(x + w - len, y, x + w, y);
  doc.line(x + w, y, x + w, y + len);
  // Bottom-left
  doc.line(x, y + h - len, x, y + h);
  doc.line(x, y + h, x + len, y + h);
  // Bottom-right
  doc.line(x + w - len, y + h, x + w, y + h);
  doc.line(x + w, y + h - len, x + w, y + h);
}

class TacticalPdfBuilder {
  private readonly doc: jsPDF;
  private readonly timestamp: string;
  private readonly targetFileName: string;
  private cursorY: number;

  constructor(targetFileName: string) {
    this.doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true,
    });
    this.timestamp = formatTimestamp(new Date());
    this.targetFileName = sanitizePdfText(targetFileName);
    this.cursorY = CONTENT_TOP;
    this.drawPageChrome();
  }

  private drawPageChrome(): void {
    const { doc } = this;

    // Dark tactical canvas
    doc.setFillColor(...COLORS.bg);
    doc.rect(0, 0, PAGE.width, PAGE.height, 'F');

    // Outer subtle tactical frame
    doc.setDrawColor(...COLORS.borderSubtle);
    doc.setLineWidth(0.3);
    doc.rect(7, 7, PAGE.width - 14, PAGE.height - 14);
    drawCornerBrackets(doc, 7, 7, PAGE.width - 14, PAGE.height - 14, 4.5, COLORS.accent);

    // Header band
    doc.setFillColor(...COLORS.panel);
    doc.rect(7.3, 7.3, PAGE.width - 14.6, PAGE.headerHeight - 7.3, 'F');

    // Left emblem bar
    doc.setFillColor(...COLORS.accent);
    doc.rect(PAGE.marginX, 11.2, 1.4, 9.2, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(...COLORS.textPrimary);
    doc.text('BLACK SHARK', PAGE.marginX + 4, 15.6);

    doc.setFont('courier', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...COLORS.accent);
    doc.text('TACTICAL TRACK ANALYZER // DOSSIÊ DE INTELIGÊNCIA SONORA', PAGE.marginX + 4, 19.8);

    // Right status telemetry
    doc.setFont('courier', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(...COLORS.textSecondary);
    doc.text('SEC.LEVEL: ALPHA', PAGE.width - PAGE.marginX, 14.5, { align: 'right' });

    doc.setFont('courier', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(...COLORS.textMuted);
    doc.text(`EMITIDO: ${this.timestamp}`, PAGE.width - PAGE.marginX, 19.3, { align: 'right' });

    // Header divider
    doc.setDrawColor(...COLORS.accent);
    doc.setLineWidth(0.35);
    doc.line(PAGE.marginX, PAGE.headerHeight, PAGE.width - PAGE.marginX, PAGE.headerHeight);
  }

  private addPage(): void {
    this.doc.addPage('a4', 'portrait');
    this.drawPageChrome();
    this.cursorY = CONTENT_TOP;
  }

  private ensureSpace(requiredHeight: number): void {
    if (this.cursorY + requiredHeight > CONTENT_BOTTOM) {
      this.addPage();
    }
  }

  public drawSectionHeader(code: string, title: string, badge?: string): void {
    this.ensureSpace(14);
    const { doc } = this;
    const x = PAGE.marginX;
    const y = this.cursorY;

    doc.setFillColor(...COLORS.accent);
    doc.rect(x, y, 2.2, 5.5, 'F');

    doc.setFont('courier', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...COLORS.accent);
    doc.text(sanitizePdfText(code), x + 4.5, y + 3.9);

    const codeWidth = doc.getTextWidth(sanitizePdfText(code));
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(...COLORS.textPrimary);
    doc.text(sanitizePdfText(title.toUpperCase()), x + 6.5 + codeWidth, y + 4.1);

    if (badge) {
      const cleanBadge = sanitizePdfText(badge.toUpperCase());
      doc.setFont('courier', 'bold');
      doc.setFontSize(6.5);
      const badgeW = doc.getTextWidth(cleanBadge) + 4;
      const badgeX = PAGE.width - PAGE.marginX - badgeW;
      doc.setDrawColor(...COLORS.accent);
      doc.setLineWidth(0.25);
      doc.rect(badgeX, y + 0.5, badgeW, 4.6);
      doc.setTextColor(...COLORS.accent);
      doc.text(cleanBadge, badgeX + 2, y + 3.6);
    }

    doc.setDrawColor(...COLORS.border);
    doc.setLineWidth(0.25);
    doc.line(x, y + 7, PAGE.width - PAGE.marginX, y + 7);

    this.cursorY = y + 10.5;
  }

  public drawTargetIdentity(payload: TacticalPdfReportPayload): void {
    const resolvedTitle = sanitizePdfText(
      payload.audioMetadata?.title ||
        payload.targetFileName.replace(/\.[^/.]+$/, '') ||
        'NÃO IDENTIFICADO',
    );
    const resolvedArtist = sanitizePdfText(payload.audioMetadata?.artist || 'DESCONHECIDO');
    const fileLabel = sanitizePdfText(payload.targetFileName);
    const sizeLabel = formatFileSize(payload.fileSizeBytes);

    this.ensureSpace(28);
    const { doc } = this;
    const x = PAGE.marginX;
    const y = this.cursorY;
    const boxH = 24;

    doc.setFillColor(...COLORS.panel);
    doc.setDrawColor(...COLORS.border);
    doc.setLineWidth(0.3);
    doc.rect(x, y, CONTENT_WIDTH, boxH, 'FD');
    drawCornerBrackets(doc, x, y, CONTENT_WIDTH, boxH, 3);

    // Mid vertical divider
    const midX = x + CONTENT_WIDTH / 2;
    doc.setDrawColor(...COLORS.borderSubtle);
    doc.line(midX, y + 2, midX, y + 14.5);

    // Title
    doc.setFont('courier', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(...COLORS.textMuted);
    doc.text('TÍTULO DA FAIXA', x + 4, y + 5.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...COLORS.textPrimary);
    const titleLines = doc.splitTextToSize(resolvedTitle, CONTENT_WIDTH / 2 - 8) as string[];
    doc.text(titleLines[0] || resolvedTitle, x + 4, y + 11.5);

    // Artist
    doc.setFont('courier', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(...COLORS.textMuted);
    doc.text('ARTISTA ORIGINADOR', midX + 4, y + 5.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...COLORS.accent);
    const artistLines = doc.splitTextToSize(resolvedArtist, CONTENT_WIDTH / 2 - 8) as string[];
    doc.text(artistLines[0] || resolvedArtist, midX + 4, y + 11.5);

    // Bottom file strip
    doc.setDrawColor(...COLORS.borderSubtle);
    doc.line(x + 2, y + 15.5, x + CONTENT_WIDTH - 2, y + 15.5);

    doc.setFont('courier', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...COLORS.textMuted);
    doc.text('ARQUIVO ALVO:', x + 4, y + 20.8);

    doc.setTextColor(...COLORS.textSecondary);
    const truncatedFile = doc.splitTextToSize(fileLabel, CONTENT_WIDTH - 62) as string[];
    doc.text(truncatedFile[0] || fileLabel, x + 26, y + 20.8);

    doc.setTextColor(...COLORS.textMuted);
    doc.text(`PAYLOAD: ${sizeLabel}`, x + CONTENT_WIDTH - 4, y + 20.8, { align: 'right' });

    this.cursorY = y + boxH + 5;
  }

  public drawClubReadiness(data: ClubReadinessData): void {
    const palette = getLevelPalette(data.level);
    const { doc } = this;
    const x = PAGE.marginX;

    doc.setFont('courier', 'normal');
    doc.setFontSize(8);
    const justificationText = sanitizePdfText(data.justification);
    const textColWidth = CONTENT_WIDTH - 58;
    const wrapped = doc.splitTextToSize(justificationText, textColWidth) as string[];
    const boxH = Math.max(22, 10 + wrapped.length * 4.2);

    this.ensureSpace(boxH + 6);
    const y = this.cursorY;

    doc.setFillColor(...palette.bg);
    doc.setDrawColor(...palette.fg);
    doc.setLineWidth(0.45);
    doc.rect(x, y, CONTENT_WIDTH, boxH, 'FD');
    drawCornerBrackets(doc, x, y, CONTENT_WIDTH, boxH, 3, palette.fg);

    // Left rating block
    doc.setFont('courier', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(...palette.fg);
    doc.text('CLUB READINESS', x + 4, y + 6);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.setTextColor(...palette.fg);
    doc.text(sanitizePdfText(data.level.toUpperCase()), x + 4, y + 13.5);

    // Gauge bar
    const gaugeX = x + 4;
    const gaugeY = y + 16.5;
    const gaugeW = 40;
    doc.setFillColor(...COLORS.bg);
    doc.rect(gaugeX, gaugeY, gaugeW, 2.4, 'F');
    doc.setFillColor(...palette.fg);
    doc.rect(gaugeX, gaugeY, gaugeW * palette.ratio, 2.4, 'F');

    // Vertical separator
    doc.setDrawColor(...palette.fg);
    doc.setLineWidth(0.25);
    doc.line(x + 49, y + 3.5, x + 49, y + boxH - 3.5);

    // Justification
    doc.setFont('courier', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...palette.fg);
    doc.text('PARECER TÁTICO DE PISTA', x + 53, y + 6);

    doc.setFont('courier', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...COLORS.textPrimary);
    doc.text(wrapped, x + 53, y + 11);

    this.cursorY = y + boxH + 6;
  }

  public drawDspTelemetry(dsp: DspAnalysisResult): void {
    this.drawSectionHeader('[00]', 'Detector Cirúrgico de BPM & Telemetria DSP', `${dsp.bpm.toFixed(2)} BPM`);

    const { doc } = this;
    const x = PAGE.marginX;
    const gap = 3;
    const cardW = (CONTENT_WIDTH - gap * 3) / 4;
    const cardH = 18;

    this.ensureSpace(cardH * 2 + 16);
    let y = this.cursorY;

    const row1 = [
      { label: 'BPM EXATO DSP', value: `${dsp.bpm.toFixed(2)}`, sub: `Confiança: ${dsp.bpmConfidence}%` },
      { label: 'OITAVAS (÷2 / ×2)', value: `${dsp.halfTimeBpm.toFixed(1)} / ${dsp.doubleTimeBpm.toFixed(1)}`, sub: dsp.secondaryBpm ? `2º pico: ${dsp.secondaryBpm.toFixed(1)}` : 'Sem sub-pico' },
      { label: '1º DOWNBEAT (1.1.1)', value: `${dsp.firstDownbeatSeconds.toFixed(2)}s`, sub: `Duração: ${formatSeconds(dsp.durationSeconds)}` },
      { label: 'ESTABILIDADE / DRIFT', value: `±${dsp.driftBpm.toFixed(2)} BPM`, sub: sanitizePdfText(dsp.stabilityClass) },
    ];

    row1.forEach((cell, idx) => {
      const cx = x + idx * (cardW + gap);
      doc.setFillColor(...COLORS.card);
      doc.setDrawColor(...COLORS.border);
      doc.setLineWidth(0.25);
      doc.rect(cx, y, cardW, cardH, 'FD');

      doc.setFont('courier', 'normal');
      doc.setFontSize(5.8);
      doc.setTextColor(...COLORS.textMuted);
      doc.text(sanitizePdfText(cell.label), cx + 2.5, y + 4.4);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(idx === 0 ? 12 : 9.2);
      doc.setTextColor(...(idx === 0 ? COLORS.accent : COLORS.textPrimary));
      const vLines = doc.splitTextToSize(sanitizePdfText(cell.value), cardW - 5) as string[];
      doc.text(vLines[0] || cell.value, cx + 2.5, y + 11.2);

      doc.setFont('courier', 'normal');
      doc.setFontSize(5.8);
      doc.setTextColor(...COLORS.textSecondary);
      const sLines = doc.splitTextToSize(sanitizePdfText(cell.sub), cardW - 5) as string[];
      doc.text(sLines[0] || cell.sub, cx + 2.5, y + 15.6);
    });

    y += cardH + gap;

    const row2 = [
      { label: 'LUFS INTEGRADO EST.', value: `${dsp.estimatedLufs.toFixed(1)} LUFS`, sub: `RMS: ${dsp.rmsDbfs.toFixed(1)} dBFS` },
      { label: 'TRUE PEAK', value: `${dsp.peakDbfs.toFixed(2)} dBFS`, sub: `${dsp.sampleRate} Hz · ${dsp.channels}ch` },
      { label: 'CREST FACTOR', value: `${dsp.crestFactorDb.toFixed(1)} dB`, sub: 'Margem dinâmica' },
      { label: 'FASE ESTÉREO (L/R)', value: `${dsp.stereoCorrelation >= 0 ? '+' : ''}${dsp.stereoCorrelation.toFixed(2)}`, sub: sanitizePdfText(dsp.monoCompatibility) },
    ];

    row2.forEach((cell, idx) => {
      const cx = x + idx * (cardW + gap);
      doc.setFillColor(...COLORS.card);
      doc.setDrawColor(...COLORS.border);
      doc.setLineWidth(0.25);
      doc.rect(cx, y, cardW, cardH, 'FD');

      doc.setFont('courier', 'normal');
      doc.setFontSize(5.8);
      doc.setTextColor(...COLORS.textMuted);
      doc.text(sanitizePdfText(cell.label), cx + 2.5, y + 4.4);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(...COLORS.textPrimary);
      doc.text(sanitizePdfText(cell.value), cx + 2.5, y + 11.2);

      doc.setFont('courier', 'normal');
      doc.setFontSize(5.8);
      doc.setTextColor(...COLORS.textSecondary);
      doc.text(sanitizePdfText(cell.sub), cx + 2.5, y + 15.6);
    });

    y += cardH + 3;

    // Spectral balance bar
    doc.setFillColor(...COLORS.panel);
    doc.setDrawColor(...COLORS.border);
    doc.rect(x, y, CONTENT_WIDTH, 9.5, 'FD');
    doc.setFont('courier', 'normal');
    doc.setFontSize(6.4);
    doc.setTextColor(...COLORS.textSecondary);
    doc.text(
      `BALANÇO ESPECTRAL: SUB/LOW (<250Hz) ${dsp.spectralBalance.lowPercent}%  |  MID (250-4kHz) ${dsp.spectralBalance.midPercent}%  |  HIGH/AIR (>4kHz) ${dsp.spectralBalance.highPercent}%`,
      x + 3,
      y + 4.1,
    );

    const barW = CONTENT_WIDTH - 6;
    const bx = x + 3;
    const by = y + 5.8;
    const lowW = (barW * dsp.spectralBalance.lowPercent) / 100;
    const midW = (barW * dsp.spectralBalance.midPercent) / 100;
    const highW = Math.max(0, barW - lowW - midW);
    doc.setFillColor(...COLORS.accent);
    doc.rect(bx, by, lowW, 2, 'F');
    doc.setFillColor(...COLORS.textSecondary);
    doc.rect(bx + lowW, by, midW, 2, 'F');
    doc.setFillColor(...COLORS.textMuted);
    doc.rect(bx + lowW + midW, by, highW, 2, 'F');

    this.cursorY = y + 14;
  }

  public drawSpectrometry(summary: SpectrometrySummary): void {
    this.drawSectionHeader(
      '[00B]',
      'Espectrometria de Precisão (15 Hz – 2200 Hz)',
      `${summary.binResolutionHz.toFixed(2)} HZ/BIN · SEM CORTE 20HZ`,
    );

    const { doc } = this;
    const x = PAGE.marginX;

    // Infra-Sub Direct Probe Strip (15-30 Hz)
    this.ensureSpace(24);
    let y = this.cursorY;
    doc.setFillColor(...COLORS.card);
    doc.setDrawColor(...COLORS.border);
    doc.setLineWidth(0.25);
    doc.rect(x, y, CONTENT_WIDTH, 16, 'FD');

    doc.setFont('courier', 'bold');
    doc.setFontSize(6.4);
    doc.setTextColor(...COLORS.accent);
    doc.text(
      `SONDA INFRA-SUB DIRETA (15–30 HZ · ZERO HPF 20 HZ)  |  15 HZ: ${summary.probe15HzPeakDbfs.toFixed(1)} dBFS  |  17 HZ: ${summary.probe17HzPeakDbfs.toFixed(1)} dBFS`,
      x + 3,
      y + 4.4,
    );

    const probeLine = summary.infraSubProbes
      .map((p) => `${p.targetHz}Hz:${p.peakDbfs.toFixed(0)}dB`)
      .join('  ');
    doc.setFont('courier', 'normal');
    doc.setFontSize(6.1);
    doc.setTextColor(...COLORS.textSecondary);
    const wrappedProbes = doc.splitTextToSize(sanitizePdfText(probeLine), CONTENT_WIDTH - 6) as string[];
    doc.text(wrappedProbes.slice(0, 2), x + 3, y + 9.2);

    this.cursorY = y + 19;

    // 12 Separated Frequency Bands Table
    const rowH = 5.4;
    const tableHeaderH = 6.2;
    this.ensureSpace(tableHeaderH + summary.separatedBands.length * rowH + 6);
    y = this.cursorY;

    doc.setFillColor(...COLORS.panel);
    doc.setDrawColor(...COLORS.border);
    doc.rect(x, y, CONTENT_WIDTH, tableHeaderH, 'FD');

    doc.setFont('courier', 'bold');
    doc.setFontSize(6.2);
    doc.setTextColor(...COLORS.accent);
    doc.text('BANDA SEPARADA', x + 2.5, y + 4.1);
    doc.text('FAIXA (HZ)', x + 50, y + 4.1);
    doc.text('PICO dBFS', x + 82, y + 4.1);
    doc.text('RMS dBFS', x + 108, y + 4.1);
    doc.text('ENERGIA', x + 132, y + 4.1);
    doc.text('FOCO (HZ / NOTA)', x + 152, y + 4.1);

    y += tableHeaderH;
    summary.separatedBands.forEach((band, idx) => {
      doc.setFillColor(...(idx % 2 === 0 ? COLORS.card : COLORS.panel));
      doc.setDrawColor(...COLORS.borderSubtle);
      doc.rect(x, y, CONTENT_WIDTH, rowH, 'FD');

      doc.setFont('courier', 'bold');
      doc.setFontSize(6.2);
      doc.setTextColor(...COLORS.textPrimary);
      doc.text(sanitizePdfText(band.label), x + 2.5, y + 3.7);

      doc.setFont('courier', 'normal');
      doc.setTextColor(...COLORS.accent);
      doc.text(sanitizePdfText(band.shortLabel), x + 50, y + 3.7);

      doc.setTextColor(...COLORS.textPrimary);
      doc.text(`${band.peakDbfs.toFixed(1)}`, x + 82, y + 3.7);
      doc.setTextColor(...COLORS.textSecondary);
      doc.text(`${band.rmsDbfs.toFixed(1)}`, x + 108, y + 3.7);
      doc.text(`${band.energyPercent.toFixed(1)}%`, x + 132, y + 3.7);
      doc.text(
        sanitizePdfText(`${band.dominantHz.toFixed(1)} Hz (${band.dominantNote})`),
        x + 152,
        y + 3.7,
      );

      y += rowH;
    });

    this.cursorY = y + 4;

    // Top Dominant Discrete Peaks Summary
    if (summary.dominantPeaks.length > 0) {
      this.ensureSpace(14);
      const peakStr = summary.dominantPeaks
        .map((p) => `${p.hz.toFixed(1)} Hz (${p.note}, ${p.peakDbfs.toFixed(1)} dBFS)`)
        .join('  |  ');
      doc.setFont('courier', 'bold');
      doc.setFontSize(6.3);
      doc.setTextColor(...COLORS.accent);
      doc.text('PICOS FREQUENCIAIS DOMINANTES (15–2200 HZ):', x, this.cursorY + 2);
      doc.setFont('courier', 'normal');
      doc.setFontSize(6.2);
      doc.setTextColor(...COLORS.textSecondary);
      const wrappedPeaks = doc.splitTextToSize(sanitizePdfText(peakStr), CONTENT_WIDTH) as string[];
      doc.text(wrappedPeaks, x, this.cursorY + 6.2);
      this.cursorY += 6.2 + wrappedPeaks.length * 3.6 + 3;
    }
  }

  public drawDecisionsMatrix(data: DecisionsAssessment): void {
    this.drawSectionHeader(
      '[01]',
      'Matriz Calibrada de Pista (Decisions API)',
      `SLOT: ${data.setSlot.slotLabel}`,
    );

    const { doc } = this;
    const x = PAGE.marginX;
    const items = [
      { label: 'PRONTIDÃO DE CLUB', pct: data.clubReadiness.normalizedPercent, conf: data.clubReadiness.confidencePercent, detail: data.clubReadiness.topLabel },
      { label: 'TRADUÇÃO DE SUB-GRAVE (PA)', pct: data.lowEndTranslation.normalizedPercent, conf: data.lowEndTranslation.confidencePercent, detail: data.lowEndTranslation.topLabel },
      { label: 'LIMPEZA DE MIX-IN / MIX-OUT', pct: data.mixInCleanliness.normalizedPercent, conf: data.mixInCleanliness.confidencePercent, detail: data.mixInCleanliness.topLabel },
      {
        label: 'RISCO DE CHOQUE VOCAL',
        pct: data.vocalClashRisk.probabilityPercent,
        conf: data.vocalClashRisk.confidencePercent,
        detail: data.vocalClashRisk.highRisk
          ? 'Alta presença vocal: evite sobrepor vocais em transições longas.'
          : 'Baixo risco de choque vocal: favorável para blends estendidos.',
      },
    ];

    for (const item of items) {
      this.ensureSpace(15);
      const y = this.cursorY;
      doc.setFillColor(...COLORS.card);
      doc.setDrawColor(...COLORS.border);
      doc.setLineWidth(0.25);
      doc.rect(x, y, CONTENT_WIDTH, 13, 'FD');

      doc.setFont('courier', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(...COLORS.textPrimary);
      doc.text(sanitizePdfText(item.label), x + 3, y + 4.4);

      doc.setTextColor(...COLORS.accent);
      doc.text(
        `${item.pct}% (CONFIANÇA: ${item.conf}%)`,
        x + CONTENT_WIDTH - 3,
        y + 4.4,
        { align: 'right' },
      );

      // Bar
      doc.setFillColor(...COLORS.bg);
      doc.rect(x + 3, y + 5.8, CONTENT_WIDTH - 6, 1.8, 'F');
      doc.setFillColor(...COLORS.accent);
      doc.rect(x + 3, y + 5.8, ((CONTENT_WIDTH - 6) * Math.min(100, item.pct)) / 100, 1.8, 'F');

      doc.setFont('courier', 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(...COLORS.textSecondary);
      const dLines = doc.splitTextToSize(sanitizePdfText(item.detail), CONTENT_WIDTH - 6) as string[];
      doc.text(dLines[0] || '', x + 3, y + 11.2);

      this.cursorY = y + 15;
    }

    // Slot summary box
    const slotSummary = data.setSlot.probabilities
      .map((p) => `${p.label}: ${p.percent}%`)
      .join('  |  ');
    this.drawLabeledTextBox(
      `DISTRIBUIÇÃO DE HORÁRIO DO SET (RECOMENDADO: ${data.setSlot.slotLabel.toUpperCase()})`,
      slotSummary,
    );
    this.cursorY += 2;
  }

  public drawAudioMetadata(
    meta: AudioMetadata,
    aiIdentity: TrackIdentity | null,
    grounding: GroundingIntel | null,
  ): void {
    const entries: Array<{ label: string; value: string }> = [];
    if (meta.title) entries.push({ label: 'TÍTULO ORIGINAL', value: sanitizePdfText(meta.title) });
    if (meta.artist) entries.push({ label: 'ARTISTA ORIGINAL', value: sanitizePdfText(meta.artist) });
    if (meta.album) entries.push({ label: 'ÁLBUM', value: sanitizePdfText(meta.album) });
    if (meta.year) entries.push({ label: 'ANO', value: sanitizePdfText(meta.year) });
    if (meta.genre) entries.push({ label: 'GÊNERO ID3', value: sanitizePdfText(meta.genre) });

    if (entries.length === 0 && !aiIdentity && !grounding) return;

    this.drawSectionHeader('[02]', 'Metadados de Áudio & Verificação Web', 'ID3 / GROUNDING');

    const { doc } = this;
    const x = PAGE.marginX;

    if (entries.length > 0) {
      const cols = 3;
      const gap = 3;
      const cellW = (CONTENT_WIDTH - gap * (cols - 1)) / cols;
      const cellH = 13;
      const rows = Math.ceil(entries.length / cols);
      const totalH = rows * cellH + (rows - 1) * gap;

      this.ensureSpace(totalH + 4);
      const startY = this.cursorY;

      entries.forEach((entry, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const cx = x + col * (cellW + gap);
        const cy = startY + row * (cellH + gap);

        doc.setFillColor(...COLORS.card);
        doc.setDrawColor(...COLORS.border);
        doc.setLineWidth(0.25);
        doc.rect(cx, cy, cellW, cellH, 'FD');

        doc.setFont('courier', 'normal');
        doc.setFontSize(6.2);
        doc.setTextColor(...COLORS.textMuted);
        doc.text(entry.label, cx + 3, cy + 4.5);

        doc.setFont('courier', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(...(entry.label === 'ANO' ? COLORS.accent : COLORS.textPrimary));
        const fitted = doc.splitTextToSize(entry.value, cellW - 6) as string[];
        doc.text(fitted[0] || entry.value, cx + 3, cy + 10);
      });

      this.cursorY = startY + totalH + 4;
    }

    if (aiIdentity && (aiIdentity.title || aiIdentity.artist)) {
      this.ensureSpace(18);
      const y = this.cursorY;
      const boxH = 15;

      doc.setFillColor(...COLORS.panel);
      doc.setDrawColor(...COLORS.border);
      doc.setLineWidth(0.25);
      doc.rect(x, y, CONTENT_WIDTH, boxH, 'FD');

      doc.setFont('courier', 'bold');
      doc.setFontSize(6.5);
      doc.setTextColor(...COLORS.accent);
      doc.text('CORRELAÇÃO SONORA (REFERÊNCIA ACÚSTICA IA)', x + 3.5, y + 4.8);

      const correlatedLine = sanitizePdfText(
        `${aiIdentity.title || 'N/D'}  /  ${aiIdentity.artist || 'N/D'}`,
      );
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(...COLORS.textPrimary);
      const lineFit = doc.splitTextToSize(correlatedLine, CONTENT_WIDTH - 7) as string[];
      doc.text(lineFit[0] || correlatedLine, x + 3.5, y + 10);

      doc.setFont('courier', 'normal');
      doc.setFontSize(6.2);
      doc.setTextColor(...COLORS.textMuted);
      doc.text(
        '*Aproximação baseada em características acústicas, timbres e estrutura como referência de estilo.',
        x + 3.5,
        y + 13.4,
      );

      this.cursorY = y + boxH + 4;
    }

    if (grounding && grounding.summary) {
      const sourceLines = grounding.sources.map((s) => `${s.title} (${s.uri})`).join('\n');
      const fullGroundingText = sourceLines
        ? `${grounding.summary}\nFontes verificadas:\n${sourceLines}`
        : grounding.summary;
      this.drawLabeledTextBox('VERIFICAÇÃO DISCOGRÁFICA (GOOGLE SEARCH GROUNDING)', fullGroundingText);
    }

    this.cursorY += 2;
  }

  public drawRekordboxTelemetry(data: RekordboxData): void {
    this.drawSectionHeader('[02]', 'Telemetria DJ & Tags Rekordbox', 'EXPORT READY');

    const { doc } = this;
    const x = PAGE.marginX;
    const gap = 3;
    const cardW = (CONTENT_WIDTH - gap * 3) / 4;
    const cardH = 19;

    this.ensureSpace(cardH + 6);
    const y = this.cursorY;

    const kpis: Array<{
      label: string;
      value: string;
      confidence?: 'Alta' | 'Média' | 'Baixa';
      energyRating?: number;
    }> = [
      { label: 'BPM EXATO', value: String(data.bpm), confidence: data.bpm_confidence },
      { label: 'CAMELOT KEY', value: sanitizePdfText(data.camelot_key), confidence: data.key_confidence },
      { label: 'GÊNERO', value: sanitizePdfText(data.genre), confidence: data.genre_confidence },
      { label: 'ENERGIA', value: `${data.energy_rating}/5`, energyRating: data.energy_rating },
    ];

    kpis.forEach((kpi, idx) => {
      const cx = x + idx * (cardW + gap);
      doc.setFillColor(...COLORS.card);
      doc.setDrawColor(...COLORS.border);
      doc.setLineWidth(0.3);
      doc.rect(cx, y, cardW, cardH, 'FD');

      doc.setFont('courier', 'normal');
      doc.setFontSize(6.2);
      doc.setTextColor(...COLORS.textMuted);
      doc.text(kpi.label, cx + 2.8, y + 4.8);

      if (kpi.confidence) {
        const pal = getLevelPalette(kpi.confidence);
        const badgeText = sanitizePdfText(kpi.confidence.toUpperCase());
        doc.setFont('courier', 'bold');
        doc.setFontSize(5.8);
        const bw = doc.getTextWidth(badgeText) + 2.6;
        const bx = cx + cardW - bw - 2.2;
        doc.setFillColor(...pal.bg);
        doc.rect(bx, y + 1.8, bw, 4, 'F');
        doc.setTextColor(...pal.fg);
        doc.text(badgeText, bx + 1.3, y + 4.5);
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(kpi.label === 'GÊNERO' ? 10 : 13);
      doc.setTextColor(...COLORS.textPrimary);
      const valLines = doc.splitTextToSize(kpi.value, cardW - 5.6) as string[];
      doc.text(valLines[0] || kpi.value, cx + 2.8, y + 12.8);

      if (typeof kpi.energyRating === 'number') {
        const clamped = Math.max(0, Math.min(5, Math.round(kpi.energyRating)));
        const segGap = 1.4;
        const segW = (cardW - 5.6 - segGap * 4) / 5;
        for (let i = 0; i < 5; i++) {
          const sx = cx + 2.8 + i * (segW + segGap);
          doc.setFillColor(...(i < clamped ? COLORS.accent : COLORS.border));
          doc.rect(sx, y + 15, segW, 1.8, 'F');
        }
      }
    });

    this.cursorY = y + cardH + 3.5;

    // Genre details & comments boxes
    this.drawLabeledTextBox('SUBGÊNEROS & INFLUÊNCIAS', data.genre_details);
    this.drawLabeledTextBox('REKORDBOX COMMENTS', data.comments);
    this.cursorY += 2;
  }

  private drawLabeledTextBox(label: string, content: string): void {
    const clean = sanitizePdfText(content);
    if (!clean) return;

    const { doc } = this;
    doc.setFont('courier', 'normal');
    doc.setFontSize(8);
    const lines = doc.splitTextToSize(clean, CONTENT_WIDTH - 7) as string[];
    const boxH = 8 + lines.length * 4;

    this.ensureSpace(boxH + 3);
    const x = PAGE.marginX;
    const y = this.cursorY;

    doc.setFillColor(...COLORS.card);
    doc.setDrawColor(...COLORS.border);
    doc.setLineWidth(0.25);
    doc.rect(x, y, CONTENT_WIDTH, boxH, 'FD');

    doc.setFont('courier', 'normal');
    doc.setFontSize(6.2);
    doc.setTextColor(...COLORS.textMuted);
    doc.text(sanitizePdfText(label), x + 3.5, y + 4.5);

    doc.setFont('courier', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...COLORS.textSecondary);
    doc.text(lines, x + 3.5, y + 9.2);

    this.cursorY = y + boxH + 3;
  }

  public drawStructureTimeline(sections: TrackSection[]): void {
    if (!sections || sections.length === 0) return;

    this.drawSectionHeader('[03]', 'Mapeamento Estrutural no Eixo do Tempo', `${sections.length} SEÇÕES`);

    const { doc } = this;
    const x = PAGE.marginX;
    const maxTime = Math.max(
      1,
      ...sections.map((section) => Math.max(section.end_time_seconds, section.start_time_seconds)),
    );

    const colIdx = x + 3;
    const colSec = x + 14;
    const colStart = x + 78;
    const colEnd = x + 98;
    const colDur = x + 118;
    const colBar = x + 138;
    const barMaxW = CONTENT_WIDTH - 142;

    const drawTableHeader = () => {
      this.ensureSpace(10);
      const hy = this.cursorY;
      doc.setFillColor(...COLORS.card);
      doc.setDrawColor(...COLORS.accent);
      doc.setLineWidth(0.25);
      doc.rect(x, hy, CONTENT_WIDTH, 6.5, 'FD');

      doc.setFont('courier', 'bold');
      doc.setFontSize(6.8);
      doc.setTextColor(...COLORS.accent);
      doc.text('#', colIdx, hy + 4.4);
      doc.text('SEÇÃO', colSec, hy + 4.4);
      doc.text('INÍCIO', colStart, hy + 4.4);
      doc.text('FIM', colEnd, hy + 4.4);
      doc.text('DURAÇÃO', colDur, hy + 4.4);
      doc.text('POSIÇÃO NA FAIXA', colBar, hy + 4.4);

      this.cursorY = hy + 6.5;
    };

    drawTableHeader();

    sections.forEach((sec, index) => {
      const rowH = 6.5;
      if (this.cursorY + rowH > CONTENT_BOTTOM) {
        this.addPage();
        drawTableHeader();
      }

      const ry = this.cursorY;
      doc.setFillColor(...(index % 2 === 0 ? COLORS.panel : COLORS.bg));
      doc.setDrawColor(...COLORS.borderSubtle);
      doc.setLineWidth(0.2);
      doc.rect(x, ry, CONTENT_WIDTH, rowH, 'FD');

      const duration = Math.max(0, sec.end_time_seconds - sec.start_time_seconds);
      doc.setFont('courier', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(...COLORS.textMuted);
      doc.text(String(index + 1).padStart(2, '0'), colIdx, ry + 4.4);

      doc.setFont('courier', 'bold');
      doc.setTextColor(...COLORS.textPrimary);
      const nameFit = doc.splitTextToSize(sanitizePdfText(sec.section), 60) as string[];
      doc.text(nameFit[0] || sanitizePdfText(sec.section), colSec, ry + 4.4);

      doc.setFont('courier', 'normal');
      doc.setTextColor(...COLORS.accent);
      doc.text(formatSeconds(sec.start_time_seconds), colStart, ry + 4.4);
      doc.text(formatSeconds(sec.end_time_seconds), colEnd, ry + 4.4);

      doc.setTextColor(...COLORS.textSecondary);
      doc.text(`${Math.round(duration)}s`, colDur, ry + 4.4);

      // Visual timeline segment bar
      doc.setFillColor(...COLORS.card);
      doc.rect(colBar, ry + 2.2, barMaxW, 2.2, 'F');
      const segStart = (Math.max(0, sec.start_time_seconds) / maxTime) * barMaxW;
      const segW = Math.max(1.5, (duration / maxTime) * barMaxW);
      doc.setFillColor(...COLORS.accent);
      doc.rect(colBar + segStart, ry + 2.2, Math.min(segW, barMaxW - segStart), 2.2, 'F');

      this.cursorY = ry + rowH;
    });

    this.cursorY += 6;
  }

  public drawMarkdownSection(code: string, title: string, badge: string, markdown: string): void {
    const cleanMd = sanitizePdfText(markdown);
    if (!cleanMd) return;

    this.drawSectionHeader(code, title, badge);

    const { doc } = this;
    const x = PAGE.marginX;
    const lines = cleanMd.split(/\r?\n/);

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();

      if (!trimmed) {
        this.cursorY += 2.2;
        continue;
      }

      // Horizontal rule
      if (/^[-*_]{3,}$/.test(trimmed)) {
        this.ensureSpace(5);
        doc.setDrawColor(...COLORS.border);
        doc.setLineWidth(0.25);
        doc.line(x, this.cursorY + 1.5, x + CONTENT_WIDTH, this.cursorY + 1.5);
        this.cursorY += 4.5;
        continue;
      }

      // Headings (#, ##, ###)
      const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const headingText = headingMatch[2].replace(/\*\*/g, '').toUpperCase();
        const fontSize = level === 1 ? 10.5 : level === 2 ? 9.5 : 8.8;

        this.ensureSpace(10);
        this.cursorY += 1.5;

        doc.setFillColor(...COLORS.accent);
        doc.rect(x, this.cursorY - 2.8, 1.2, 3.8, 'F');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(fontSize);
        doc.setTextColor(...COLORS.accent);
        const wrappedHeading = doc.splitTextToSize(headingText, CONTENT_WIDTH - 4) as string[];
        doc.text(wrappedHeading, x + 3, this.cursorY);
        this.cursorY += wrappedHeading.length * 4.5 + 1.5;
        continue;
      }

      // Bullet list items (- or *)
      const bulletMatch = trimmed.match(/^[-*+]\s+(.+)$/);
      if (bulletMatch) {
        const itemText = bulletMatch[1];
        this.drawFormattedLine(itemText, x + 4.5, CONTENT_WIDTH - 5.5, true);
        continue;
      }

      // Numbered list items
      const numMatch = trimmed.match(/^(\d+\.)\s+(.+)$/);
      if (numMatch) {
        const prefix = numMatch[1];
        const body = numMatch[2].replace(/\*\*/g, '');
        doc.setFont('courier', 'normal');
        doc.setFontSize(8);
        const wrapped = doc.splitTextToSize(`${prefix} ${body}`, CONTENT_WIDTH - 3) as string[];
        this.ensureSpace(wrapped.length * 4 + 2);
        doc.setTextColor(...COLORS.textSecondary);
        doc.text(wrapped, x + 1.5, this.cursorY);
        this.cursorY += wrapped.length * 4 + 1.2;
        continue;
      }

      // Regular paragraph
      this.drawFormattedLine(trimmed, x + 1, CONTENT_WIDTH - 2, false);
    }

    this.cursorY += 4;
  }

  private drawFormattedLine(
    rawText: string,
    startX: number,
    maxWidth: number,
    isBullet: boolean,
  ): void {
    const { doc } = this;

    // Detect leading bold label pattern like "**Label:** value" or "**Label**: value"
    const boldLeadMatch = rawText.match(/^\*\*([^*]+)\*\*[:\s-]*(.*)$/);

    if (boldLeadMatch) {
      const label = `${boldLeadMatch[1].replace(/:$/, '').trim()}:`;
      const rest = boldLeadMatch[2].replace(/\*\*/g, '').trim();

      doc.setFont('courier', 'bold');
      doc.setFontSize(8);
      const labelWidth = doc.getTextWidth(label) + 1.8;

      if (rest && labelWidth < maxWidth * 0.55) {
        doc.setFont('courier', 'normal');
        doc.setFontSize(8);
        const firstLineRest = doc.splitTextToSize(rest, maxWidth - labelWidth) as string[];
        const remainingLines =
          firstLineRest.length > 1
            ? (doc.splitTextToSize(
                firstLineRest.slice(1).join(' '),
                maxWidth,
              ) as string[])
            : [];
        const totalLines = 1 + remainingLines.length;

        this.ensureSpace(totalLines * 4 + 2);
        if (isBullet) {
          doc.setFillColor(...COLORS.accent);
          doc.rect(startX - 3.2, this.cursorY - 2, 1.4, 1.4, 'F');
        }

        doc.setFont('courier', 'bold');
        doc.setTextColor(...COLORS.accent);
        doc.text(label, startX, this.cursorY);

        doc.setFont('courier', 'normal');
        doc.setTextColor(...COLORS.textSecondary);
        doc.text(firstLineRest[0] || '', startX + labelWidth, this.cursorY);

        if (remainingLines.length > 0) {
          doc.text(remainingLines, startX, this.cursorY + 4);
        }

        this.cursorY += totalLines * 4 + 1.4;
        return;
      }

      // Fallback when label is wide or standalone
      const combined = rest ? `${label} ${rest}` : label;
      doc.setFont('courier', 'bold');
      doc.setFontSize(8);
      const wrapped = doc.splitTextToSize(combined, maxWidth) as string[];
      this.ensureSpace(wrapped.length * 4 + 2);
      if (isBullet) {
        doc.setFillColor(...COLORS.accent);
        doc.rect(startX - 3.2, this.cursorY - 2, 1.4, 1.4, 'F');
      }
      doc.setTextColor(...COLORS.textPrimary);
      doc.text(wrapped, startX, this.cursorY);
      this.cursorY += wrapped.length * 4 + 1.4;
      return;
    }

    const plain = rawText.replace(/\*\*/g, '').replace(/`/g, '');
    doc.setFont('courier', 'normal');
    doc.setFontSize(8);
    const wrapped = doc.splitTextToSize(plain, maxWidth) as string[];

    this.ensureSpace(wrapped.length * 4 + 2);
    if (isBullet) {
      doc.setFillColor(...COLORS.accent);
      doc.rect(startX - 3.2, this.cursorY - 2, 1.4, 1.4, 'F');
    }
    doc.setTextColor(...COLORS.textSecondary);
    doc.text(wrapped, startX, this.cursorY);
    this.cursorY += wrapped.length * 4 + 1.4;
  }

  private drawFootersOnAllPages(): void {
    const { doc } = this;
    const totalPages = doc.getNumberOfPages();
    const footerY = PAGE.height - 10;

    for (let page = 1; page <= totalPages; page++) {
      doc.setPage(page);

      doc.setDrawColor(...COLORS.border);
      doc.setLineWidth(0.25);
      doc.line(PAGE.marginX, footerY - 4.2, PAGE.width - PAGE.marginX, footerY - 4.2);

      doc.setFont('courier', 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(...COLORS.textMuted);

      const leftText = `ALVO: ${this.targetFileName}`;
      const fittedLeft = doc.splitTextToSize(leftText, 85) as string[];
      doc.text(fittedLeft[0] || leftText, PAGE.marginX, footerY);

      doc.setTextColor(...COLORS.accent);
      doc.text('BLACK SHARK // USO OPERACIONAL', PAGE.width / 2, footerY, { align: 'center' });

      doc.setTextColor(...COLORS.textSecondary);
      doc.text(
        `PÁG. ${String(page).padStart(2, '0')} / ${String(totalPages).padStart(2, '0')}`,
        PAGE.width - PAGE.marginX,
        footerY,
        { align: 'right' },
      );
    }
  }

  public save(): string {
    this.drawFootersOnAllPages();
    const outputName = buildSafePdfFilename(this.targetFileName);
    this.doc.save(outputName);
    return outputName;
  }
}

/**
 * Generates and downloads a tactically themed A4 PDF dossier containing all extracted
 * metadata, club readiness score, Rekordbox telemetry, structural timeline, and AI audits.
 */
export function generateAndDownloadTacticalPdf(payload: TacticalPdfReportPayload): string {
  const hasContent = Boolean(
    payload.dsp ||
      payload.decisions ||
      payload.grounding ||
      payload.audioMetadata ||
      payload.trackIdentity ||
      payload.clubReadiness ||
      payload.rekordbox ||
      (payload.structure && payload.structure.length > 0) ||
      payload.trackReview ||
      payload.soundDesign ||
      payload.mixMaster,
  );

  if (!hasContent) {
    throw new Error('Nenhum dado de análise disponível para exportar em PDF.');
  }

  const builder = new TacticalPdfBuilder(payload.targetFileName || 'track_alvo');

  builder.drawTargetIdentity(payload);

  if (payload.dsp) {
    builder.drawDspTelemetry(payload.dsp);
    if (payload.dsp.spectrometrySummary) {
      builder.drawSpectrometry(payload.dsp.spectrometrySummary);
    }
  }

  if (payload.clubReadiness) {
    builder.drawClubReadiness(payload.clubReadiness);
  }

  if (payload.decisions) {
    builder.drawDecisionsMatrix(payload.decisions);
  }

  if (payload.audioMetadata || payload.trackIdentity || payload.grounding) {
    builder.drawAudioMetadata(
      payload.audioMetadata ?? {},
      payload.trackIdentity,
      payload.grounding ?? null,
    );
  }

  if (payload.rekordbox) {
    builder.drawRekordboxTelemetry(payload.rekordbox);
  }

  if (payload.structure && payload.structure.length > 0) {
    builder.drawStructureTimeline(payload.structure);
  }

  if (payload.trackReview) {
    builder.drawMarkdownSection(
      '[04]',
      'Saída de Inteligência Tática',
      'VERIFICADO',
      payload.trackReview,
    );
  }

  if (payload.soundDesign) {
    builder.drawMarkdownSection(
      '[05]',
      'Engenharia Reversa: Sound Design',
      'DEEP-DIVE',
      payload.soundDesign,
    );
  }

  if (payload.mixMaster) {
    builder.drawMarkdownSection(
      '[06]',
      'Auditoria de Mixagem e Masterização',
      'ESTÚDIO TÁTICO',
      payload.mixMaster,
    );
  }

  return builder.save();
}

import type { ScoreBreakdown, SongAnalysis } from '../../../shared/types';

export interface PitchDetectionResult {
  frequencyHz: number | null;
  confidence: number;
  rms: number;
  midiNote: number | null;
}

/**
 * Deteccao de pitch vocal (F0) baseada no algoritmo YIN (diferenca cumulativa normalizada).
 * Faz decimacao automatica para ~16 kHz quando sampleRate >= 32 kHz (voz humana <= 1050 Hz),
 * reduzindo o custo de CPU em ~9x na main thread e evitando falhas de audio.
 */
export function detectPitchYin(
  buffer: Float32Array,
  sampleRate: number,
  noiseGateRms = 0.015,
): PitchDetectionResult {
  let sumSq = 0;
  for (let i = 0; i < buffer.length; i++) {
    sumSq += buffer[i] * buffer[i];
  }
  const rms = Math.sqrt(sumSq / Math.max(1, buffer.length));
  if (rms < noiseGateRms) {
    return { frequencyHz: null, confidence: 0, rms, midiNote: null };
  }

  // Decimacao leve com media de bloco (filtro passa-baixa anti-aliasing simples)
  const decimation = sampleRate >= 40000 ? 3 : sampleRate >= 28000 ? 2 : 1;
  let workBuf = buffer;
  let workSr = sampleRate;
  if (decimation > 1) {
    const decLen = Math.floor(buffer.length / decimation);
    workBuf = new Float32Array(decLen);
    for (let i = 0; i < decLen; i++) {
      let acc = 0;
      const base = i * decimation;
      for (let k = 0; k < decimation; k++) {
        acc += buffer[base + k];
      }
      workBuf[i] = acc / decimation;
    }
    workSr = sampleRate / decimation;
  }

  const halfSize = Math.floor(workBuf.length / 2);
  const minTau = Math.max(2, Math.floor(workSr / 1050));
  const maxTau = Math.min(halfSize - 1, Math.ceil(workSr / 80));

  const yinBuffer = new Float32Array(maxTau + 1);
  let runningSum = 0;
  yinBuffer[0] = 1;

  for (let tau = 1; tau <= maxTau; tau++) {
    let diff = 0;
    for (let i = 0; i < halfSize; i++) {
      const delta = workBuf[i] - workBuf[i + tau];
      diff += delta * delta;
    }
    runningSum += diff;
    yinBuffer[tau] = runningSum > 0 ? (diff * tau) / runningSum : 1;
  }

  const threshold = 0.16;
  let tauEstimate = -1;

  for (let tau = minTau; tau <= maxTau; tau++) {
    if (yinBuffer[tau] < threshold) {
      while (tau + 1 <= maxTau && yinBuffer[tau + 1] < yinBuffer[tau]) {
        tau++;
      }
      tauEstimate = tau;
      break;
    }
  }

  if (tauEstimate === -1) {
    let bestVal = 0.25;
    for (let tau = minTau; tau <= maxTau; tau++) {
      if (yinBuffer[tau] < bestVal) {
        bestVal = yinBuffer[tau];
        tauEstimate = tau;
      }
    }
  }

  if (tauEstimate === -1) {
    return { frequencyHz: null, confidence: 0, rms, midiNote: null };
  }

  // Interpolacao parabolica para sub-sample precision
  let betterTau = tauEstimate;
  if (tauEstimate > minTau && tauEstimate < maxTau) {
    const s0 = yinBuffer[tauEstimate - 1];
    const s1 = yinBuffer[tauEstimate];
    const s2 = yinBuffer[tauEstimate + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-9) {
      betterTau = tauEstimate + (s2 - s0) / denom;
    }
  }

  const frequencyHz = workSr / betterTau;
  const confidence = Math.max(0, Math.min(1, 1 - yinBuffer[tauEstimate]));
  const midiNote = 69 + 12 * Math.log2(frequencyHz / 440);

  return {
    frequencyHz,
    confidence,
    rms,
    midiNote,
  };
}

const NOTE_LABELS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiToNoteInfo(midiNote: number): { noteName: string; centsOff: number } {
  const nearest = Math.round(midiNote);
  const centsOff = Math.round((midiNote - nearest) * 100);
  const name = NOTE_LABELS[((nearest % 12) + 12) % 12];
  const octave = Math.floor(nearest / 12) - 1;
  return { noteName: `${name}${octave}`, centsOff };
}

/**
 * Distancia minima em cents entre uma nota MIDI continua e a escala musical alvo (independente de oitava).
 */
export function distanceToScaleCents(midiNote: number, scalePitchClasses: number[]): number {
  if (scalePitchClasses.length === 0) return 0;
  const pitchClassContinuous = ((midiNote % 12) + 12) % 12;
  let minSemitones = 12;

  for (const targetPc of scalePitchClasses) {
    let diff = Math.abs(pitchClassContinuous - targetPc);
    if (diff > 6) diff = 12 - diff;
    if (diff < minSemitones) minSemitones = diff;
  }

  return minSemitones * 100;
}

/**
 * Acumula quadros vocais em tempo real durante a apresentacao e gera uma pontuacao
 * confiavel, reproduzivel e transparente em 4 criterios.
 */
export class VocalScoringSession {
  private readonly scalePitchClasses: number[];
  private readonly energyProfile: number[];
  private readonly windowSec: number;
  private readonly activeThreshold: number;

  private totalFrames = 0;
  private expectedActiveFrames = 0;
  private voicedInActiveFrames = 0;
  private voicedFrames = 0;

  private pitchAccuracySum = 0;
  private stabilitySamples = 0;
  private stabilityScoreSum = 0;
  private lastMidiNote: number | null = null;
  private lastVoicedAtSec = -10;

  private rmsValues: number[] = [];
  private clippedFrames = 0;

  constructor(analysis: SongAnalysis | null, pitchSemitones = 0) {
    const baseScale = analysis?.scalePitchClasses?.length
      ? analysis.scalePitchClasses
      : [0, 2, 4, 5, 7, 9, 11]; // Fallback C Maior se ainda nao houver analise

    // Transpoe a escala alvo conforme o ajuste de tom selecionado pelo cantor
    this.scalePitchClasses = baseScale.map((pc) => (((pc + pitchSemitones) % 12) + 12) % 12);
    this.energyProfile = analysis?.energyProfile ?? [];
    this.windowSec = analysis?.windowSec ?? 0.5;
    this.activeThreshold = analysis?.activeThreshold ?? 0.22;
  }

  public ingestFrame(
    samples: Float32Array,
    sampleRate: number,
    songTimeSec: number,
    micLatencyMs = 0,
  ): {
    isVoiced: boolean;
    rms: number;
    midiNote: number | null;
    noteName: string | null;
    centsOff: number;
    inTuneScore: number;
    liveScore: number;
  } {
    this.totalFrames++;
    const alignedTimeSec = Math.max(0, songTimeSec - micLatencyMs / 1000);
    const isExpectedActive = this.isSongActiveAt(alignedTimeSec);
    if (isExpectedActive) {
      this.expectedActiveFrames++;
    }

    // Checa saturacao (clipping)
    let peak = 0;
    for (let i = 0; i < samples.length; i++) {
      const a = Math.abs(samples[i]);
      if (a > peak) peak = a;
    }
    if (peak > 0.96) {
      this.clippedFrames++;
    }

    const pitch = detectPitchYin(samples, sampleRate, 0.014);
    const isVoiced = pitch.midiNote !== null && pitch.confidence >= 0.65;
    let inTuneScore = 0;

    if (isVoiced && pitch.midiNote !== null) {
      this.voicedFrames++;
      if (isExpectedActive) {
        this.voicedInActiveFrames++;
      }
      this.rmsValues.push(pitch.rms);

      // 1. Afinacao em relacao a escala da musica (0..100)
      const centsOff = distanceToScaleCents(pitch.midiNote, this.scalePitchClasses);
      if (centsOff <= 24) {
        inTuneScore = 100;
      } else if (centsOff <= 55) {
        inTuneScore = 100 - ((centsOff - 24) / 31) * 45;
      } else {
        inTuneScore = Math.max(10, 55 - ((centsOff - 55) / 45) * 45);
      }
      this.pitchAccuracySum += inTuneScore;

      // 2. Estabilidade vocal em notas sustentadas (intervalo curto entre frames)
      if (this.lastMidiNote !== null && alignedTimeSec - this.lastVoicedAtSec <= 0.18) {
        const deltaCents = Math.abs(pitch.midiNote - this.lastMidiNote) * 100;
        // Ignora saltos melodicos intencionais (> 180 cents = nova nota da melodia)
        if (deltaCents <= 180) {
          const frameStability =
            deltaCents <= 30
              ? 100
              : Math.max(20, 100 - ((deltaCents - 30) / 150) * 80);
          this.stabilityScoreSum += frameStability;
          this.stabilitySamples++;
        }
      }

      this.lastMidiNote = pitch.midiNote;
      this.lastVoicedAtSec = alignedTimeSec;
    }

    const noteInfo = isVoiced && pitch.midiNote !== null ? midiToNoteInfo(pitch.midiNote) : null;

    return {
      isVoiced,
      rms: pitch.rms,
      midiNote: pitch.midiNote,
      noteName: noteInfo?.noteName ?? null,
      centsOff: noteInfo?.centsOff ?? 0,
      inTuneScore: Math.round(inTuneScore),
      liveScore: this.finalize().total,
    };
  }

  private isSongActiveAt(timeSec: number): boolean {
    if (this.energyProfile.length === 0) return true;
    const idx = Math.floor(timeSec / this.windowSec);
    if (idx < 0 || idx >= this.energyProfile.length) return false;
    return this.energyProfile[idx] >= this.activeThreshold;
  }

  public finalize(): ScoreBreakdown {
    const voicedRatio =
      this.expectedActiveFrames > 0
        ? Math.min(1, this.voicedInActiveFrames / this.expectedActiveFrames)
        : this.totalFrames > 0
          ? this.voicedFrames / this.totalFrames
          : 0;

    if (this.voicedFrames < 8) {
      return {
        total: 0,
        pitchAccuracy: 0,
        pitchStability: 0,
        rhythmPresence: 0,
        dynamicsControl: 0,
        grade: 'D',
        feedback: 'Pouca voz detectada no microfone. Verifique o volume ou a calibração.',
        activeFrames: this.voicedFrames,
        voicedRatio: Math.round(voicedRatio * 100) / 100,
      };
    }

    const pitchAccuracy = clampScore(this.pitchAccuracySum / this.voicedFrames);
    const pitchStability =
      this.stabilitySamples > 0
        ? clampScore(this.stabilityScoreSum / this.stabilitySamples)
        : clampScore(pitchAccuracy * 0.9);

    // Presenca ideal: cantar entre 45% e 85% das janelas ativas da musica (pausas entre versos sao normais)
    const targetPresence = 0.52;
    const rhythmPresence = clampScore(
      voicedRatio >= targetPresence
        ? 85 + Math.min(15, ((voicedRatio - targetPresence) / 0.35) * 15)
        : (voicedRatio / targetPresence) * 85,
    );

    // Dinamica e controle: media de volume saudavel + penalidade por saturacao (clipping)
    const avgRms =
      this.rmsValues.reduce((acc, v) => acc + v, 0) / Math.max(1, this.rmsValues.length);
    const variance =
      this.rmsValues.reduce((acc, v) => acc + (v - avgRms) * (v - avgRms), 0) /
      Math.max(1, this.rmsValues.length);
    const cv = Math.sqrt(variance) / Math.max(avgRms, 1e-4);
    const clipRatio = this.clippedFrames / Math.max(1, this.voicedFrames);
    const dynamicsBase = avgRms >= 0.03 ? 92 : 65 + (avgRms / 0.03) * 27;
    const dynamicsPenalty = Math.max(0, (cv - 0.85) * 25) + clipRatio * 45;
    const dynamicsControl = clampScore(dynamicsBase - dynamicsPenalty);

    // Fator de participacao evita nota 95 cantando apenas 2 segundos da musica
    const participationFactor =
      this.expectedActiveFrames > 25 ? Math.min(1, 0.35 + (voicedRatio / 0.35) * 0.65) : 1;

    const rawTotal =
      (pitchAccuracy * 0.4 +
        pitchStability * 0.25 +
        rhythmPresence * 0.2 +
        dynamicsControl * 0.15) *
      participationFactor;
    const total = clampScore(rawTotal);

    const grade = computeGrade(total);
    const feedback = buildFeedback(total, pitchAccuracy, pitchStability, rhythmPresence);

    return {
      total,
      pitchAccuracy,
      pitchStability,
      rhythmPresence,
      dynamicsControl,
      grade,
      feedback,
      activeFrames: this.voicedFrames,
      voicedRatio: Math.round(voicedRatio * 100) / 100,
    };
  }
}

function clampScore(value: number): number {
  return Math.round(Math.max(0, Math.min(100, value)) * 10) / 10;
}

function computeGrade(total: number): ScoreBreakdown['grade'] {
  if (total >= 90) return 'S';
  if (total >= 80) return 'A';
  if (total >= 68) return 'B';
  if (total >= 52) return 'C';
  return 'D';
}

function buildFeedback(
  total: number,
  pitchAccuracy: number,
  pitchStability: number,
  rhythmPresence: number,
): string {
  if (total >= 90) return 'Performance de palco! Afinação precisa e ótimo controle vocal.';
  if (total >= 80) return 'Excelente apresentação! Voz firme e bem encaixada na tonalidade.';
  if (pitchAccuracy < 65) return 'Dica: experimente ajustar o tom (+/- semitons) para sua região vocal.';
  if (rhythmPresence < 60) return 'Cante com mais continuidade nos refrões e verifique o atraso (sync).';
  if (pitchStability < 65) return 'Boa energia! Sustente as notas finais com mais firmeza.';
  return 'Boa apresentação! Continue praticando para subir no ranking.';
}

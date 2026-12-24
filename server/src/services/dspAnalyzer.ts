import { spawn } from 'node:child_process';
import type { SongAnalysis } from '../../../shared/types.js';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const MAJOR_SCALE_INTERVALS = [0, 2, 4, 5, 7, 9, 11];
const MINOR_SCALE_INTERVALS = [0, 2, 3, 5, 7, 8, 10];

// Perfis tonais padrao (pesos harmonicos para correlacao de escala maior e menor)
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

/**
 * Decodifica audio de qualquer arquivo de midia via ffmpeg para PCM Float32 mono 16kHz
 * e extrai assinatura DSP: tonalidade/escala, BPM, loudness/normalizacao e mapa de energia.
 */
export async function analyzeMediaFile(
  mediaPath: string,
  ffmpegPath: string,
): Promise<SongAnalysis> {
  const sampleRate = 16_000;
  const samples = await decodeToMonoFloat32(mediaPath, ffmpegPath, sampleRate);
  return analyzePcmSamples(samples, sampleRate);
}

function decodeToMonoFloat32(
  mediaPath: string,
  ffmpegPath: string,
  sampleRate: number,
): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const args = [
      '-v',
      'error',
      '-i',
      mediaPath,
      '-vn',
      '-ac',
      '1',
      '-ar',
      String(sampleRate),
      '-f',
      'f32le',
      'pipe:1',
    ];

    const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let stderr = '';

    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`ffmpeg falhou na análise DSP (${code}): ${stderr.slice(-240)}`));
        return;
      }
      const full = Buffer.concat(chunks);
      const count = Math.floor(full.byteLength / 4);
      const result = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        result[i] = full.readFloatLE(i * 4);
      }
      resolve(result);
    });
  });
}

/**
 * Nucleo puro de analise DSP (testavel em unit tests sem depender de ffmpeg).
 */
export function analyzePcmSamples(samples: Float32Array, sampleRate: number): SongAnalysis {
  const durationSec = samples.length / sampleRate;

  // 1. Loudness (RMS aproximado em dB/LUFS) e pico dBFS
  let sumSq = 0;
  let peak = 1e-9;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    sumSq += v * v;
    const abs = Math.abs(v);
    if (abs > peak) peak = abs;
  }
  const globalRms = Math.sqrt(sumSq / Math.max(1, samples.length));
  const estimatedLufs = Math.max(-60, Math.min(0, 20 * Math.log10(Math.max(globalRms, 1e-6)) - 0.7));
  const peakDbfs = Math.max(-60, Math.min(0, 20 * Math.log10(peak)));
  const targetLufs = -14;
  const recommendedGainDb =
    Math.round(Math.max(-12, Math.min(12, targetLufs - estimatedLufs)) * 10) / 10;

  // 2. Mapa de energia em janelas de 0.5 s
  const windowSec = 0.5;
  const windowSamples = Math.max(1, Math.floor(sampleRate * windowSec));
  const rawEnergies: number[] = [];
  for (let start = 0; start < samples.length; start += windowSamples) {
    const end = Math.min(samples.length, start + windowSamples);
    let wSq = 0;
    for (let i = start; i < end; i++) {
      wSq += samples[i] * samples[i];
    }
    rawEnergies.push(Math.sqrt(wSq / Math.max(1, end - start)));
  }

  const sortedEnergies = [...rawEnergies].sort((a, b) => a - b);
  const p95 = sortedEnergies[Math.floor(sortedEnergies.length * 0.95)] || 1e-6;
  const energyProfile = rawEnergies.map((e) => Math.round(Math.min(1, e / Math.max(p95, 1e-6)) * 100) / 100);
  const activeThreshold = 0.22;

  // 3. Estimativa de BPM via autocorrelacao do envelope de onsets (janelas de 50ms -> 20 Hz)
  const bpm = estimateBpm(samples, sampleRate);

  // 4. Chromagrama e deteccao de tonalidade (Key/Scale)
  const chromaProfile = computeChromaProfile(samples, sampleRate);
  const { keyIndex, mode } = detectKeyAndMode(chromaProfile);
  const intervals = mode === 'major' ? MAJOR_SCALE_INTERVALS : MINOR_SCALE_INTERVALS;
  const scalePitchClasses = intervals.map((interval) => (keyIndex + interval) % 12);
  const keyName = `${NOTE_NAMES[keyIndex]} ${mode === 'major' ? 'Maior' : 'Menor'}`;

  return {
    version: 1,
    keyIndex,
    keyName,
    mode,
    scalePitchClasses,
    chromaProfile: chromaProfile.map((v) => Math.round(v * 1000) / 1000),
    bpm,
    integratedLufs: Math.round(estimatedLufs * 10) / 10,
    recommendedGainDb,
    peakDbfs: Math.round(peakDbfs * 10) / 10,
    durationSec: Math.round(durationSec * 10) / 10,
    windowSec,
    energyProfile,
    activeThreshold,
    analyzedAt: new Date().toISOString(),
  };
}

function estimateBpm(samples: Float32Array, sampleRate: number): number {
  const hopSec = 0.05; // 20 quadros por segundo
  const hopSamples = Math.max(1, Math.floor(sampleRate * hopSec));
  const frameCount = Math.floor(samples.length / hopSamples);
  if (frameCount < 40) return 110;

  const env = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    let sq = 0;
    const base = f * hopSamples;
    for (let i = 0; i < hopSamples; i++) {
      const s = samples[base + i];
      sq += s * s;
    }
    env[f] = Math.sqrt(sq / hopSamples);
  }

  // Onset = diferenca positiva de energia
  const onset = new Float32Array(frameCount);
  let meanOnset = 0;
  for (let f = 1; f < frameCount; f++) {
    const diff = env[f] - env[f - 1];
    onset[f] = diff > 0 ? diff : 0;
    meanOnset += onset[f];
  }
  meanOnset /= frameCount;
  for (let f = 0; f < frameCount; f++) {
    onset[f] = Math.max(0, onset[f] - meanOnset * 0.5);
  }

  // Busca lag entre 65 BPM e 175 BPM
  const fps = 1 / hopSec;
  const minLag = Math.max(4, Math.floor((60 / 175) * fps));
  const maxLag = Math.min(Math.floor(frameCount / 2), Math.ceil((60 / 65) * fps));

  let bestLag = Math.round((60 / 115) * fps);
  let bestCorr = -1;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    const limit = frameCount - lag;
    for (let i = 0; i < limit; i++) {
      corr += onset[i] * onset[i + lag];
    }
    corr /= limit;
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  const bpm = Math.round((60 * fps) / bestLag);
  return Math.max(65, Math.min(175, bpm));
}

/**
 * Calcula energia por classe de nota (C..B) usando filtro de Goertzel nas oitavas 2 a 5
 * em ate 36 quadros espalhados pela musica (rapido e preciso).
 */
function computeChromaProfile(samples: Float32Array, sampleRate: number): number[] {
  const chroma = new Array<number>(12).fill(0);
  const frameSize = 2048;
  if (samples.length < frameSize) return chroma;

  const numFrames = Math.min(36, Math.max(1, Math.floor(samples.length / frameSize)));
  const step = Math.floor((samples.length - frameSize) / Math.max(1, numFrames));

  // Pre-calcula coeficientes do filtro de Goertzel para cada nota (MIDI 36=C2 ate 83=B5)
  const midiNotes: Array<{ pc: number; coeff: number }> = [];
  for (let midi = 36; midi <= 83; midi++) {
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    if (freq >= sampleRate * 0.45) continue;
    const omega = (2 * Math.PI * freq) / sampleRate;
    midiNotes.push({ pc: midi % 12, coeff: 2 * Math.cos(omega) });
  }

  // Janela de Hann pre-calculada
  const hann = new Float32Array(frameSize);
  for (let i = 0; i < frameSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (frameSize - 1)));
  }

  const windowed = new Float32Array(frameSize);

  for (let f = 0; f < numFrames; f++) {
    const offset = f * step;
    let energy = 0;
    for (let i = 0; i < frameSize; i++) {
      const val = samples[offset + i] * hann[i];
      windowed[i] = val;
      energy += val * val;
    }
    if (energy < 1e-4) continue;

    for (const note of midiNotes) {
      let s1 = 0;
      let s2 = 0;
      const coeff = note.coeff;
      for (let i = 0; i < frameSize; i++) {
        const s0 = windowed[i] + coeff * s1 - s2;
        s2 = s1;
        s1 = s0;
      }
      const power = Math.max(0, s1 * s1 + s2 * s2 - coeff * s1 * s2);
      chroma[note.pc] += Math.sqrt(power);
    }
  }

  const maxVal = Math.max(...chroma, 1e-9);
  return chroma.map((v) => v / maxVal);
}

function detectKeyAndMode(chroma: number[]): { keyIndex: number; mode: 'major' | 'minor' } {
  let bestKey = 0;
  let bestMode: 'major' | 'minor' = 'major';
  let bestCorr = -Infinity;

  for (let root = 0; root < 12; root++) {
    const majorCorr = correlateProfile(chroma, MAJOR_PROFILE, root);
    if (majorCorr > bestCorr) {
      bestCorr = majorCorr;
      bestKey = root;
      bestMode = 'major';
    }
    const minorCorr = correlateProfile(chroma, MINOR_PROFILE, root);
    if (minorCorr > bestCorr) {
      bestCorr = minorCorr;
      bestKey = root;
      bestMode = 'minor';
    }
  }

  return { keyIndex: bestKey, mode: bestMode };
}

function correlateProfile(chroma: number[], profile: number[], root: number): number {
  let meanC = 0;
  let meanP = 0;
  for (let i = 0; i < 12; i++) {
    meanC += chroma[(root + i) % 12];
    meanP += profile[i];
  }
  meanC /= 12;
  meanP /= 12;

  let num = 0;
  let denC = 0;
  let denP = 0;
  for (let i = 0; i < 12; i++) {
    const dc = chroma[(root + i) % 12] - meanC;
    const dp = profile[i] - meanP;
    num += dc * dp;
    denC += dc * dc;
    denP += dp * dp;
  }
  const denom = Math.sqrt(denC * denP);
  return denom > 1e-9 ? num / denom : 0;
}

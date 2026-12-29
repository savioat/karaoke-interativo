import type {
  DuetScoreResult,
  LivePitchFeedback,
  ScoreBreakdown,
  SongAnalysis,
} from '../../../shared/types';
import { VocalScoringSession } from './scoringEngine';
import { FillerMusicPlayer } from './fillerMusic';

export interface MixerSettings {
  musicVolume: number; // 0..1.5
  notebookMicVolume: number; // 0..2
  mobileMicVolume: number; // 0..2
  notebookMonitorEnabled: boolean;
  mobileMonitorEnabled: boolean;
  antiFeedback: boolean;
  autoMix: boolean;
  autoNormalize: boolean;
  pitchSemitones: number; // -6..+6
  tempoRate: number; // 0.75..1.25
  guideVocalLevel: number; // 0..100
  fillerMusicEnabled: boolean;
  fillerMusicVolume: number; // 0..1
  // Fase 3: Efeitos no microfone
  micReverbWet: number; // 0..0.65 (eco de palco)
  micEqLow: number; // -12..+12 dB
  micEqMid: number; // -12..+12 dB
  micEqHigh: number; // -12..+12 dB
  micCompressorEnabled: boolean;
  micNoiseGateThreshold: number; // 0.02..0.25
  reactionsSoundEnabled: boolean;
  audioDelayMs: number; // 0..500
  micLatencyMs: number; // 0..500
}

export interface LiveMeters {
  musicLevel: number; // 0..1
  notebookMicLevel: number; // 0..1
  mobileMicLevel: number; // 0..1
  autoDuckingActive: boolean;
  audioSuspended: boolean;
  fillerMusicPlaying: boolean;
  isRecording: boolean;
  isVoiced: boolean;
  liveScore: number;
  liveScore2: number | null;
  inTuneScore: number;
  pitchFeedback: LivePitchFeedback;
}

export const DEFAULT_MIXER_SETTINGS: MixerSettings = {
  musicVolume: 0.9,
  notebookMicVolume: 1.0,
  mobileMicVolume: 1.0,
  notebookMonitorEnabled: false,
  mobileMonitorEnabled: true,
  antiFeedback: true,
  autoMix: true,
  autoNormalize: true,
  pitchSemitones: 0,
  tempoRate: 1.0,
  guideVocalLevel: 50,
  fillerMusicEnabled: true,
  fillerMusicVolume: 0.35,
  micReverbWet: 0.18,
  micEqLow: 0,
  micEqMid: 1,
  micEqHigh: 1,
  micCompressorEnabled: true,
  micNoiseGateThreshold: 0.08,
  reactionsSoundEnabled: true,
  audioDelayMs: 0,
  micLatencyMs: 70,
};

interface MobilePeerAudio {
  stream: MediaStream;
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  sinkEl: HTMLAudioElement;
}

export interface AudioInputDeviceOption {
  deviceId: string;
  label: string;
  isVirtualMic: boolean;
  isAudioRelay: boolean;
}

const VIRTUAL_MIC_REGEX =
  /(audiorelay|virtual-?mic|vb-?audio|cable\s*output|blackhole|wo\s*mic|sonobus|droidcam|virtual|loopback)/i;
const AUDIORELAY_REGEX = /(audiorelay|virtual-?mic|cable\s*output|blackhole)/i;

/**
 * Gera um Impulse Response (IR) estereo de reverb de palco em memoria (sem arquivos externos).
 */
function createStageReverbBuffer(ctx: AudioContext, durationSec = 1.6, decay = 2.6): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * durationSec);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const env = Math.pow(1 - i / length, decay);
      data[i] = (Math.random() * 2 - 1) * env * 0.45;
    }
  }
  return buffer;
}

/**
 * Motor central de audio no computador (Web Audio API):
 * - Mixa video + microfone notebook + 2+ smartphones WebRTC (Modo Dueto)
 * - Ajuste de Tom (Pitch Shift), Andamento (Tempo) e Controle de Voz Guia (Mid/Side)
 * - Efeitos de microfone: Reverb de palco, EQ 3 bandas, Compressor e Noise Gate
 * - Gravacao local de performances (MediaRecorder) + Efeitos sonoros de reacoes da plateia
 * - Musica ambiente (Filler Music) automatica entre faixas + Anti-Microfonia
 */
export class KaraokeAudioEngine {
  private ctx: AudioContext | null = null;
  private workletReady = false;
  private initPromise: Promise<void> | null = null;

  // Cadeia da musica
  private videoElement: HTMLVideoElement | null = null;
  private mediaSource: MediaElementAudioSourceNode | null = null;
  private musicUserGain: GainNode | null = null;
  private musicNormalizeGain: GainNode | null = null;
  private musicDuckGain: GainNode | null = null;
  private musicDelayNode: DelayNode | null = null;
  private pitchNode: AudioWorkletNode | null = null;
  private guideVocalFilter: BiquadFilterNode | null = null;
  private musicAnalyser: AnalyserNode | null = null;

  // Musica ambiente entre faixas
  private fillerPlayer: FillerMusicPlayer | null = null;
  private fillerMusicPlaying = false;

  // Barramento de efeitos vocais (EQ 3 bandas + Compressor + Reverb de palco)
  private vocalFxInput: GainNode | null = null;
  private vocalEqLow: BiquadFilterNode | null = null;
  private vocalEqMid: BiquadFilterNode | null = null;
  private vocalEqHigh: BiquadFilterNode | null = null;
  private vocalComp: DynamicsCompressorNode | null = null;
  private vocalDryGain: GainNode | null = null;
  private vocalReverbConvolver: ConvolverNode | null = null;
  private vocalReverbWetGain: GainNode | null = null;

  // Cadeia do microfone local (notebook) + protecao anti-microfonia
  private notebookStream: MediaStream | null = null;
  private notebookSource: MediaStreamAudioSourceNode | null = null;
  private notebookGain: GainNode | null = null;
  private notebookHighPass: BiquadFilterNode | null = null;
  private notebookNotch: BiquadFilterNode | null = null;
  private notebookLowPass: BiquadFilterNode | null = null;
  private notebookMonitorGate: GainNode | null = null;
  private notebookMonitorGain: GainNode | null = null;
  private notebookLimiter: DynamicsCompressorNode | null = null;
  private notebookAnalyser: AnalyserNode | null = null;

  // Cadeia de microfones remotos (smartphones WebRTC)
  private mobileContainerEl: HTMLDivElement | null = null;
  private mobileSources = new Map<string, MobilePeerAudio>();
  private mobileBusGain: GainNode | null = null;
  private mobileAnalyser: AnalyserNode | null = null;

  // Pontuacao, Gravacao e Master
  private scoringMixBus: GainNode | null = null;
  private scoringAnalyser: AnalyserNode | null = null;
  private masterCompressor: DynamicsCompressorNode | null = null;
  private recordDestination: MediaStreamAudioDestinationNode | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private recordChunks: Blob[] = [];
  private recordStartedAt = 0;

  private settings: MixerSettings = { ...DEFAULT_MIXER_SETTINGS };
  private currentAnalysis: SongAnalysis | null = null;
  private scoringSession1: VocalScoringSession | null = null;
  private scoringSession2: VocalScoringSession | null = null;
  private scoringIsDuet = false;

  private meterTimer: number | null = null;
  private onMeters?: (meters: LiveMeters) => void;
  private autoDuckingActive = false;

  private readonly fftBuf1 = new Float32Array(2048);
  private readonly fftBuf2 = new Float32Array(2048);
  private readonly meterBuf = new Float32Array(512);

  public setMetersCallback(cb: (meters: LiveMeters) => void): void {
    this.onMeters = cb;
  }

  public async init(videoElement: HTMLVideoElement): Promise<void> {
    if (this.ctx && this.videoElement === videoElement) {
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume().catch(() => {});
      }
      return;
    }

    if (this.initPromise) {
      await this.initPromise;
      return;
    }

    this.initPromise = this.initInternal(videoElement).finally(() => {
      this.initPromise = null;
    });
    await this.initPromise;
  }

  private async initInternal(videoElement: HTMLVideoElement): Promise<void> {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

    this.ctx = new AudioCtx({ latencyHint: 'playback' });
    this.videoElement = videoElement;

    try {
      await this.ctx.audioWorklet.addModule('/worklets/pitch-shifter-processor.js');
      this.workletReady = true;
    } catch (err) {
      console.warn('[AudioEngine] AudioWorklet indisponível, pitch shift desativado:', err);
      this.workletReady = false;
    }

    if (!this.mobileContainerEl) {
      const container = document.createElement('div');
      container.setAttribute('data-karaoke-webrtc-sinks', 'true');
      container.style.display = 'none';
      document.body.appendChild(container);
      this.mobileContainerEl = container;
    }

    this.masterCompressor = this.ctx.createDynamicsCompressor();
    this.masterCompressor.threshold.value = -8;
    this.masterCompressor.knee.value = 12;
    this.masterCompressor.ratio.value = 4;
    this.masterCompressor.attack.value = 0.005;
    this.masterCompressor.release.value = 0.16;
    this.masterCompressor.connect(this.ctx.destination);

    // Destino de gravacao recebe master (musica + efeitos vocais) + voz limpa
    this.recordDestination = this.ctx.createMediaStreamDestination();
    this.masterCompressor.connect(this.recordDestination);

    // Musica ambiente entre apresentacoes
    this.fillerPlayer = new FillerMusicPlayer(this.ctx, this.masterCompressor);

    // Barramento de efeitos vocais (EQ 3 bandas -> Compressor -> Dry + Reverb de palco -> Master)
    this.vocalFxInput = this.ctx.createGain();
    this.vocalEqLow = this.ctx.createBiquadFilter();
    this.vocalEqLow.type = 'lowshelf';
    this.vocalEqLow.frequency.value = 220;

    this.vocalEqMid = this.ctx.createBiquadFilter();
    this.vocalEqMid.type = 'peaking';
    this.vocalEqMid.frequency.value = 1500;
    this.vocalEqMid.Q.value = 1.0;

    this.vocalEqHigh = this.ctx.createBiquadFilter();
    this.vocalEqHigh.type = 'highshelf';
    this.vocalEqHigh.frequency.value = 4200;

    this.vocalComp = this.ctx.createDynamicsCompressor();
    this.vocalComp.threshold.value = -18;
    this.vocalComp.knee.value = 10;
    this.vocalComp.ratio.value = 4;
    this.vocalComp.attack.value = 0.005;
    this.vocalComp.release.value = 0.15;

    this.vocalDryGain = this.ctx.createGain();
    this.vocalDryGain.gain.value = 1.0;

    this.vocalReverbConvolver = this.ctx.createConvolver();
    this.vocalReverbConvolver.buffer = createStageReverbBuffer(this.ctx, 1.5, 2.5);
    this.vocalReverbWetGain = this.ctx.createGain();
    this.vocalReverbWetGain.gain.value = 0.18;

    this.vocalFxInput
      .connect(this.vocalEqLow)
      .connect(this.vocalEqMid)
      .connect(this.vocalEqHigh)
      .connect(this.vocalComp);

    this.vocalComp.connect(this.vocalDryGain).connect(this.masterCompressor);
    this.vocalComp
      .connect(this.vocalReverbConvolver)
      .connect(this.vocalReverbWetGain)
      .connect(this.masterCompressor);

    // Barramento da musica com Mid/Side Center Vocal Control (Controle de Voz Guia)
    this.mediaSource = this.ctx.createMediaElementSource(videoElement);
    this.musicUserGain = this.ctx.createGain();
    this.musicNormalizeGain = this.ctx.createGain();
    this.musicDuckGain = this.ctx.createGain();
    this.musicDelayNode = this.ctx.createDelay(1.0);
    this.musicAnalyser = this.ctx.createAnalyser();
    this.musicAnalyser.fftSize = 1024;

    const splitter = this.ctx.createChannelSplitter(2);
    const merger = this.ctx.createChannelMerger(2);

    const midL = this.ctx.createGain();
    const midR = this.ctx.createGain();
    midL.gain.value = 0.5;
    midR.gain.value = 0.5;

    const sideL = this.ctx.createGain();
    const sideR = this.ctx.createGain();
    sideL.gain.value = 0.5;
    sideR.gain.value = -0.5;

    const midBus = this.ctx.createGain();
    const sideBus = this.ctx.createGain();
    const sideInv = this.ctx.createGain();
    sideInv.gain.value = -1;

    this.guideVocalFilter = this.ctx.createBiquadFilter();
    this.guideVocalFilter.type = 'peaking';
    this.guideVocalFilter.frequency.value = 1150;
    this.guideVocalFilter.Q.value = 0.65;
    this.guideVocalFilter.gain.value = 0;

    splitter.connect(midL, 0);
    splitter.connect(midR, 1);
    midL.connect(midBus);
    midR.connect(midBus);
    midBus.connect(this.guideVocalFilter);

    splitter.connect(sideL, 0);
    splitter.connect(sideR, 1);
    sideL.connect(sideBus);
    sideR.connect(sideBus);
    sideBus.connect(sideInv);

    this.guideVocalFilter.connect(merger, 0, 0);
    sideBus.connect(merger, 0, 0);
    this.guideVocalFilter.connect(merger, 0, 1);
    sideInv.connect(merger, 0, 1);

    const preOutputNode = this.workletReady
      ? (this.pitchNode = new AudioWorkletNode(this.ctx, 'pitch-shifter-processor'))
      : this.musicDelayNode;

    if (this.pitchNode) {
      this.mediaSource
        .connect(this.musicNormalizeGain)
        .connect(this.musicUserGain)
        .connect(this.musicDuckGain)
        .connect(this.musicDelayNode)
        .connect(this.pitchNode);
    } else {
      this.mediaSource
        .connect(this.musicNormalizeGain)
        .connect(this.musicUserGain)
        .connect(this.musicDuckGain)
        .connect(this.musicDelayNode);
    }

    preOutputNode.connect(splitter);
    merger.connect(this.musicAnalyser).connect(this.masterCompressor);

    // Barramento de pontuacao vocal + envio para gravacao
    this.scoringMixBus = this.ctx.createGain();
    this.scoringAnalyser = this.ctx.createAnalyser();
    this.scoringAnalyser.fftSize = 2048;
    this.scoringMixBus.connect(this.scoringAnalyser);
    this.scoringMixBus.connect(this.recordDestination);

    // Barramento de analise + efeito reverb opcional dos microfones remotos (smartphones)
    this.mobileBusGain = this.ctx.createGain();
    this.mobileAnalyser = this.ctx.createAnalyser();
    this.mobileAnalyser.fftSize = 1024;
    this.mobileBusGain.connect(this.mobileAnalyser);
    this.mobileBusGain.connect(this.scoringMixBus);
    // Reverb paralelo suave para smartphones quando reverb > 0 e monitor ativo
    this.mobileBusGain.connect(this.vocalReverbConvolver);

    this.applySettings();
    this.startMeterLoop();
  }

  public async resume(): Promise<void> {
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume().catch(() => {});
    }
    for (const entry of this.mobileSources.values()) {
      entry.sinkEl.play().catch(() => {});
    }
  }

  public updateSettings(patch: Partial<MixerSettings>): void {
    this.settings = { ...this.settings, ...patch };
    this.applySettings();
  }

  public getSettings(): MixerSettings {
    return { ...this.settings };
  }

  public setSongAnalysis(analysis: SongAnalysis | null): void {
    this.currentAnalysis = analysis;
    this.applyNormalization();
  }

  public setStagePlaying(stageIsPlaying: boolean): void {
    if (!this.fillerPlayer) return;
    if (!stageIsPlaying && this.settings.fillerMusicEnabled) {
      this.fillerPlayer.setVolume(this.settings.fillerMusicVolume);
      this.fillerPlayer.start();
      this.fillerMusicPlaying = true;
    } else {
      this.fillerPlayer.stop();
      this.fillerMusicPlaying = false;
    }
  }

  // ==================== GRAVACAO DE PERFORMANCE (FASE 3) ====================

  public startRecording(): boolean {
    if (!this.recordDestination || typeof MediaRecorder === 'undefined') return false;
    if (this.mediaRecorder && this.mediaRecorder.state === 'recording') return true;

    const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
    const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';

    this.recordChunks = [];
    this.recordStartedAt = Date.now();
    this.mediaRecorder = new MediaRecorder(
      this.recordDestination.stream,
      mimeType ? { mimeType } : undefined,
    );
    this.mediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.recordChunks.push(ev.data);
      }
    };
    this.mediaRecorder.start(500);
    return true;
  }

  public async stopRecording(): Promise<{
    blob: Blob;
    durationSec: number;
    mimeType: string;
  } | null> {
    const rec = this.mediaRecorder;
    if (!rec || rec.state === 'inactive') return null;

    return new Promise((resolve) => {
      rec.onstop = () => {
        const mimeType = rec.mimeType || 'audio/webm';
        const blob = new Blob(this.recordChunks, { type: mimeType });
        const durationSec = Math.round(((Date.now() - this.recordStartedAt) / 1000) * 10) / 10;
        this.mediaRecorder = null;
        this.recordChunks = [];
        resolve(blob.size > 1000 ? { blob, durationSec, mimeType } : null);
      };
      rec.stop();
    });
  }

  public isRecordingActive(): boolean {
    return Boolean(this.mediaRecorder && this.mediaRecorder.state === 'recording');
  }

  // ==================== EFEITOS SONOROS DE REACOES DA PLATEIA ====================

  public playReactionSound(kind: 'applause' | 'cheer' | 'sparkle' | 'none'): void {
    if (!this.settings.reactionsSoundEnabled || kind === 'none' || !this.ctx || !this.masterCompressor) {
      return;
    }
    void this.resume();
    const now = this.ctx.currentTime;

    if (kind === 'applause') {
      // Sintetiza aplausos curtos (ruido branco filtrado em banda com pulsos)
      const dur = 0.85;
      const buf = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * dur), this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        const t = i / this.ctx.sampleRate;
        const clapMod = 0.55 + 0.45 * Math.sin(2 * Math.PI * 11 * t);
        const env = Math.sin((Math.PI * i) / data.length);
        data[i] = (Math.random() * 2 - 1) * clapMod * env * 0.3;
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1400;
      bp.Q.value = 0.8;
      src.connect(bp).connect(this.masterCompressor);
      src.start(now);
      return;
    }

    const freqs = kind === 'sparkle' ? [880, 1108.73, 1318.51] : [523.25, 659.25, 783.99, 1046.5];
    freqs.forEach((f, idx) => {
      if (!this.ctx || !this.masterCompressor) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = f;
      const t0 = now + idx * 0.06;
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.exponentialRampToValueAtTime(0.12, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.25);
      osc.connect(gain).connect(this.masterCompressor);
      osc.start(t0);
      osc.stop(t0 + 0.26);
    });
  }

  private applyNormalization(): void {
    if (!this.ctx || !this.musicNormalizeGain) return;
    const gainDb =
      this.settings.autoNormalize && this.currentAnalysis
        ? this.currentAnalysis.recommendedGainDb
        : 0;
    const linear = Math.pow(10, gainDb / 20);
    this.musicNormalizeGain.gain.setTargetAtTime(linear, this.ctx.currentTime, 0.06);
  }

  private applyTempoToVideo(): void {
    const v = this.videoElement as
      | (HTMLVideoElement & {
          preservesPitch?: boolean;
          mozPreservesPitch?: boolean;
          webkitPreservesPitch?: boolean;
        })
      | null;
    if (!v) return;
    const rate = Math.max(0.75, Math.min(1.25, this.settings.tempoRate));
    if ('preservesPitch' in v) v.preservesPitch = true;
    if ('mozPreservesPitch' in v) v.mozPreservesPitch = true;
    if ('webkitPreservesPitch' in v) v.webkitPreservesPitch = true;
    v.playbackRate = rate;
  }

  private applySettings(): void {
    this.applyTempoToVideo();

    if (this.ctx) {
      const now = this.ctx.currentTime;

      this.musicUserGain?.gain.setTargetAtTime(this.settings.musicVolume, now, 0.04);
      this.musicDelayNode?.delayTime.setTargetAtTime(
        Math.max(0, Math.min(0.95, this.settings.audioDelayMs / 1000)),
        now,
        0.04,
      );

      if (this.pitchNode) {
        const param = this.pitchNode.parameters.get('semitones');
        param?.setTargetAtTime(this.settings.pitchSemitones, now, 0.04);
      }

      if (this.guideVocalFilter) {
        const level = Math.max(0, Math.min(100, this.settings.guideVocalLevel));
        const gainDb = level < 50 ? ((level - 50) / 50) * 18 : ((level - 50) / 50) * 8;
        this.guideVocalFilter.gain.setTargetAtTime(gainDb, now, 0.05);
      }

      // Efeitos vocais (EQ, Compressor, Reverb de palco)
      this.vocalEqLow?.gain.setTargetAtTime(this.settings.micEqLow, now, 0.04);
      this.vocalEqMid?.gain.setTargetAtTime(this.settings.micEqMid, now, 0.04);
      this.vocalEqHigh?.gain.setTargetAtTime(this.settings.micEqHigh, now, 0.04);
      if (this.vocalComp) {
        this.vocalComp.ratio.setTargetAtTime(this.settings.micCompressorEnabled ? 4.5 : 1.0, now, 0.04);
      }
      const allowReverb = this.settings.notebookMonitorEnabled || this.settings.mobileMonitorEnabled;
      this.vocalReverbWetGain?.gain.setTargetAtTime(
        allowReverb ? Math.max(0, Math.min(0.65, this.settings.micReverbWet)) : 0,
        now,
        0.05,
      );

      this.notebookGain?.gain.setTargetAtTime(this.settings.notebookMicVolume, now, 0.04);

      const safeNotebookMonitorGain = this.settings.notebookMonitorEnabled
        ? this.settings.antiFeedback
          ? 0.42
          : 0.85
        : 0;
      this.notebookMonitorGain?.gain.setTargetAtTime(safeNotebookMonitorGain, now, 0.03);

      if (this.notebookHighPass) {
        this.notebookHighPass.frequency.setTargetAtTime(
          this.settings.antiFeedback ? 140 : 40,
          now,
          0.03,
        );
      }
      if (this.notebookNotch) {
        this.notebookNotch.gain.setTargetAtTime(this.settings.antiFeedback ? -6.5 : 0, now, 0.03);
      }
      if (this.notebookLowPass) {
        this.notebookLowPass.frequency.setTargetAtTime(
          this.settings.antiFeedback ? 5800 : 18000,
          now,
          0.03,
        );
      }

      this.mobileBusGain?.gain.setTargetAtTime(this.settings.mobileMicVolume, now, 0.04);

      if (this.fillerPlayer) {
        this.fillerPlayer.setVolume(this.settings.fillerMusicVolume);
        const videoPlaying = Boolean(
          this.videoElement && !this.videoElement.paused && !this.videoElement.ended,
        );
        if (!this.settings.fillerMusicEnabled) {
          this.fillerPlayer.stop();
          this.fillerMusicPlaying = false;
        } else if (!videoPlaying) {
          this.fillerPlayer.start();
          this.fillerMusicPlaying = true;
        }
      }

      this.applyNormalization();
    }

    const sinkVol = Math.max(0, Math.min(1, this.settings.mobileMicVolume));
    for (const entry of this.mobileSources.values()) {
      entry.sinkEl.muted = !this.settings.mobileMonitorEnabled;
      entry.sinkEl.volume = sinkVol;
    }
  }

  public static async listAudioInputDevices(): Promise<AudioInputDeviceOption[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'audioinput')
      .map((d, idx) => {
        const label = d.label || `Microfone ${idx + 1}`;
        return {
          deviceId: d.deviceId,
          label,
          isVirtualMic: VIRTUAL_MIC_REGEX.test(label),
          isAudioRelay: AUDIORELAY_REGEX.test(label),
        };
      });
  }

  public async enableNotebookMic(
    enabled: boolean,
    deviceId?: string,
    virtualMusicMode = false,
  ): Promise<boolean> {
    if (!enabled) {
      if (this.notebookStream) {
        this.notebookStream.getTracks().forEach((t) => t.stop());
        this.notebookStream = null;
      }
      this.notebookSource?.disconnect();
      this.notebookSource = null;
      return false;
    }

    if (!this.ctx || !this.scoringMixBus || !this.vocalFxInput) {
      throw new Error('Inicialize o player de áudio antes de ativar o microfone.');
    }
    await this.resume();

    // Hot-swap seguro: encerra a captura anterior se estiver trocando de dispositivo (ex.: Interno -> AudioRelay)
    if (this.notebookStream) {
      this.notebookStream.getTracks().forEach((t) => t.stop());
      this.notebookStream = null;
    }
    this.notebookSource?.disconnect();
    this.notebookSource = null;

    const audioConstraints: MediaTrackConstraints = {
      // Para AudioRelay / microfone virtual musical, evita supressao agressiva para nao cortar notas longas
      echoCancellation: !virtualMusicMode,
      noiseSuppression: !virtualMusicMode,
      autoGainControl: false,
      ...(deviceId && deviceId !== 'default' ? { deviceId: { exact: deviceId } } : {}),
    };

    this.notebookStream = await navigator.mediaDevices.getUserMedia({
      audio: audioConstraints,
      video: false,
    });

    this.notebookSource = this.ctx.createMediaStreamSource(this.notebookStream);

    if (!this.notebookGain) {
      this.notebookGain = this.ctx.createGain();
      this.notebookAnalyser = this.ctx.createAnalyser();
      this.notebookAnalyser.fftSize = 2048;

      this.notebookHighPass = this.ctx.createBiquadFilter();
      this.notebookHighPass.type = 'highpass';
      this.notebookHighPass.frequency.value = 140;

      this.notebookNotch = this.ctx.createBiquadFilter();
      this.notebookNotch.type = 'peaking';
      this.notebookNotch.frequency.value = 3100;
      this.notebookNotch.Q.value = 1.6;
      this.notebookNotch.gain.value = -6.5;

      this.notebookLowPass = this.ctx.createBiquadFilter();
      this.notebookLowPass.type = 'lowpass';
      this.notebookLowPass.frequency.value = 5800;

      this.notebookLimiter = this.ctx.createDynamicsCompressor();
      this.notebookLimiter.threshold.value = -14;
      this.notebookLimiter.knee.value = 6;
      this.notebookLimiter.ratio.value = 12;
      this.notebookLimiter.attack.value = 0.002;
      this.notebookLimiter.release.value = 0.1;

      this.notebookMonitorGate = this.ctx.createGain();
      this.notebookMonitorGate.gain.value = 0;

      this.notebookMonitorGain = this.ctx.createGain();

      this.notebookGain.connect(this.notebookAnalyser);
      this.notebookGain.connect(this.scoringMixBus);

      this.notebookGain
        .connect(this.notebookHighPass)
        .connect(this.notebookNotch)
        .connect(this.notebookLowPass)
        .connect(this.notebookLimiter)
        .connect(this.notebookMonitorGate)
        .connect(this.notebookMonitorGain)
        .connect(this.vocalFxInput);
    }

    this.notebookSource.connect(this.notebookGain);

    this.applySettings();
    return true;
  }

  public attachMobileStream(peerId: string, stream: MediaStream): void {
    this.detachMobileStream(peerId);
    if (!this.ctx || !this.mobileBusGain) return;

    const sinkEl = document.createElement('audio');
    sinkEl.srcObject = stream;
    sinkEl.autoplay = true;
    sinkEl.setAttribute('playsinline', 'true');
    sinkEl.muted = !this.settings.mobileMonitorEnabled;
    sinkEl.volume = Math.max(0, Math.min(1, this.settings.mobileMicVolume));

    if (this.mobileContainerEl) {
      this.mobileContainerEl.appendChild(sinkEl);
    }
    sinkEl.play().catch(() => {});

    const source = this.ctx.createMediaStreamSource(stream);
    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = 2048;

    source.connect(analyser);
    source.connect(this.mobileBusGain);
    this.mobileSources.set(peerId, { stream, source, analyser, sinkEl });
  }

  public hasMobileStream(peerId: string): boolean {
    return this.mobileSources.has(peerId);
  }

  public detachMobileStream(peerId: string): void {
    const existing = this.mobileSources.get(peerId);
    if (!existing) return;
    existing.source.disconnect();
    existing.analyser.disconnect();
    existing.sinkEl.pause();
    existing.sinkEl.srcObject = null;
    existing.sinkEl.remove();
    this.mobileSources.delete(peerId);
  }

  public getActiveMicSource(): 'notebook' | 'smartphone' | 'both' {
    const hasNotebook = Boolean(this.notebookStream);
    const hasMobile = this.mobileSources.size > 0;
    if (hasNotebook && hasMobile) return 'both';
    if (hasMobile) return 'smartphone';
    return 'notebook';
  }

  public startScoring(analysis: SongAnalysis | null, pitchSemitones: number, isDuet = false): void {
    this.setSongAnalysis(analysis);
    this.applyTempoToVideo();
    this.scoringIsDuet = isDuet;
    this.scoringSession1 = new VocalScoringSession(analysis, pitchSemitones);
    this.scoringSession2 = isDuet ? new VocalScoringSession(analysis, pitchSemitones) : null;
  }

  public finishDuetScoring(): DuetScoreResult | null {
    if (!this.scoringSession1) return null;
    const singer1 = this.scoringSession1.finalize();
    const singer2 = this.scoringIsDuet && this.scoringSession2 ? this.scoringSession2.finalize() : null;
    const isDuet = Boolean(this.scoringIsDuet && singer2);

    this.scoringSession1 = null;
    this.scoringSession2 = null;
    this.scoringIsDuet = false;

    if (!isDuet || !singer2) {
      return { isDuet: false, combined: singer1, singer1, singer2: null };
    }

    const combined = combineDuetScores(singer1, singer2);
    return { isDuet: true, combined, singer1, singer2 };
  }

  public finishScoring(): ScoreBreakdown | null {
    return this.finishDuetScoring()?.combined ?? null;
  }

  public playSyncBeep(): void {
    if (!this.ctx || !this.masterCompressor) return;
    void this.resume();
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.frequency.value = 880;
    env.gain.setValueAtTime(0.001, this.ctx.currentTime);
    env.gain.exponentialRampToValueAtTime(0.25, this.ctx.currentTime + 0.01);
    env.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.14);
    osc.connect(env).connect(this.masterCompressor);
    osc.start();
    osc.stop(this.ctx.currentTime + 0.15);
  }

  private getDuetAnalysers(): [AnalyserNode | null, AnalyserNode | null] {
    const mobileList = Array.from(this.mobileSources.values());
    if (mobileList.length >= 2) {
      return [mobileList[0].analyser, mobileList[1].analyser];
    }
    if (this.notebookAnalyser && mobileList.length === 1) {
      return [this.notebookAnalyser, mobileList[0].analyser];
    }
    return [this.scoringAnalyser, this.scoringAnalyser];
  }

  private measureLevel(analyser: AnalyserNode | null): number {
    if (!analyser) return 0;
    analyser.getFloatTimeDomainData(this.meterBuf);
    let sumSq = 0;
    for (let i = 0; i < this.meterBuf.length; i++) {
      sumSq += this.meterBuf[i] * this.meterBuf[i];
    }
    const rms = Math.sqrt(sumSq / this.meterBuf.length);
    return Math.min(1, rms * 3.5);
  }

  private startMeterLoop(): void {
    if (this.meterTimer !== null) window.clearInterval(this.meterTimer);
    this.meterTimer = window.setInterval(() => {
      if (!this.ctx) return;

      const audioSuspended = this.ctx.state === 'suspended';
      const musicLevel = this.measureLevel(this.musicAnalyser);
      const notebookMicLevel = this.measureLevel(this.notebookAnalyser);
      const mobileMicLevel = this.measureLevel(this.mobileAnalyser);
      const maxMicLevel = Math.max(notebookMicLevel, mobileMicLevel);

      if (this.notebookMonitorGate) {
        const gateThreshold = this.settings.antiFeedback ? this.settings.micNoiseGateThreshold : 0;
        if (gateThreshold <= 0.01 || notebookMicLevel > gateThreshold) {
          this.notebookMonitorGate.gain.setTargetAtTime(1.0, this.ctx.currentTime, 0.015);
        } else {
          this.notebookMonitorGate.gain.setTargetAtTime(0.0, this.ctx.currentTime, 0.06);
        }
      }

      if (this.musicDuckGain) {
        if (this.settings.autoMix && maxMicLevel > 0.11) {
          this.autoDuckingActive = true;
          this.musicDuckGain.gain.setTargetAtTime(0.69, this.ctx.currentTime, 0.08);
        } else {
          this.autoDuckingActive = false;
          this.musicDuckGain.gain.setTargetAtTime(1.0, this.ctx.currentTime, 0.25);
        }
      }

      let isVoiced = false;
      let liveScore = 0;
      let liveScore2: number | null = null;
      let inTuneScore = 0;
      let pitchFeedback: LivePitchFeedback = {
        noteName: null,
        centsOff: 0,
        inTuneScore: 0,
        isVoiced: false,
      };

      if (
        this.scoringSession1 &&
        this.videoElement &&
        !this.videoElement.paused &&
        !this.videoElement.ended
      ) {
        if (this.scoringIsDuet && this.scoringSession2) {
          const [a1, a2] = this.getDuetAnalysers();
          if (a1) {
            a1.getFloatTimeDomainData(this.fftBuf1);
            const f1 = this.scoringSession1.ingestFrame(
              this.fftBuf1,
              this.ctx.sampleRate,
              this.videoElement.currentTime,
              this.settings.micLatencyMs,
            );
            isVoiced = f1.isVoiced;
            liveScore = f1.liveScore;
            inTuneScore = f1.inTuneScore;
            pitchFeedback = {
              noteName: f1.noteName,
              centsOff: f1.centsOff,
              inTuneScore: f1.inTuneScore,
              isVoiced: f1.isVoiced,
            };
          }
          if (a2) {
            a2.getFloatTimeDomainData(this.fftBuf2);
            const f2 = this.scoringSession2.ingestFrame(
              this.fftBuf2,
              this.ctx.sampleRate,
              this.videoElement.currentTime,
              this.settings.micLatencyMs,
            );
            isVoiced = isVoiced || f2.isVoiced;
            liveScore2 = f2.liveScore;
          }
        } else if (this.scoringAnalyser) {
          this.scoringAnalyser.getFloatTimeDomainData(this.fftBuf1);
          const frame = this.scoringSession1.ingestFrame(
            this.fftBuf1,
            this.ctx.sampleRate,
            this.videoElement.currentTime,
            this.settings.micLatencyMs,
          );
          isVoiced = frame.isVoiced;
          liveScore = frame.liveScore;
          inTuneScore = frame.inTuneScore;
          pitchFeedback = {
            noteName: frame.noteName,
            centsOff: frame.centsOff,
            inTuneScore: frame.inTuneScore,
            isVoiced: frame.isVoiced,
          };
        }
      }

      this.onMeters?.({
        musicLevel,
        notebookMicLevel,
        mobileMicLevel,
        autoDuckingActive: this.autoDuckingActive,
        audioSuspended,
        fillerMusicPlaying: this.fillerMusicPlaying,
        isRecording: this.isRecordingActive(),
        isVoiced,
        liveScore,
        liveScore2,
        inTuneScore,
        pitchFeedback,
      });
    }, 100);
  }

  public dispose(): void {
    if (this.meterTimer !== null) {
      window.clearInterval(this.meterTimer);
      this.meterTimer = null;
    }
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    }
    this.fillerPlayer?.dispose();
    this.notebookStream?.getTracks().forEach((t) => t.stop());
    for (const peerId of Array.from(this.mobileSources.keys())) {
      this.detachMobileStream(peerId);
    }
    this.mobileContainerEl?.remove();
    this.mobileContainerEl = null;
    void this.ctx?.close();
    this.ctx = null;
  }
}

export function combineDuetScores(s1: ScoreBreakdown, s2: ScoreBreakdown): ScoreBreakdown {
  const avg = (a: number, b: number) => Math.round(((a + b) / 2) * 10) / 10;
  const harmonyBonus =
    s1.total >= 60 && s2.total >= 60
      ? Math.min(3, Math.max(0, 3 - Math.abs(s1.total - s2.total) * 0.1))
      : 0;
  const total = Math.round(Math.min(100, (s1.total + s2.total) / 2 + harmonyBonus) * 10) / 10;
  const grade: ScoreBreakdown['grade'] =
    total >= 90 ? 'S' : total >= 80 ? 'A' : total >= 68 ? 'B' : total >= 52 ? 'C' : 'D';

  return {
    total,
    pitchAccuracy: avg(s1.pitchAccuracy, s2.pitchAccuracy),
    pitchStability: avg(s1.pitchStability, s2.pitchStability),
    rhythmPresence: avg(s1.rhythmPresence, s2.rhythmPresence),
    dynamicsControl: avg(s1.dynamicsControl, s2.dynamicsControl),
    grade,
    feedback:
      total >= 85
        ? 'Dueto em sintonia! Ótima harmonia entre os dois cantores.'
        : 'Bom dueto! Continuem ensaiando o entrosamento nos refrões.',
    activeFrames: s1.activeFrames + s2.activeFrames,
    voicedRatio: Math.round(((s1.voicedRatio + s2.voicedRatio) / 2) * 100) / 100,
  };
}

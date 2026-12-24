import type { DuetScoreResult, ScoreBreakdown, SongAnalysis } from '../../../shared/types';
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
  tempoRate: number; // 0.75..1.25 (Fase 2: andamento sem mudar o tom)
  guideVocalLevel: number; // 0..100 (50 = neutro, <50 atenua voz central, >50 reforca voz guia)
  fillerMusicEnabled: boolean; // Fase 2: musica ambiente nos intervalos
  fillerMusicVolume: number; // 0..1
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
  isVoiced: boolean;
  liveScore: number;
  liveScore2: number | null;
  inTuneScore: number;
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
  audioDelayMs: 0,
  micLatencyMs: 70,
};

interface MobilePeerAudio {
  stream: MediaStream;
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  sinkEl: HTMLAudioElement;
}

/**
 * Motor central de audio no computador (Web Audio API):
 * - Mixa video + microfone notebook + 2+ smartphones WebRTC (Modo Dueto)
 * - Ajuste de Tom (Pitch Shift) e Andamento (Tempo preservando tom) independentes
 * - Controle de Voz Guia (Mid/Side Center Vocal Control) em tempo real
 * - Musica ambiente (Filler Music) automatica entre faixas
 * - Cadeia anti-microfonia no retorno do notebook
 */
export class KaraokeAudioEngine {
  private ctx: AudioContext | null = null;
  private workletReady = false;
  private initPromise: Promise<void> | null = null;

  // Cadeia da musica (inclui processador Mid/Side para Voz Guia)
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

  // Cadeia de microfones remotos (smartphones WebRTC — suporta 2+ para Modo Dueto)
  private mobileContainerEl: HTMLDivElement | null = null;
  private mobileSources = new Map<string, MobilePeerAudio>();
  private mobileBusGain: GainNode | null = null;
  private mobileAnalyser: AnalyserNode | null = null;

  // Barramento de pontuacao (Solo ou Dueto em 2 canais independentes) e Master
  private scoringMixBus: GainNode | null = null;
  private scoringAnalyser: AnalyserNode | null = null;
  private masterCompressor: DynamicsCompressorNode | null = null;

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

    // Musica ambiente entre apresentacoes
    this.fillerPlayer = new FillerMusicPlayer(this.ctx, this.masterCompressor);

    // Barramento da musica com Mid/Side Center Vocal Control (Controle de Voz Guia)
    this.mediaSource = this.ctx.createMediaElementSource(videoElement);
    this.musicUserGain = this.ctx.createGain();
    this.musicNormalizeGain = this.ctx.createGain();
    this.musicDuckGain = this.ctx.createGain();
    this.musicDelayNode = this.ctx.createDelay(1.0);
    this.musicAnalyser = this.ctx.createAnalyser();
    this.musicAnalyser.fftSize = 1024;

    // Mid/Side processor para controlar voz central (Voz Guia)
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

    // Recombinacao L = Mid + Side, R = Mid - Side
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

    // Barramento de pontuacao vocal
    this.scoringMixBus = this.ctx.createGain();
    this.scoringAnalyser = this.ctx.createAnalyser();
    this.scoringAnalyser.fftSize = 2048;
    this.scoringMixBus.connect(this.scoringAnalyser);

    // Barramento de analise dos microfones remotos (smartphones)
    this.mobileBusGain = this.ctx.createGain();
    this.mobileAnalyser = this.ctx.createAnalyser();
    this.mobileAnalyser.fftSize = 1024;
    this.mobileBusGain.connect(this.mobileAnalyser);
    this.mobileBusGain.connect(this.scoringMixBus);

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

  /**
   * Controla a musica ambiente entre faixas (fade-in quando parado, fade-out ao tocar).
   */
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

      // Controle de Voz Guia (Mid/Side): 50 = 0dB, 0 = -18dB (corta voz central), 100 = +8dB (reforca voz guia)
      if (this.guideVocalFilter) {
        const level = Math.max(0, Math.min(100, this.settings.guideVocalLevel));
        const gainDb = level < 50 ? ((level - 50) / 50) * 18 : ((level - 50) / 50) * 8;
        this.guideVocalFilter.gain.setTargetAtTime(gainDb, now, 0.05);
      }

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
        const videoPlaying = Boolean(this.videoElement && !this.videoElement.paused && !this.videoElement.ended);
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

  public async enableNotebookMic(enabled: boolean): Promise<boolean> {
    if (!enabled) {
      if (this.notebookStream) {
        this.notebookStream.getTracks().forEach((t) => t.stop());
        this.notebookStream = null;
      }
      this.notebookSource?.disconnect();
      this.notebookSource = null;
      return false;
    }

    if (!this.ctx || !this.scoringMixBus || !this.masterCompressor) {
      throw new Error('Inicialize o player de áudio antes de ativar o microfone.');
    }
    await this.resume();

    this.notebookStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: false,
      },
      video: false,
    });

    this.notebookSource = this.ctx.createMediaStreamSource(this.notebookStream);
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

    this.notebookSource.connect(this.notebookGain);
    this.notebookGain.connect(this.notebookAnalyser);
    this.notebookGain.connect(this.scoringMixBus);

    this.notebookGain
      .connect(this.notebookHighPass)
      .connect(this.notebookNotch)
      .connect(this.notebookLowPass)
      .connect(this.notebookLimiter)
      .connect(this.notebookMonitorGate)
      .connect(this.notebookMonitorGain)
      .connect(this.masterCompressor);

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
        if (!this.settings.antiFeedback) {
          this.notebookMonitorGate.gain.setTargetAtTime(1.0, this.ctx.currentTime, 0.02);
        } else if (notebookMicLevel > 0.09) {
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
        }
      }

      this.onMeters?.({
        musicLevel,
        notebookMicLevel,
        mobileMicLevel,
        autoDuckingActive: this.autoDuckingActive,
        audioSuspended,
        fillerMusicPlaying: this.fillerMusicPlaying,
        isVoiced,
        liveScore,
        liveScore2,
        inTuneScore,
      });
    }, 100);
  }

  public dispose(): void {
    if (this.meterTimer !== null) {
      window.clearInterval(this.meterTimer);
      this.meterTimer = null;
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
  const harmonyBonus = s1.total >= 60 && s2.total >= 60 ? Math.min(3, Math.max(0, 3 - Math.abs(s1.total - s2.total) * 0.1)) : 0;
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

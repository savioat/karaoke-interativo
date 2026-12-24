import type { ScoreBreakdown, SongAnalysis } from '../../../shared/types';
import { VocalScoringSession } from './scoringEngine';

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
  audioDelayMs: number; // 0..500 (atraso da musica em relacao ao video)
  micLatencyMs: number; // 0..500 (compensacao do microfone na pontuacao)
}

export interface LiveMeters {
  musicLevel: number; // 0..1
  notebookMicLevel: number; // 0..1
  mobileMicLevel: number; // 0..1
  autoDuckingActive: boolean;
  audioSuspended: boolean;
  isVoiced: boolean;
  liveScore: number;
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
  audioDelayMs: 0,
  micLatencyMs: 70,
};

/**
 * Motor central de audio no computador (Web Audio API):
 * - Usa latencyHint 'playback' para evitar underruns/quedas de audio em Linux/Windows
 * - Reproduz streams WebRTC de smartphones via <audio> anexado ao DOM (evita bug de silencio/stutter do Chrome)
 *   enquanto analisa em paralelo para medidores, auto-ducking e pontuacao vocal
 * - Aplica cadeia anti-microfonia (HPF + Notch 3.1kHz + LPF + Limiter + Noise Gate) no microfone do notebook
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
  private musicAnalyser: AnalyserNode | null = null;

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

  // Cadeia do microfone remoto (smartphone WebRTC)
  private mobileContainerEl: HTMLDivElement | null = null;
  private mobileSources = new Map<
    string,
    { stream: MediaStream; source: MediaStreamAudioSourceNode; sinkEl: HTMLAudioElement }
  >();
  private mobileBusGain: GainNode | null = null;
  private mobileAnalyser: AnalyserNode | null = null;

  // Barramento de pontuacao (mistura notebook + smartphone) e Master
  private scoringMixBus: GainNode | null = null;
  private scoringAnalyser: AnalyserNode | null = null;
  private masterCompressor: DynamicsCompressorNode | null = null;

  private settings: MixerSettings = { ...DEFAULT_MIXER_SETTINGS };
  private currentAnalysis: SongAnalysis | null = null;
  private scoringSession: VocalScoringSession | null = null;
  private meterTimer: number | null = null;
  private onMeters?: (meters: LiveMeters) => void;
  private autoDuckingActive = false;

  private readonly fftBuf = new Float32Array(2048);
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

    // latencyHint 'playback' da folga ao buffer de audio no Linux/Windows, evitando falhas e silenciamento
    this.ctx = new AudioCtx({ latencyHint: 'playback' });
    this.videoElement = videoElement;

    try {
      await this.ctx.audioWorklet.addModule('/worklets/pitch-shifter-processor.js');
      this.workletReady = true;
    } catch (err) {
      console.warn('[AudioEngine] AudioWorklet indisponível, pitch shift desativado:', err);
      this.workletReady = false;
    }

    // Container oculto anexado ao DOM para manter os elementos <audio> WebRTC ativos (previne GC e stutter)
    if (!this.mobileContainerEl) {
      const container = document.createElement('div');
      container.setAttribute('data-karaoke-webrtc-sinks', 'true');
      container.style.display = 'none';
      document.body.appendChild(container);
      this.mobileContainerEl = container;
    }

    // Master limiter/compressor evita clipping quando musica + vozes somam
    this.masterCompressor = this.ctx.createDynamicsCompressor();
    this.masterCompressor.threshold.value = -8;
    this.masterCompressor.knee.value = 12;
    this.masterCompressor.ratio.value = 4;
    this.masterCompressor.attack.value = 0.005;
    this.masterCompressor.release.value = 0.16;
    this.masterCompressor.connect(this.ctx.destination);

    // Barramento da musica
    this.mediaSource = this.ctx.createMediaElementSource(videoElement);
    this.musicUserGain = this.ctx.createGain();
    this.musicNormalizeGain = this.ctx.createGain();
    this.musicDuckGain = this.ctx.createGain();
    this.musicDelayNode = this.ctx.createDelay(1.0);
    this.musicAnalyser = this.ctx.createAnalyser();
    this.musicAnalyser.fftSize = 1024;

    if (this.workletReady) {
      this.pitchNode = new AudioWorkletNode(this.ctx, 'pitch-shifter-processor');
      this.mediaSource
        .connect(this.musicNormalizeGain)
        .connect(this.musicUserGain)
        .connect(this.musicDuckGain)
        .connect(this.musicDelayNode)
        .connect(this.pitchNode)
        .connect(this.musicAnalyser)
        .connect(this.masterCompressor);
    } else {
      this.mediaSource
        .connect(this.musicNormalizeGain)
        .connect(this.musicUserGain)
        .connect(this.musicDuckGain)
        .connect(this.musicDelayNode)
        .connect(this.musicAnalyser)
        .connect(this.masterCompressor);
    }

    // Barramento de pontuacao vocal
    this.scoringMixBus = this.ctx.createGain();
    this.scoringAnalyser = this.ctx.createAnalyser();
    this.scoringAnalyser.fftSize = 2048;
    this.scoringMixBus.connect(this.scoringAnalyser);

    // Barramento de analise do microfone remoto (smartphone)
    // A reproducao ao vivo sai pelo elemento <audio> nativo (jitter buffer proprio do WebRTC, sem stutter/silencio)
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
    // Garante que todos os elementos <audio> WebRTC estejam tocando apos gesto do usuario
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

  private applyNormalization(): void {
    if (!this.ctx || !this.musicNormalizeGain) return;
    const gainDb =
      this.settings.autoNormalize && this.currentAnalysis
        ? this.currentAnalysis.recommendedGainDb
        : 0;
    const linear = Math.pow(10, gainDb / 20);
    this.musicNormalizeGain.gain.setTargetAtTime(linear, this.ctx.currentTime, 0.06);
  }

  private applySettings(): void {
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

      this.notebookGain?.gain.setTargetAtTime(this.settings.notebookMicVolume, now, 0.04);

      // Com protecao anti-microfonia ativa, limita o ganho de retorno do notebook para evitar feedback
      const safeNotebookMonitorGain = this.settings.notebookMonitorEnabled
        ? this.settings.antiFeedback
          ? 0.42
          : 0.85
        : 0;
      this.notebookMonitorGain?.gain.setTargetAtTime(safeNotebookMonitorGain, now, 0.03);

      // Ajusta filtros anti-microfonia conforme toggle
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
      this.applyNormalization();
    }

    // Atualiza saida nativa de todos os smartphones WebRTC conectados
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

    // autoGainControl: false evita o navegador subir o ganho no silencio e disparar microfonia!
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
    this.notebookAnalyser.fftSize = 1024;

    // Cadeia anti-microfonia exclusiva para o caminho de retorno nas caixas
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

    // Caminho 1 (limpo, sem perda de ganho): analisador + pontuacao vocal
    this.notebookSource.connect(this.notebookGain);
    this.notebookGain.connect(this.notebookAnalyser);
    this.notebookGain.connect(this.scoringMixBus);

    // Caminho 2 (protegido contra microfonia): retorno opcional nas caixas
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

    // Reproducao direta pelo elemento <audio> anexado ao DOM: evita falhas e quedas do MediaStreamAudioSourceNode no Chrome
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
    source.connect(this.mobileBusGain);
    this.mobileSources.set(peerId, { stream, source, sinkEl });
  }

  public detachMobileStream(peerId: string): void {
    const existing = this.mobileSources.get(peerId);
    if (!existing) return;
    existing.source.disconnect();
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

  public startScoring(analysis: SongAnalysis | null, pitchSemitones: number): void {
    this.setSongAnalysis(analysis);
    this.scoringSession = new VocalScoringSession(analysis, pitchSemitones);
  }

  public finishScoring(): ScoreBreakdown | null {
    if (!this.scoringSession) return null;
    const result = this.scoringSession.finalize();
    this.scoringSession = null;
    return result;
  }

  /**
   * Emite um pulso curto (880 Hz) para auxiliar calibracao manual/auditiva de atraso.
   */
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
    // 100ms (10 Hz) reduz re-renders do React e evita audio buffer underruns
    this.meterTimer = window.setInterval(() => {
      if (!this.ctx) return;

      const audioSuspended = this.ctx.state === 'suspended';
      const musicLevel = this.measureLevel(this.musicAnalyser);
      const notebookMicLevel = this.measureLevel(this.notebookAnalyser);
      const mobileMicLevel = this.measureLevel(this.mobileAnalyser);
      const maxMicLevel = Math.max(notebookMicLevel, mobileMicLevel);

      // Noise Gate dinamico no retorno do microfone do notebook (corta realimentacao no silencio)
      if (this.notebookMonitorGate) {
        if (!this.settings.antiFeedback) {
          this.notebookMonitorGate.gain.setTargetAtTime(1.0, this.ctx.currentTime, 0.02);
        } else if (notebookMicLevel > 0.09) {
          this.notebookMonitorGate.gain.setTargetAtTime(1.0, this.ctx.currentTime, 0.015);
        } else {
          this.notebookMonitorGate.gain.setTargetAtTime(0.0, this.ctx.currentTime, 0.06);
        }
      }

      // Modo Automatico do Mixer: aplica auto-ducking suave quando ha voz ativa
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
      let inTuneScore = 0;

      if (
        this.scoringSession &&
        this.scoringAnalyser &&
        this.videoElement &&
        !this.videoElement.paused &&
        !this.videoElement.ended
      ) {
        this.scoringAnalyser.getFloatTimeDomainData(this.fftBuf);
        const frame = this.scoringSession.ingestFrame(
          this.fftBuf,
          this.ctx.sampleRate,
          this.videoElement.currentTime,
          this.settings.micLatencyMs,
        );
        isVoiced = frame.isVoiced;
        liveScore = frame.liveScore;
        inTuneScore = frame.inTuneScore;
      }

      this.onMeters?.({
        musicLevel,
        notebookMicLevel,
        mobileMicLevel,
        autoDuckingActive: this.autoDuckingActive,
        audioSuspended,
        isVoiced,
        liveScore,
        inTuneScore,
      });
    }, 100);
  }

  public dispose(): void {
    if (this.meterTimer !== null) {
      window.clearInterval(this.meterTimer);
      this.meterTimer = null;
    }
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

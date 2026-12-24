/**
 * Gerador local de musica ambiente suave (estilo lounge/lo-fi) em Web Audio API puro.
 * 100% sintetizado localmente (zero arquivos externos, zero direitos autorais).
 * Faz fade-in automatico nos intervalos entre apresentacoes e fade-out ao dar Play.
 */
export class FillerMusicPlayer {
  private readonly masterGain: GainNode;
  private readonly filter: BiquadFilterNode;
  private timer: number | null = null;
  private chordIndex = 0;
  private isPlaying = false;
  private volume = 0.28;

  // Progressao suave: Cmaj9 -> Am9 -> Fmaj7 -> G6 (frequencias em Hz)
  private readonly chords: number[][] = [
    [130.81, 261.63, 329.63, 392.0, 493.88],
    [110.0, 220.0, 261.63, 329.63, 392.0],
    [87.31, 174.61, 220.0, 261.63, 329.63],
    [98.0, 196.0, 246.94, 293.66, 329.63],
  ];

  constructor(
    private readonly ctx: AudioContext,
    destination: AudioNode,
  ) {
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 950;
    this.filter.Q.value = 0.7;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0;

    this.filter.connect(this.masterGain);
    this.masterGain.connect(destination);
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.isPlaying) {
      this.masterGain.gain.setTargetAtTime(this.volume * 0.22, this.ctx.currentTime, 0.15);
    }
  }

  public start(): void {
    if (this.isPlaying) return;
    this.isPlaying = true;
    this.masterGain.gain.setTargetAtTime(this.volume * 0.22, this.ctx.currentTime, 0.6);
    this.playNextChord();
    this.timer = window.setInterval(() => {
      if (this.isPlaying && this.ctx.state === 'running') {
        this.playNextChord();
      }
    }, 3400);
  }

  public stop(): void {
    if (!this.isPlaying) return;
    this.isPlaying = false;
    this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.25);
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  private playNextChord(): void {
    if (this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const chord = this.chords[this.chordIndex % this.chords.length];
    this.chordIndex++;

    chord.forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const noteGain = this.ctx.createGain();

      osc.type = idx === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      // Pequeno detune harmonico cria textura quente de teclado eletrico
      osc.detune.setValueAtTime((idx - 2) * 3, now);

      const peak = idx === 0 ? 0.26 : 0.12;
      noteGain.gain.setValueAtTime(0.0001, now);
      noteGain.gain.linearRampToValueAtTime(peak, now + 0.55);
      noteGain.gain.exponentialRampToValueAtTime(peak * 0.65, now + 2.4);
      noteGain.gain.exponentialRampToValueAtTime(0.0001, now + 3.55);

      osc.connect(noteGain);
      noteGain.connect(this.filter);

      osc.start(now);
      osc.stop(now + 3.6);
    });
  }

  public dispose(): void {
    this.stop();
    this.masterGain.disconnect();
    this.filter.disconnect();
  }
}

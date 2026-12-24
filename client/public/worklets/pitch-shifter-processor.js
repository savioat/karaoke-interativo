/**
 * AudioWorkletProcessor para Pitch Shift em tempo real (sem alterar a velocidade do video).
 * Usa linha de atraso circular de dupla cabeca com crossfade de janela triangular (OLA).
 * Quando semitones === 0, faz bypass direto com zero latencia e zero artefatos.
 */
class PitchShifterProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      {
        name: 'semitones',
        defaultValue: 0,
        minValue: -12,
        maxValue: 12,
        automationRate: 'k-rate',
      },
    ];
  }

  constructor() {
    super();
    this.bufferSize = 8192;
    this.bufferMask = this.bufferSize - 1;
    this.windowSize = 2048;
    this.channels = [new Float32Array(this.bufferSize), new Float32Array(this.bufferSize)];
    this.writeIndex = 0;
    this.phase = 0;
  }

  readInterpolated(buf, index) {
    const wrapped = ((index % this.bufferSize) + this.bufferSize) % this.bufferSize;
    const i0 = Math.floor(wrapped);
    const i1 = (i0 + 1) & this.bufferMask;
    const frac = wrapped - i0;
    return buf[i0] * (1 - frac) + buf[i1] * frac;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || input.length === 0 || !output || output.length === 0) {
      return true;
    }

    const semitones = parameters.semitones[0];
    const frameCount = output[0].length;
    const numChannels = Math.min(input.length, output.length, 2);

    // Bypass limpo quando nao ha transposicao
    if (Math.abs(semitones) < 0.01) {
      for (let ch = 0; ch < numChannels; ch++) {
        output[ch].set(input[ch]);
      }
      if (output.length > 1 && input.length === 1) {
        output[1].set(input[0]);
      }
      return true;
    }

    const pitchRatio = Math.pow(2, semitones / 12);
    // Taxa de variacao da fase da linha de atraso
    const phaseStep = (1 - pitchRatio) / this.windowSize;

    for (let i = 0; i < frameCount; i++) {
      const w = this.writeIndex;
      for (let ch = 0; ch < numChannels; ch++) {
        this.channels[ch][w] = input[ch][i];
      }

      const p1 = this.phase;
      const p2 = (this.phase + 0.5) % 1;

      const delay1 = p1 * this.windowSize;
      const delay2 = p2 * this.windowSize;

      // Janela triangular suave (soma dos ganhos = 1)
      const gain1 = 1 - Math.abs(2 * p1 - 1);
      const gain2 = 1 - Math.abs(2 * p2 - 1);

      for (let ch = 0; ch < numChannels; ch++) {
        const s1 = this.readInterpolated(this.channels[ch], w - delay1);
        const s2 = this.readInterpolated(this.channels[ch], w - delay2);
        output[ch][i] = s1 * gain1 + s2 * gain2;
      }

      if (output.length > 1 && numChannels === 1) {
        output[1][i] = output[0][i];
      }

      this.writeIndex = (w + 1) & this.bufferMask;
      this.phase = (this.phase + phaseStep) % 1;
      if (this.phase < 0) this.phase += 1;
    }

    return true;
  }
}

registerProcessor('pitch-shifter-processor', PitchShifterProcessor);

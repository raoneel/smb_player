// The player writes 229 samples each NTSC frame. Hold each 7-bit level
// until the next write, even when the browser mixes at 44.1 or 48 kHz.
const RATE = 229 * 60.0988;
const FULL_SCALE = 163.67 / (24329 / 127 + 100);

function dac(sample) {
  // Invert the mixer curve before rounding, then recover the audible level.
  const level = ((1 + Math.tanh(1.25 * sample)) * FULL_SCALE) / 2;
  const code = Math.round((24329 * level) / (163.67 - 100 * level));
  return (2 * ((163.67 * code) / (24329 + 100 * code))) / FULL_SCALE - 1;
}

const SILENCE = dac(0);

class SMBPlayerDAC extends AudioWorkletProcessor {
  constructor() {
    super();
    this.phase = sampleRate;
    this.held = 0;
  }

  process(inputs, outputs) {
    const input = inputs[0][0];
    const output = outputs[0][0];
    if (!input) {
      this.held = 0;
      return true;
    }
    for (let i = 0; i < output.length; i++) {
      if (this.phase >= sampleRate) {
        this.phase -= sampleRate;
        this.held = 0.97 * (dac(input[i]) - SILENCE);
      }
      output[i] = this.held;
      this.phase += RATE;
    }
    return true;
  }
}

registerProcessor("smbplayer-dac", SMBPlayerDAC);

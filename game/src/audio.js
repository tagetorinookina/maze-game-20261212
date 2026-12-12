// audio.js — synthesized sound effects with WebAudio. No audio files:
// every cue is a short oscillator/noise envelope shaped to its event.

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.master = null;
  }
  /** Lazily create the context on first user gesture (autoplay policy). */
  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return true;
    }
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return false;
    this.ctx = new AudioCtor();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.32;
    this.master.connect(this.ctx.destination);
    return true;
  }
  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.32;
    return this.muted;
  }
  tone({ freq = 440, end = null, type = 'sine', dur = 0.12, gain = 0.5, delay = 0 }) {
    if (this.muted || !this.ensure()) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const amp = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (end) osc.frequency.exponentialRampToValueAtTime(Math.max(end, 1), t0 + dur);
    amp.gain.setValueAtTime(gain, t0);
    amp.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(amp).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }
  noise({ dur = 0.15, gain = 0.4, delay = 0, lowpass = 1200 }) {
    if (this.muted || !this.ensure()) return;
    const t0 = this.ctx.currentTime + delay;
    const buffer = this.ctx.createBuffer(1, this.ctx.sampleRate * dur, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = lowpass;
    const amp = this.ctx.createGain();
    amp.gain.value = gain;
    source.connect(filter).connect(amp).connect(this.master);
    source.start(t0);
  }
  step() { this.noise({ dur: 0.05, gain: 0.08, lowpass: 700 }); }
  bump() { this.tone({ freq: 110, end: 70, type: 'triangle', dur: 0.09, gain: 0.35 }); }
  coin() {
    this.tone({ freq: 1180, type: 'square', dur: 0.07, gain: 0.16 });
    this.tone({ freq: 1760, type: 'square', dur: 0.14, gain: 0.14, delay: 0.06 });
  }
  key() {
    [660, 880, 1320].forEach((freq, i) =>
      this.tone({ freq, type: 'triangle', dur: 0.16, gain: 0.3, delay: i * 0.09 }));
  }
  trap() {
    this.noise({ dur: 0.22, gain: 0.5, lowpass: 2600 });
    this.tone({ freq: 220, end: 55, type: 'sawtooth', dur: 0.28, gain: 0.3 });
  }
  portal() { this.tone({ freq: 300, end: 1400, type: 'sine', dur: 0.32, gain: 0.32 }); }
  gate() {
    this.noise({ dur: 0.4, gain: 0.25, lowpass: 500 });
    this.tone({ freq: 90, end: 60, type: 'triangle', dur: 0.4, gain: 0.35 });
  }
  caught() {
    this.tone({ freq: 520, end: 130, type: 'sawtooth', dur: 0.45, gain: 0.32 });
    this.noise({ dur: 0.3, gain: 0.3, lowpass: 900 });
  }
  hint() { this.tone({ freq: 990, end: 1480, type: 'sine', dur: 0.2, gain: 0.22 }); }
  locked() {
    this.tone({ freq: 180, type: 'square', dur: 0.08, gain: 0.2 });
    this.tone({ freq: 150, type: 'square', dur: 0.1, gain: 0.2, delay: 0.1 });
  }
  win() {
    [523, 659, 784, 1047, 1319].forEach((freq, i) =>
      this.tone({ freq, type: 'triangle', dur: 0.34, gain: 0.32, delay: i * 0.11 }));
  }
  click() { this.tone({ freq: 740, type: 'triangle', dur: 0.05, gain: 0.18 }); }
}

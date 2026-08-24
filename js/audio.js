/* Tiny WebAudio blip generator - no asset files needed. */

const Sfx = {
  ctx: null,
  enabled: true,
  lastEat: 0,

  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
  },

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  },

  tone(freq, dur, type, gain, freqTo) {
    if (!this.enabled || !this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const amp = this.ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t);
    if (freqTo) osc.frequency.exponentialRampToValueAtTime(freqTo, t + dur);
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(amp).connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  },

  eat() {
    // Throttled so a food-rush doesn't turn into a buzzsaw.
    const now = performance.now();
    if (now - this.lastEat < 55) return;
    this.lastEat = now;
    this.tone(rand(620, 900), 0.07, 'triangle', 0.045);
  },

  kill() {
    this.tone(260, 0.28, 'sawtooth', 0.06, 90);
  },

  death() {
    this.tone(200, 0.6, 'sawtooth', 0.09, 55);
  },

  start() {
    this.tone(320, 0.16, 'triangle', 0.05, 660);
  },
};

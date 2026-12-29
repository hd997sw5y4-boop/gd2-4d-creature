// Original ambient music synthesized entirely in the browser.
const freq = midi => 440 * Math.pow(2, (midi - 69) / 12);

// Warm chords built mostly from D major and its consonant neighbours.
const CHORDS = [
  { pad: [50, 57, 61, 64, 66], bells: [74, 76, 78, 81, 85] }, // Dmaj9
  { pad: [47, 54, 57, 62, 66], bells: [74, 76, 78, 81, 83] }, // Bm9
  { pad: [43, 55, 59, 62, 66], bells: [71, 74, 78, 79, 81] }, // Gmaj9
  { pad: [45, 52, 57, 59, 64], bells: [73, 76, 78, 81, 83] }, // A6/9
  { pad: [48, 55, 59, 64, 67], bells: [72, 74, 76, 79, 83] }, // Cmaj9
  { pad: [50, 57, 59, 64, 66], bells: [74, 76, 78, 81, 83] }  // D6/9
];

function load(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function save(key, value) {
  try { localStorage.setItem(key, value); } catch { /* Storage may be unavailable. */ }
}

export class GardenAudio {
  constructor(button) {
    this.button = button;
    this.enabled = load("quantum-garden-music") !== "off";
    this.ctx = null;
    this.unlocked = false;
    this.hidden = document.hidden;
    this.chord = null;
    this.latestByte = null;
    this.nextChord = 0;
    this.lastChime = -10;
    this.chimes = 0;
    this.chords = 0;
    this.voices = 0;
    this.notes = [];
    this.timer = null;
    this.seed = 87123;

    button.addEventListener("click", e => {
      e.stopPropagation();
      const playing = this.ctx && this.enabled && this.unlocked;
      if (playing) {
        this.enabled = false;
        save("quantum-garden-music", "off");
        this.pause();
      } else {
        this.enabled = true;
        save("quantum-garden-music", "on");
        this.start();
      }
      this.render();
    });

    const gesture = e => {
      if (e.target instanceof Element && e.target.closest("#sound-toggle")) return;
      if (!this.enabled || document.hidden) return;
      if (!this.ctx || !this.unlocked || this.ctx.state !== "running") this.start();
    };
    // Touch endings and clicks are valid activation gestures on iOS.
    for (const type of ["pointerup", "touchend", "click", "keydown"]) {
      document.addEventListener(type, gesture, { capture: true, passive: true });
    }
    document.addEventListener("visibilitychange", () => {
      this.hidden = document.hidden;
      if (this.hidden) this.pause(true);
      else if (this.enabled && this.unlocked) this.start();
      this.render();
    });
    window.addEventListener("pagehide", () => this.pause(true));
    window.addEventListener("pageshow", e => {
      if (e.persisted && !document.hidden && this.enabled && this.unlocked) this.start();
    });
    this.render();
  }

  noise() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 2147483648 - 1;
  }

  build() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    const ctx = this.ctx = new AC({ latencyHint: "playback" });
    ctx.addEventListener("statechange", () => this.render());

    this.master = ctx.createGain();
    this.master.gain.setValueAtTime(0, ctx.currentTime);
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -20;
    compressor.knee.value = 18;
    compressor.ratio.value = 3;
    compressor.attack.value = .02;
    compressor.release.value = .4;
    this.master.connect(compressor);
    compressor.connect(ctx.destination);
    this.output = this.master;

    const warm = ctx.createBiquadFilter();
    warm.type = "lowpass";
    warm.frequency.value = 1150;
    warm.Q.value = .35;
    this.padBus = warm;

    this.bellBus = ctx.createBiquadFilter();
    this.bellBus.type = "lowpass";
    this.bellBus.frequency.value = 2400;
    this.bellBus.Q.value = .3;

    const length = Math.floor(ctx.sampleRate * 3.8);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      let smooth = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        smooth += .22 * (this.noise() - smooth);
        const pre = Math.min(1, i / (ctx.sampleRate * .025));
        data[i] = smooth * Math.pow(1 - t, 3.2) * pre;
      }
    }
    const reverb = ctx.createConvolver();
    reverb.normalize = true;
    reverb.buffer = impulse;
    const wet = ctx.createGain();
    wet.gain.value = .42;
    reverb.connect(wet);
    wet.connect(this.master);

    const dry = ctx.createGain();
    dry.gain.value = .78;
    dry.connect(this.master);
    warm.connect(dry);
    warm.connect(reverb);
    this.bellBus.connect(dry);
    this.bellBus.connect(reverb);

    // Faint, slowly moving air and water texture.
    const noiseBuffer = ctx.createBuffer(2, ctx.sampleRate * 7, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = noiseBuffer.getChannelData(ch);
      let brown = 0;
      for (let i = 0; i < d.length; i++) {
        brown = (brown + .02 * this.noise()) / 1.02;
        d[i] = brown * 3.2;
      }
      // Fade both ends to avoid a discontinuity at the loop boundary.
      const edge = Math.floor(ctx.sampleRate * .15);
      for (let i = 0; i < edge; i++) {
        const k = i / edge;
        d[i] *= k;
        d[d.length - 1 - i] *= k;
      }
    }
    const wind = ctx.createBufferSource();
    wind.buffer = noiseBuffer;
    wind.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = "lowpass";
    windFilter.frequency.value = 480;
    windFilter.Q.value = .4;
    const windGain = ctx.createGain();
    windGain.gain.value = .055;
    wind.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(this.master);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = .075;
    const depth = ctx.createGain();
    depth.gain.value = .022;
    lfo.connect(depth);
    depth.connect(windGain.gain);
    wind.start();
    lfo.start();
    return true;
  }

  start() {
    if (!this.enabled || document.hidden) return;
    try {
      if (!this.ctx && !this.build()) return;
      const ctx = this.ctx;
      this.unlocked = true;
      clearTimeout(this.suspendTimer);

      if (!this.silentUnlocked) {
        const silent = ctx.createBufferSource();
        silent.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
        silent.connect(ctx.destination);
        silent.onended = () => silent.disconnect();
        silent.start(0);
        this.silentUnlocked = true;
      }

      const fadeIn = () => {
        if (!this.enabled || document.hidden) {
          ctx.suspend().catch(() => {});
          return;
        }
        const now = ctx.currentTime;
        const g = this.master.gain;
        g.cancelScheduledValues(now);
        g.setValueAtTime(g.value, now);
        g.linearRampToValueAtTime(.42, now + 2.2);
        if (!this.timer) {
          this.lastChime = ctx.currentTime;
          this.timer = setInterval(() => this.tick(), 500);
        }
        this.tick();
        this.render();
      };

      if (ctx.state === "running") fadeIn();
      else ctx.resume().then(fadeIn).catch(() => this.render());
    } catch {
      // Audio is optional; the garden continues if the browser blocks it.
    }
    this.render();
  }

  pause(immediate = false) {
    clearInterval(this.timer);
    this.timer = null;
    clearTimeout(this.suspendTimer);
    if (!this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const g = this.master.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);

    const suspend = () => {
      if (!this.enabled || document.hidden || immediatePaused) {
        ctx.suspend().catch(() => {});
      }
    };
    // pagehide can pause audio even before the document reports itself hidden.
    let immediatePaused = immediate && !this.enabled;
    g.setTargetAtTime(0, now, immediate ? .015 : .10);
    if (immediate) {
      ctx.suspend().catch(() => {});
    } else {
      this.suspendTimer = setTimeout(suspend, 450);
    }
  }

  remember(byte) {
    this.latestByte = byte;
    this.bloomHistory = this.bloomHistory || [];
    this.bloomHistory.push(byte);
    if (this.bloomHistory.length > 8) this.bloomHistory.shift();
    if (this.ctx && this.ctx.state === "running" && this.enabled && !document.hidden) {
      if (this.chord === null) this.tick();
    }
  }

  voice(midi, type, detune, peak, attack, hold, release, destination, pan = 0) {
    const ctx = this.ctx;
    const now = ctx.currentTime + .03;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq(midi), now);
    osc.detune.setValueAtTime(detune, now);
    env.gain.setValueAtTime(0, now);
    env.gain.linearRampToValueAtTime(peak, now + attack);
    env.gain.setValueAtTime(peak, now + attack + hold);
    env.gain.linearRampToValueAtTime(0, now + attack + hold + release);
    osc.connect(env);
    let panner = null;
    if (ctx.createStereoPanner) {
      panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      env.connect(panner);
      panner.connect(destination);
    } else env.connect(destination);

    this.voices++;
    osc.onended = () => {
      osc.disconnect();
      env.disconnect();
      if (panner) panner.disconnect();
      this.voices--;
    };
    osc.start(now);
    osc.stop(now + attack + hold + release + .05);
  }

  playChord(byte) {
    let index = Math.floor(byte / 256 * CHORDS.length);
    // Vary the next chord while retaining the byte's choice among the alternatives.
    if (this.chordIndex === index) index = (index + 1 + (byte % (CHORDS.length - 1))) % CHORDS.length;
    this.chordIndex = index;
    this.chord = CHORDS[index];
    this.chord.pad.forEach((midi, i) => {
      const pan = (i / (this.chord.pad.length - 1) - .5) * .6;
      this.voice(midi, "sine", -3.5 - (i % 2), .026, 4.2, 7.8, 5.5, this.padBus, pan);
      this.voice(midi, i === 0 ? "sine" : "triangle", 3.5 + (i % 3), .014, 4.8, 7.2, 5.5, this.padBus, -pan);
    });
    this.chords++;
    this.record({ kind: "chord", byte, notes: this.chord.pad.slice() });
  }

  bloom(byte, plant = "") {
    this.remember(byte);
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running" || !this.enabled || document.hidden) return;
    if (ctx.currentTime - this.lastChime < 2.8 || this.voices > 32) return;
    if (!this.chord) this.playChord(byte);
    const bells = this.chord.bells;
    const note = bells[Math.floor(byte / 256 * bells.length)];
    const pan = ((byte % 16) / 15 - .5) * .8;
    this.voice(note, "sine", 0, .045, .045, 0, 3.8, this.bellBus, pan);
    this.voice(note + 12, "sine", 2, .008, .06, 0, 2.0, this.bellBus, -pan);
    this.lastChime = ctx.currentTime;
    this.chimes++;
    this.record({ kind: "chime", byte, notes: [note], plant });
  }

  record(entry) {
    this.notes.push(entry);
    if (this.notes.length > 12) this.notes.shift();
  }

  tick() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running" || !this.enabled || document.hidden) return;
    if (this.latestByte === null) return;
    if (ctx.currentTime >= this.nextChord) {
      this.playChord(this.latestByte);
      this.nextChord = ctx.currentTime + 12;
    }
    // A mature garden has fewer new blooms; keep an occasional soft chime.
    if (ctx.currentTime - this.lastChime > 9) {
      const history = this.bloomHistory || [this.latestByte];
      const b = history[this.chimes % history.length];
      this.bloom(b, "Ambient");
    }
  }

  render() {
    if (!this.button) return;
    const on = !!this.ctx && this.enabled && this.unlocked;
    const muted = !this.enabled;
    this.button.querySelector(".sound-icon").textContent = on ? "🔊" : "🔇";
    this.button.querySelector(".sound-label").textContent = on ? "Music on" : muted ? "Music off" : "Tap for music";
    this.button.setAttribute("aria-pressed", String(on));
    this.button.setAttribute("aria-label", on ? "Turn music off" : "Turn music on");
    this.button.title = on ? "Turn music off" : "Turn music on";
  }

  get state() {
    return {
      context: this.ctx ? this.ctx.state : "none",
      enabled: this.enabled,
      chords: this.chords,
      chimes: this.chimes,
      voices: this.voices,
      gain: this.master ? this.master.gain.value : 0,
      notes: this.notes.slice()
    };
  }
}

export function setupExplainer() {
  const card = document.getElementById("explainer");
  const open = document.getElementById("what-is-this");
  const close = document.getElementById("explainer-close");
  const dismiss = document.getElementById("explainer-done");

  function show(focus = false) {
    card.hidden = false;
    open.setAttribute("aria-expanded", "true");
    if (focus) close.focus({ preventScroll: true });
  }
  function hide() {
    card.hidden = true;
    open.setAttribute("aria-expanded", "false");
    save("quantum-garden-explained", "yes");
  }
  open.addEventListener("click", () => {
    if (card.hidden) show(true);
    else hide();
  });
  for (const b of [close, dismiss]) {
    b.addEventListener("click", () => {
      hide();
      open.focus({ preventScroll: true });
    });
  }
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && !card.hidden) hide();
  });
  if (load("quantum-garden-explained") !== "yes") show();
}

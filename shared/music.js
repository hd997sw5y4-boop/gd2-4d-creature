// Original ambient music synthesized entirely in the browser. Independent of any scene.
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

export class SiteMusic {
  constructor() {
    this.enabled = load("quantum-garden-music") !== "off";
    const stored = load("site-music-volume");
    const volume = stored === null || stored === "" ? NaN : Number(stored);
    this.volume = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 1;
    this.lastVolume = this.volume || 1;
    this.ctx = null;
    this.unlocked = false;
    this.playing = false;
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
    this.listeners = new Set();
    this.queue = [];
    this.seen = new Set();
    this.pending = null;
    this.lastFetch = 0;
    this.source = "not started";
    this.quantumConsumed = 0;
    this.localConsumed = 0;
    this.waitingSince = 0;

    this.attachGestures(document);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.pause(true);
      else if (this.enabled && this.unlocked) this.start();
      this.render();
    });
    window.addEventListener("pagehide", () => this.pause(true));
    window.addEventListener("pageshow", e => {
      if (e.persisted && !document.hidden && this.enabled && this.unlocked) this.start();
    });
    window.addEventListener("storage", e => {
      if (e.key === "site-music-volume") {
        const v = Number(e.newValue);
        if (e.newValue !== null && Number.isFinite(v)) this.setVolume(v, false);
      } else if (e.key === "quantum-garden-music") {
        this.enabled = e.newValue !== "off";
        if (!this.enabled) this.pause();
        else if (this.unlocked && !document.hidden) this.start();
        this.render();
      }
    });
  }

  attachGestures(doc) {
    const gesture = e => {
      const target = e.target;
      if (target && target.closest && target.closest(".site-music")) return;
      if (e.type === "keydown" && ["Escape", "Tab", "Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
      if (!this.enabled || document.hidden) return;
      if (!this.ctx || !this.unlocked || this.ctx.state !== "running" || !this.timer) this.start();
    };
    // Touch endings and clicks are valid activation gestures on iOS.
    for (const type of ["pointerup", "touchend", "click", "keydown"]) {
      doc.addEventListener(type, gesture, { capture: true, passive: true });
    }
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  toggle() {
    const playing = this.ctx && this.enabled && this.unlocked && this.timer && this.volume > 0;
    if (playing) {
      this.enabled = false;
      save("quantum-garden-music", "off");
      this.pause();
    } else {
      this.enabled = true;
      save("quantum-garden-music", "on");
      if (this.volume === 0) this.setVolume(this.lastVolume || .7);
      this.start();
    }
    this.render();
  }

  setVolume(value, persist = true) {
    const v = Number(value);
    if (!Number.isFinite(v)) return;
    this.volume = Math.max(0, Math.min(1, v));
    if (this.volume > 0) this.lastVolume = this.volume;
    if (persist) save("site-music-volume", String(this.volume));
    if (this.ctx && this.volumeGain) {
      const g = this.volumeGain.gain;
      const now = this.ctx.currentTime;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.setTargetAtTime(this.volume, now, .025);
    }
    this.render();
  }

  fetchBytes() {
    if (this.pending) return this.pending;
    this.lastFetch = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7000);
    this.pending = (async () => {
      try {
        const res = await fetch("/api/qrng?garden=1", { cache: "no-store", signal: controller.signal });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const data = await res.json();
        if (!data || data.live !== true || typeof data.hex !== "string" ||
            !/^(?:[0-9a-f]{2})+$/i.test(data.hex)) {
          throw new Error("Quantum feed offline");
        }
        const key = data.fetchedAt + ":" + data.hex;
        this.available = true;
        if (!this.seen.has(key)) {
          this.seen.add(key);
          while (this.seen.size > 16) this.seen.delete(this.seen.values().next().value);
          if (this.queue.length < 256) {
            // Keep a bounded buffer of single-use quantum bytes.
            for (let i = 0; i < data.hex.length && this.queue.length < 256; i += 2) {
              this.queue.push(parseInt(data.hex.substr(i, 2), 16));
            }
          }
        }
        this.failed = false;
      } catch {
        this.failed = true;
        this.source = "local crypto fallback";
      } finally {
        clearTimeout(timeout);
        this.pending = null;
        if (this.ctx && this.enabled && this.timer) this.tick();
        this.render();
      }
    })();
    return this.pending;
  }

  takeByte() {
    if (this.queue.length < 16 && !this.pending && Date.now() - this.lastFetch > 15000) {
      this.fetchBytes();
    }
    if (this.queue.length) {
      this.waitingSince = 0;
      this.quantumConsumed++;
      this.source = "quantum";
      return this.queue.shift();
    }
    const now = Date.now();
    if (!this.waitingSince) this.waitingSince = now;
    if (!this.failed && now - this.waitingSince < 2500) return null;
    const bytes = new Uint8Array(1);
    crypto.getRandomValues(bytes);
    this.localConsumed++;
    this.source = "local crypto fallback";
    this.waitingSince = now;
    return bytes[0];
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
    this.volumeGain = ctx.createGain();
    this.volumeGain.gain.setValueAtTime(this.volume, ctx.currentTime);
    compressor.connect(this.volumeGain);
    this.volumeGain.connect(ctx.destination);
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
      if (!this.lastFetch || (this.queue.length < 16 && Date.now() - this.lastFetch > 15000)) this.fetchBytes();
      this.unlocked = true;
      clearTimeout(this.suspendTimer);
      if (ctx.state === "running" && this.timer) return;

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
    if (ctx.currentTime >= this.nextChord) {
      const byte = this.takeByte();
      if (byte === null) return;
      this.remember(byte);
      this.playChord(byte);
      this.nextChord = ctx.currentTime + 12;
    }
    // A mature garden has fewer new blooms; keep an occasional soft chime.
    if (ctx.currentTime - this.lastChime > 9) {
      const b = this.takeByte();
      if (b === null) return;
      this.bloom(b, "Ambient");
    }
  }

  render() {
    for (const fn of this.listeners) fn();
  }

  get audible() {
    return !!(this.ctx && this.enabled && this.unlocked && this.timer && this.volume > 0 && this.ctx.state === "running");
  }

  get state() {
    return {
      context: this.ctx ? this.ctx.state : "none",
      enabled: this.enabled,
      volume: this.volume,
      chords: this.chords,
      chimes: this.chimes,
      voices: this.voices,
      gain: this.master ? this.master.gain.value : 0,
      outputGain: this.volumeGain ? this.volumeGain.gain.value : 0,
      time: this.ctx ? this.ctx.currentTime : 0,
      source: this.source,
      quantumConsumed: this.quantumConsumed,
      localConsumed: this.localConsumed,
      notes: this.notes.slice()
    };
  }
}

let music = null;
export function getMusic() {
  if (!music) music = new SiteMusic();
  return music;
}

export function musicBloom(byte, plant = "") {
  window.dispatchEvent(new CustomEvent("site-music:bloom", { detail: { byte, plant } }));
}

const shellWindow = () => {
  try {
    if (document.documentElement.classList.contains("site-embedded")) return window.parent;
  } catch { /* Cross-origin parent. */ }
  return null;
};

if (typeof window !== "undefined") {
  window.addEventListener("site-music:bloom", e => {
    const d = e.detail || {};
    if (!Number.isInteger(d.byte) || d.byte < 0 || d.byte > 255) return;
    const parent = shellWindow();
    if (parent) {
      parent.postMessage({ type: "site-music:bloom", byte: d.byte, plant: String(d.plant || "").slice(0, 100) }, location.origin);
    } else if (music) {
      music.bloom(d.byte, String(d.plant || ""));
    }
  });
  window.addEventListener("message", e => {
    if (e.origin !== location.origin || !music) return;
    const frame = document.getElementById("site-frame");
    if (!frame || e.source !== frame.contentWindow) return;
    const d = e.data;
    if (d && d.type === "site-music:bloom" && Number.isInteger(d.byte) && d.byte >= 0 && d.byte <= 255) {
      music.bloom(d.byte, String(d.plant || "").slice(0, 100));
    }
  });
}

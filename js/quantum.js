// Live Quantum Randomness Stream + smooth 4D target interpolator

const REFRESH_INTERVAL_MS = 65_000;
const STEP_INTERVAL_SEC = 1.65;

export class QuantumController {
  constructor() {
    this.isLive = false;
    this.source = null;
    this.statusText = "Quantum feed: connecting…";
    this.pool = [];
    this.recentValues = [];
    this.lastFetchTime = 0;
    this.stepTimer = 0;

    // 6-plane 4D rotation angles and smooth angular velocities
    this.angles = new Float32Array([0.3, 0.2, 0.65, 0.15, 0.45, 0.25]);
    this.vel = new Float32Array([0.14, 0.11, 0.34, 0.09, 0.28, 0.22]);
    this.targetVel = new Float32Array([0.14, 0.11, 0.34, 0.09, 0.28, 0.22]);

    // Smooth organic mutation parameters
    this.morph = 0.45;
    this.targetMorph = 0.45;
    this.limbReach = 1.05;
    this.targetLimbReach = 1.05;
    this.limbTwist = 0.35;
    this.targetLimbTwist = 0.35;
    this.pulseRate = 1.3;
    this.targetPulseRate = 1.3;
    this.hueShift = 0.0;
    this.targetHueShift = 0.0;

    this.onStatusChange = null;
  }

  async init() {
    await this.fetchBatch();
    // Apply one initial quantum impulse so it begins in a genuinely unique state
    this._consumeQuantumStep();
    setInterval(() => this.fetchBatch(), REFRESH_INTERVAL_MS);
  }

  async fetchBatch() {
    try {
      const res = await fetch("/api/qrng", { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();

      if (data && data.live === true && Array.isArray(data.values) && data.values.length > 0) {
        this.isLive = true;
        this.source = data.source || "Quantum RNG";
        this.statusText = "Quantum feed: live (LFDR)";
        this.pool.push(...data.values);
        // Cap pool so memory stays bounded
        if (this.pool.length > 128) this.pool.splice(0, this.pool.length - 128);
        this.lastFetchTime = Date.now();
        this._emitStatus();
        return;
      }
      throw new Error(data?.error || "Upstream offline");
    } catch {
      this.isLive = false;
      this.source = null;
      this.statusText = "Quantum feed: offline, using local randomness";
      this._refillLocal();
      this._emitStatus();
    }
  }

  _refillLocal() {
    const arr = new Uint16Array(32);
    crypto.getRandomValues(arr);
    for (let i = 0; i < arr.length; i++) this.pool.push(arr[i]);
  }

  _nextUnit() {
    if (this.pool.length < 8) {
      this._refillLocal();
    }
    const val = this.pool.shift();
    this.recentValues.unshift(val);
    if (this.recentValues.length > 5) this.recentValues.pop();
    return val / 65535;
  }

  _consumeQuantumStep() {
    // 6 angular velocity targets (emphasis on true 4D planes XW, YW, ZW)
    const scales = [0.26, 0.24, 0.56, 0.22, 0.52, 0.46];
    for (let i = 0; i < 6; i++) {
      const u = this._nextUnit() * 2 - 1; // [-1, 1]
      // Keep minimum gentle motion in 4D planes so it never stalls
      const sign = u >= 0 ? 1 : -1;
      const mag = (i === 2 || i === 4 || i === 5) ? 0.14 + Math.abs(u) * scales[i] : Math.abs(u) * scales[i];
      this.targetVel[i] = sign * mag;
    }

    this.targetMorph = this._nextUnit();
    this.targetLimbReach = 0.82 + this._nextUnit() * 0.52;
    this.targetLimbTwist = (this._nextUnit() * 2 - 1) * 1.15;
    this.targetPulseRate = 0.85 + this._nextUnit() * 1.35;
    this.targetHueShift = (this._nextUnit() * 2 - 1) * 0.16;
  }

  update(dt, paused) {
    if (paused) return;

    this.stepTimer += dt;
    if (this.stepTimer >= STEP_INTERVAL_SEC) {
      this.stepTimer -= STEP_INTERVAL_SEC;
      this._consumeQuantumStep();
    }

    // Smooth exponential interpolation so every quantum shift feels liquid and alive
    const kVel = 1 - Math.exp(-dt * 0.85);
    const kParam = 1 - Math.exp(-dt * 0.65);

    for (let i = 0; i < 6; i++) {
      this.vel[i] += (this.targetVel[i] - this.vel[i]) * kVel;
      this.angles[i] = (this.angles[i] + this.vel[i] * dt) % (Math.PI * 2);
      if (this.angles[i] < 0) this.angles[i] += Math.PI * 2;
    }

    this.morph += (this.targetMorph - this.morph) * kParam;
    this.limbReach += (this.targetLimbReach - this.limbReach) * kParam;
    this.limbTwist += (this.targetLimbTwist - this.limbTwist) * kParam;
    this.pulseRate += (this.targetPulseRate - this.pulseRate) * kParam;
    this.hueShift += (this.targetHueShift - this.hueShift) * kParam;
  }

  formatRecent() {
    if (this.recentValues.length === 0) return "— — — —";
    return this.recentValues
      .slice(0, 4)
      .map(v => v.toString(16).toUpperCase().padStart(4, "0"))
      .join(" · ");
  }

  _emitStatus() {
    if (this.onStatusChange) {
      this.onStatusChange({
        isLive: this.isLive,
        statusText: this.statusText,
        source: this.source
      });
    }
  }
}

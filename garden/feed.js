// Bounded, single-use byte stream. Quantum bytes are never expanded or reused.
export class GardenFeed {
  constructor(onChange) {
    this.queue = [];
    this.seen = new Set();
    this.status = "connecting";
    this.consumed = 0;
    this.quantumConsumed = 0;
    this.localConsumed = 0;
    this.batches = 0;
    this.log = [];
    this.pending = null;
    this.lastFetch = 0;
    this.ready = false;
    this.onChange = onChange;
  }

  async fetchBatch() {
    if (this.pending) return this.pending;
    this.lastFetch = Date.now();
    this.pending = (async () => {
      try {
        const res = await fetch("/api/qrng?garden=1", {
          cache: "no-store",
          signal: AbortSignal.timeout(7000)
        });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const data = await res.json();
        if (!data || data.live !== true || typeof data.hex !== "string" ||
            !/^(?:[0-9a-f]{2})+$/i.test(data.hex)) {
          throw new Error(data?.error || "Quantum feed offline");
        }
        const key = data.fetchedAt + ":" + data.hex.slice(0, 32);
        if (!this.seen.has(key)) {
          this.seen.add(key);
          while (this.seen.size > 32) this.seen.delete(this.seen.values().next().value);

          // Discard leftover local bytes when the real quantum source returns.
          this.queue = this.queue.filter(b => b.quantum);
          // Keep a bounded supply and weave fresh bytes into the remaining stream.
          const fresh = [];
          const takeCount = this.queue.length < 256 ? data.hex.length / 2 : Math.min(512, data.hex.length / 2);
          for (let i = 0; i < takeCount; i++) {
            fresh.push({ value: parseInt(data.hex.substr(i * 2, 2), 16), quantum: true });
          }
          if (this.queue.length === 0) {
            this.queue = fresh;
          } else {
            const old = this.queue;
            const merged = [];
            let oi = 0, fi = 0;
            while ((oi < old.length || fi < fresh.length) && merged.length < 2048) {
              for (let k = 0; k < 12 && fi < fresh.length; k++) merged.push(fresh[fi++]);
              for (let k = 0; k < 12 && oi < old.length; k++) merged.push(old[oi++]);
            }
            this.queue = merged.slice(0, 2048);
          }
          this.batches++;
        }
        this.status = "live";
      } catch {
        this.status = "offline";
      } finally {
        this.ready = true;
        this.pending = null;
        this.onChange();
      }
    })();
    return this.pending;
  }

  start() {
    this.fetchBatch();
    setInterval(() => {
      if (!document.hidden) this.fetchBatch();
    }, 15000);
  }

  ensure(n) {
    if (!this.ready) return false;
    if (this.queue.length >= n) return true;

    if (this.status === "live") {
      if (!this.pending && Date.now() - this.lastFetch > 5000) this.fetchBatch();
      // Wait briefly for a fresh quantum batch before falling back.
      if (!this.emptySince) this.emptySince = Date.now();
      if (Date.now() - this.emptySince < 8000) return false;
      this.status = "offline";
      this.onChange();
    }

    if (this.status === "offline") {
      const local = new Uint8Array(64);
      crypto.getRandomValues(local);
      for (const value of local) this.queue.push({ value, quantum: false });
      return true;
    }
    return false;
  }

  take(plant, action) {
    const b = this.queue.shift();
    if (!b) throw new Error("Random byte buffer empty");
    this.emptySince = 0;
    this.consumed++;
    if (b.quantum) this.quantumConsumed++; else this.localConsumed++;
    const entry = {
      index: this.consumed,
      value: b.value,
      quantum: b.quantum,
      plant: plant.name,
      action
    };
    this.log.push(entry);
    if (this.log.length > 24) this.log.shift();
    plant.bytes++;
    return b.value;
  }
}

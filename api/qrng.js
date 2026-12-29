// Vercel Serverless Function: Live Quantum Random Number proxy with 60s cache
// Source: LFDR Quantum Random Number Generator (OTH Regensburg, hardware ID Quantique Quantis)

const UPSTREAM_URL = "https://lfdr.de/qrng_api/qrng?length=64&format=HEX";
const CACHE_TTL_MS = 60_000;

let cachedBatch = null;
let cachedAt = 0;

function parseHexToUint16(hex) {
  const clean = String(hex || "").trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(clean) || clean.length < 8) {
    throw new Error("Invalid hex payload from QRNG");
  }
  const values = [];
  for (let i = 0; i + 4 <= clean.length; i += 4) {
    values.push(parseInt(clean.slice(i, i + 4), 16));
  }
  return { hex: clean, values };
}

// Optional garden batches: larger hardware sample, refreshed more often.
let gardenBatch = null;
let gardenAt = 0;
let gardenPending = null;
const GARDEN_TTL_MS = 15_000;

async function handleGarden(res) {
  const now = Date.now();
  const cache = "public, s-maxage=15";
  try {
    let cached = false;
    if (gardenBatch && now - gardenAt < GARDEN_TTL_MS) {
      cached = true;
    } else {
      if (!gardenPending) {
        gardenPending = (async () => {
          const upstream = await fetch("https://lfdr.de/qrng_api/qrng?length=1024&format=HEX", {
            signal: AbortSignal.timeout(5000),
            headers: { "Accept": "application/json", "User-Agent": "gd2-4d-creature/1.0" }
          });
          if (!upstream.ok) throw new Error("Upstream HTTP " + upstream.status);
          const data = await upstream.json();
          const { hex, values } = parseHexToUint16(data.qrn);
          gardenBatch = {
            live: true,
            source: "LFDR Quantum RNG (OTH Regensburg)",
            endpoint: "lfdr.de/qrng_api",
            count: values.length,
            values,
            hex,
            fetchedAt: new Date().toISOString()
          };
          gardenAt = Date.now();
        })();
      }
      try { await gardenPending; } finally { gardenPending = null; }
    }
    res.setHeader("Cache-Control", cache);
    return res.status(200).json({
      ...gardenBatch,
      cached,
      cacheAgeMs: Date.now() - gardenAt
    });
  } catch (err) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({
      live: false,
      source: null,
      error: err instanceof Error ? err.message : "Quantum upstream unavailable",
      fetchedAt: new Date().toISOString()
    });
  }
}

export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");

  const params = new URL(req.url || "/api/qrng", "http://localhost").searchParams;
  if (params.get("garden") === "1") return handleGarden(res);

  const now = Date.now();
  if (cachedBatch && now - cachedAt < CACHE_TTL_MS) {
    res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=30");
    return res.status(200).json({
      ...cachedBatch,
      cached: true,
      cacheAgeMs: now - cachedAt
    });
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const upstream = await fetch(UPSTREAM_URL, {
      signal: controller.signal,
      headers: { "Accept": "application/json", "User-Agent": "gd2-4d-creature/1.0" }
    });
    clearTimeout(timer);

    if (!upstream.ok) {
      throw new Error("Upstream HTTP " + upstream.status);
    }

    const data = await upstream.json();
    const { hex, values } = parseHexToUint16(data.qrn);

    cachedBatch = {
      live: true,
      source: "LFDR Quantum RNG (OTH Regensburg)",
      endpoint: "lfdr.de/qrng_api",
      count: values.length,
      values,
      hex,
      fetchedAt: new Date(now).toISOString()
    };
    cachedAt = now;

    res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=30");
    return res.status(200).json({
      ...cachedBatch,
      cached: false,
      cacheAgeMs: 0
    });
  } catch (err) {
    // Never fabricate quantum randomness. Report offline honestly so the client falls back locally.
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({
      live: false,
      source: null,
      error: err instanceof Error ? err.message : "Quantum upstream unavailable",
      fetchedAt: new Date(now).toISOString()
    });
  }
}

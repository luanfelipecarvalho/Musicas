/* Microfone e reconhecimento em português no próprio aparelho. Nada de áudio sai daqui. */

const MODEL_CACHE = "vosk-pt-small-0.3";
const VOSK_SRC = new URL("./vendor/vosk.js", import.meta.url).href;
export const MODEL_URL = new URL("../models/vosk-model-small-pt-0.3.tar.gz", import.meta.url).href;
export const MODEL_BYTES = 32358832;

function loadScript(src) {
  if (window.Vosk) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("vosk"));
    document.head.append(s);
  });
}

export async function cachedModel() {
  const cache = await caches.open(MODEL_CACHE);
  return cache.match(MODEL_URL);
}

export async function ensureModel(onProgress) {
  const cache = await caches.open(MODEL_CACHE);
  const hit = await cache.match(MODEL_URL);
  if (hit) {
    onProgress?.(1, true);
    return hit.blob();
  }
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error("modelo " + res.status);
  const total = Number(res.headers.get("content-length")) || MODEL_BYTES;
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.byteLength;
    onProgress?.(Math.min(0.99, got / total), false);
  }
  const blob = new Blob(chunks, { type: "application/gzip" });
  await cache.put(MODEL_URL, new Response(blob, { headers: { "content-type": "application/gzip", "content-length": String(blob.size) } }));
  onProgress?.(1, false);
  return blob;
}

export async function openRecognizer(modelBlob, grammarWords, onText) {
  await loadScript(VOSK_SRC);
  const blobUrl = URL.createObjectURL(modelBlob);
  try {
    const model = await window.Vosk.createModel(blobUrl);
    const grammar = JSON.stringify([...new Set(grammarWords.filter(Boolean)), "[unk]"]);
    const rec = new model.KaldiRecognizer(16000, grammar);
    rec.on("partialresult", (m) => { if (m.result?.partial) onText(m.result.partial); });
    rec.on("result", (m) => { if (m.result?.text) onText(m.result.text); });
    return { model, rec };
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

export function requestMic() {
  return navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: true, channelCount: 1 },
    video: false,
  });
}

export function makeAudioContext() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  return new Ctx();
}

/** Liga o microfone ao reconhecedor e ao medidor. O ganho de saída fica em zero: o app não toca o que ouve. */
export async function attachMic(ctx, stream, rec, onLevel) {
  if (ctx.state === "suspended") await ctx.resume();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  source.connect(analyser);

  const mute = ctx.createGain();
  mute.gain.value = 0;
  const processor = ctx.createScriptProcessor(4096, 1, 1);
  processor.onaudioprocess = (ev) => {
    const input = ev.inputBuffer.getChannelData(0);
    rec.acceptWaveformFloat(input, ctx.sampleRate);
  };
  source.connect(processor);
  processor.connect(mute);
  mute.connect(ctx.destination);

  const data = new Uint8Array(analyser.fftSize);
  const timer = setInterval(() => {
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      const x = (data[i] - 128) / 128;
      sum += x * x;
    }
    onLevel(Math.sqrt(sum / data.length));
  }, 100);

  return () => {
    clearInterval(timer);
    processor.onaudioprocess = null;
    try { processor.disconnect(); source.disconnect(); analyser.disconnect(); mute.disconnect(); } catch { /* já solto */ }
  };
}

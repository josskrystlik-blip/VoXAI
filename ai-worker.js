/**
 * VoxAI — moteur d'IA sur l'appareil (Web Worker de type module).
 *
 * Exécute de petits modèles (reconnaissance vocale, modèle de langage) dans le navigateur avec
 * Transformers.js et ONNX Runtime Web, livrés dans vendor/ai (aucun CDN). Les fichiers d'un modèle
 * sont téléchargés une fois puis conservés dans le cache « voxai-models » du navigateur.
 *
 * Messages reçus  : { id, cmd, ... }   cmd = probe | load | run | dispose
 * Messages émis   : { id, ok: true, result } | { id, ok: false, error } | { id, progress }
 */
import { env, pipeline } from './vendor/ai/transformers.min.js';

const DEFAULT_HOST = 'https://huggingface.co/';
const engine = new URL('./vendor/ai/', import.meta.url).href;

// Fichiers du moteur servis par l'application elle-même (jamais depuis un CDN)
env.backends.onnx.wasm.wasmPaths = { mjs: `${engine}ort-wasm-simd-threaded.asyncify.js`, wasm: `${engine}ort-wasm-simd-threaded.asyncify.wasm` };
env.backends.onnx.wasm.numThreads = 1; // pas de SharedArrayBuffer : l'application n'est pas isolée (COOP/COEP)
env.allowLocalModels = false;
env.useBrowserCache = true;
env.cacheKey = 'voxai-models';

let loaded = null; // { key, task, pipe, device }

async function webgpuAdapter() {
  try {
    const adapter = navigator.gpu ? await navigator.gpu.requestAdapter() : null;
    if (!adapter) return null;
    const info = adapter.info || (adapter.requestAdapterInfo ? await adapter.requestAdapterInfo() : {});
    return { vendor: info.vendor || '', architecture: info.architecture || '', description: info.description || '' };
  } catch { return null; }
}

async function dispose() {
  if (loaded && loaded.pipe && typeof loaded.pipe.dispose === 'function') { try { await loaded.pipe.dispose(); } catch { /* déjà libéré */ } }
  loaded = null;
}

async function load(msg, report) {
  const { task, model, host, dtype, device: wanted } = msg;
  const gpu = wanted === 'wasm' ? null : await webgpuAdapter();
  let device = gpu ? 'webgpu' : 'wasm';
  if (loaded && loaded.key === JSON.stringify([task, model, host || '', dtype || '', device])) return { device, reused: true };
  await dispose();
  env.remoteHost = (host || DEFAULT_HOST).replace(/\/*$/, '/');
  const t0 = performance.now();
  const options = { device, progress_callback: (p) => report(p) };
  if (dtype) options.dtype = dtype;
  let pipe;
  try {
    pipe = await pipeline(task, model, options);
  } catch (err) {
    if (device !== 'webgpu') throw err;
    // Carte graphique annoncée mais inutilisable (pilote, mémoire…) : repli sur le processeur.
    device = 'wasm';
    pipe = await pipeline(task, model, { ...options, device });
  }
  loaded = { key: JSON.stringify([task, model, host || '', dtype || '', device]), task, pipe, device };
  return { device, load_ms: Math.round(performance.now() - t0) };
}

/** Petit essai chronométré selon le type de modèle. */
async function run(msg) {
  if (!loaded) throw new Error('Aucun modèle chargé');
  const { pipe, task, device } = loaded;
  const t0 = performance.now();
  let output, metrics = {};
  if (task === 'automatic-speech-recognition') {
    const audio = msg.audio instanceof Float32Array ? msg.audio : new Float32Array(msg.audio);
    const seconds = audio.length / 16000;
    const res = await pipe(audio, { chunk_length_s: 30, ...(msg.language ? { language: msg.language, task: 'transcribe' } : {}) });
    output = String(res && res.text || '').trim();
    const sec = (performance.now() - t0) / 1000;
    metrics = { audio_seconds: Math.round(seconds * 10) / 10, speed: sec > 0 ? Math.round(seconds / sec * 100) / 100 : null, unit: 'x temps réel' };
  } else if (task === 'text-generation') {
    const res = await pipe([{ role: 'user', content: msg.prompt }], { max_new_tokens: msg.max_new_tokens || 64, do_sample: false });
    const generated = res && res[0] && res[0].generated_text;
    output = (Array.isArray(generated) ? (generated[generated.length - 1] || {}).content : String(generated || '')) || '';
    const sec = (performance.now() - t0) / 1000;
    const tokens = Math.max(1, Math.round(output.length / 4)); // estimation : environ 4 caractères par jeton
    metrics = { tokens, speed: sec > 0 ? Math.round(tokens / sec * 10) / 10 : null, unit: 'jetons/s (estimation)' };
  } else {
    const res = await pipe(String(msg.prompt || ''), { pooling: 'mean', normalize: false });
    output = `vecteur de ${res && res.dims ? res.dims.join('×') : '?'}`;
  }
  const heap = (self.performance && self.performance.memory) ? Math.round(self.performance.memory.usedJSHeapSize / 1048576) : null;
  return { output, device, ms: Math.round(performance.now() - t0), heap_mb: heap, ...metrics };
}

self.onmessage = async (e) => {
  const msg = e.data || {};
  const reply = (extra) => self.postMessage({ id: msg.id, ...extra });
  try {
    if (msg.cmd === 'probe') {
      const gpu = await webgpuAdapter();
      return reply({ ok: true, result: { webgpu: !!gpu, adapter: gpu, wasm: typeof WebAssembly === 'object' } });
    }
    if (msg.cmd === 'load') return reply({ ok: true, result: await load(msg, (p) => reply({ progress: p })) });
    if (msg.cmd === 'run') return reply({ ok: true, result: await run(msg) });
    if (msg.cmd === 'dispose') { await dispose(); return reply({ ok: true, result: {} }); }
    reply({ ok: false, error: `commande inconnue : ${msg.cmd}` });
  } catch (err) {
    reply({ ok: false, error: String((err && err.message) || err) });
  }
};

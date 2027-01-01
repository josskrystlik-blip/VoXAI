/**
 * VoxAI — moteur d'IA sur l'appareil (Web Worker de type module).
 *
 * Exécute de petits modèles (reconnaissance vocale, modèle de langage) dans le navigateur avec
 * Transformers.js et ONNX Runtime Web, livrés dans vendor/ai (aucun CDN). Les fichiers d'un modèle
 * sont téléchargés une fois puis conservés dans le cache « voxai-models » du navigateur.
 *
 * Messages reçus  : { id, cmd, ... }   cmd = probe | load | run | transcribe | generate | dispose
 * Messages émis   : { id, ok: true, result } | { id, ok: false, error } | { id, progress }
 */
import { env, pipeline, TextStreamer } from './vendor/ai/transformers.min.js';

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
  const dkey = JSON.stringify(dtype || '');
  if (loaded && loaded.key === JSON.stringify([task, model, host || '', dkey, device])) return { device, reused: true };
  await dispose();
  const resolvedHost = (host || DEFAULT_HOST).replace(/\/*$/, '/');
  if (msg.disableCloud && /^https:\/\/huggingface\.co(?:\/|$)/i.test(resolvedHost)) {
    throw new Error('Téléchargement depuis Hugging Face bloqué par la politique « sans cloud ».');
  }
  env.remoteHost = resolvedHost;
  const t0 = performance.now();
  const options = { device, progress_callback: (p) => report(p) };
  // dtype : une valeur, ou { webgpu: …, wasm: … } selon le calcul réellement utilisé
  const dtypeFor = (d) => (dtype && typeof dtype === 'object' ? dtype[d] : dtype);
  if (dtypeFor(device)) options.dtype = dtypeFor(device);
  let pipe;
  try {
    pipe = await pipeline(task, model, options);
  } catch (err) {
    if (device !== 'webgpu') throw err;
    // Carte graphique annoncée mais inutilisable (pilote, mémoire…) : repli sur le processeur.
    device = 'wasm';
    const retry = { ...options, device };
    if (dtypeFor(device)) retry.dtype = dtypeFor(device); else delete retry.dtype;
    pipe = await pipeline(task, model, retry);
  }
  loaded = { key: JSON.stringify([task, model, host || '', dkey, device]), task, pipe, device };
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
    const messages = [{ role: 'user', content: msg.prompt }];
    // Mesures au jeton près : temps avant le premier jeton, vitesse de préremplissage (consigne) et de décodage.
    let promptTokens = null;
    try {
      const enc = pipe.tokenizer.apply_chat_template(messages, { add_generation_prompt: true, return_dict: true });
      promptTokens = enc && enc.input_ids && enc.input_ids.dims ? enc.input_ids.dims[enc.input_ids.dims.length - 1] : null;
    } catch { promptTokens = null; }
    let count = 0, tFirst = null, tLast = null;
    const streamer = new TextStreamer(pipe.tokenizer, {
      skip_prompt: true,
      callback_function: () => {},
      token_callback_function: () => { const now = performance.now(); if (tFirst === null) tFirst = now; tLast = now; count += 1; }
    });
    const res = await pipe(messages, { max_new_tokens: msg.max_new_tokens || 64, do_sample: false, streamer });
    const generated = res && res[0] && res[0].generated_text;
    output = (Array.isArray(generated) ? (generated[generated.length - 1] || {}).content : String(generated || '')) || '';
    const round = (x, n = 10) => Math.round(x * n) / n;
    const ttft = tFirst !== null ? tFirst - t0 : null;
    const decode = count > 1 && tLast > tFirst ? (count - 1) / ((tLast - tFirst) / 1000) : null;
    const prefill = promptTokens && ttft ? promptTokens / (ttft / 1000) : null;
    if (count > 0) {
      metrics = { tokens: count, speed: decode !== null ? round(decode) : null, unit: 'jetons/s', ttft_ms: ttft !== null ? Math.round(ttft) : null, prefill_tps: prefill !== null ? round(prefill) : null, prompt_tokens: promptTokens };
    } else {
      const sec = (performance.now() - t0) / 1000;
      const tokens = Math.max(1, Math.round(output.length / 4)); // repli : environ 4 caractères par jeton
      metrics = { tokens, speed: sec > 0 ? round(tokens / sec) : null, unit: 'jetons/s (estimation)' };
    }
  } else {
    const res = await pipe(String(msg.prompt || ''), { pooling: 'mean', normalize: false });
    output = `vecteur de ${res && res.dims ? res.dims.join('×') : '?'}`;
  }
  const heap = (self.performance && self.performance.memory) ? Math.round(self.performance.memory.usedJSHeapSize / 1048576) : null;
  return { output, device, ms: Math.round(performance.now() - t0), heap_mb: heap, ...metrics };
}

/** Génération de texte (synthèse) : { text, tokens, device, ms }. Progression : { tokens } tous les 8 jetons. */
async function generate(msg, report) {
  if (!loaded || loaded.task !== 'text-generation') throw new Error('Aucun modèle de synthèse chargé');
  const { pipe } = loaded;
  const t0 = performance.now();
  let count = 0;
  const streamer = new TextStreamer(pipe.tokenizer, {
    skip_prompt: true,
    callback_function: () => {},
    token_callback_function: () => { count += 1; if (count % 8 === 0) report({ tokens: count }); }
  });
  const res = await pipe(msg.messages, { max_new_tokens: msg.max_new_tokens || 800, do_sample: false, repetition_penalty: msg.repetition_penalty || 1.1, streamer });
  const generated = res && res[0] && res[0].generated_text;
  const text = (Array.isArray(generated) ? (generated[generated.length - 1] || {}).content : String(generated || '')) || '';
  return { text, tokens: count, device: loaded.device, ms: Math.round(performance.now() - t0) };
}

/** Transcription d'un extrait (mono 16 kHz) : passages { start, end, text } en secondes, depuis le début de l'extrait. */
async function transcribe(msg) {
  if (!loaded || loaded.task !== 'automatic-speech-recognition') throw new Error('Aucun modèle de transcription chargé');
  const audio = msg.audio instanceof Float32Array ? msg.audio : new Float32Array(msg.audio);
  const res = await loaded.pipe(audio, { chunk_length_s: 30, stride_length_s: 5, return_timestamps: true, ...(msg.language ? { language: msg.language, task: 'transcribe' } : {}) });
  const total = audio.length / 16000;
  const chunks = Array.isArray(res && res.chunks) ? res.chunks : [];
  const segments = chunks.map((c, i) => {
    const ts = Array.isArray(c.timestamp) ? c.timestamp : [];
    const start = Number(ts[0]) || 0;
    const next = chunks[i + 1] && Array.isArray(chunks[i + 1].timestamp) ? Number(chunks[i + 1].timestamp[0]) : null;
    const end = Number(ts[1]) > start ? Number(ts[1]) : (next !== null && next > start ? next : total);
    return { start, end, text: String(c.text || '').trim() };
  }).filter(c => c.text);
  if (!segments.length && res && String(res.text || '').trim()) segments.push({ start: 0, end: total, text: String(res.text).trim() });
  return { segments, device: loaded.device };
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
    if (msg.cmd === 'generate') return reply({ ok: true, result: await generate(msg, (p) => reply({ progress: p })) });
    if (msg.cmd === 'transcribe') return reply({ ok: true, result: await transcribe(msg) });
    if (msg.cmd === 'dispose') { await dispose(); return reply({ ok: true, result: {} }); }
    reply({ ok: false, error: `commande inconnue : ${msg.cmd}` });
  } catch (err) {
    reply({ ok: false, error: String((err && err.message) || err) });
  }
};

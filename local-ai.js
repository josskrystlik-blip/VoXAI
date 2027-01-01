/**
 * VoxAI — modèles d'IA sur l'appareil : catalogue, téléchargement, import, suppression, banc d'essai.
 *
 * Les modèles sont exécutés par ai-worker.js (Transformers.js + ONNX Runtime Web, vendor/ai) et conservés
 * dans le cache « voxai-models » du navigateur. Un modèle importé depuis un dossier est rangé sous une
 * adresse « .invalid » qui ne se résout jamais : son chargement ne peut pas sortir sur le réseau.
 * Lot 2 : le modèle de transcription choisi transcrit les enregistrements (transcribeFile) et le modèle de
 * langage choisi rédige la synthèse (generate).
 */
(function () {
  'use strict';

  const CACHE = 'voxai-models';
  const HUB = 'https://huggingface.co/';
  const LOCAL_HOST = 'https://models.voxai.invalid/';
  const TASKS = { stt: 'automatic-speech-recognition', llm: 'text-generation' };
  const SAMPLE_PROMPT = 'Résume en une phrase : « La réunion a validé le budget de 120 k€ et le lancement du projet en janvier ; Bob enverra le devis avant vendredi. »';

  // Licences : « open » = téléchargement direct sans conditions à accepter ; sinon l'utilisateur doit accepter les
  // conditions du fabricant avant de télécharger (Gemma, Llama). Catalogue indicatif : à vérifier à la source.
  const LICENSES = {
    mit: { open: true, name: 'MIT' },
    apache: { open: true, name: 'Apache-2.0' },
    gemma: { open: false, name: 'Gemma', url: 'https://ai.google.dev/gemma/terms' },
    llama: { open: false, name: 'Llama 3.2', url: 'https://www.llama.com/llama3_2/license/' }
  };
  // Modèles de langage : poids quantifiés en 4 bits (≈ 4 fois plus légers et plus rapides que la pleine précision)
  const LLM_DTYPE = { webgpu: 'q4f16', wasm: 'q4' };
  // Catalogue indicatif (identifiants Hugging Face) : à valider par un essai sur votre ordinateur.
  const CATALOG = [
    { id: 'onnx-community/whisper-tiny', kind: 'stt', label: 'Whisper tiny — très léger', license: 'mit' },
    { id: 'onnx-community/whisper-base', kind: 'stt', label: 'Whisper base — léger', license: 'mit' },
    { id: 'onnx-community/whisper-small', kind: 'stt', label: 'Whisper small — équilibré', license: 'mit' },
    { id: 'onnx-community/whisper-large-v3-turbo', kind: 'stt', label: 'Whisper large v3 turbo — précis, lourd', license: 'mit' },
    { id: 'onnx-community/Qwen2.5-0.5B-Instruct', kind: 'llm', label: 'Qwen 2.5 0,5 Md — très léger', license: 'apache' },
    { id: 'onnx-community/Qwen2.5-1.5B-Instruct', kind: 'llm', label: 'Qwen 2.5 1,5 Md — équilibré', license: 'apache' },
    { id: 'onnx-community/gemma-3-1b-it-ONNX', kind: 'llm', label: 'Gemma 3 1 Md — léger', license: 'gemma' },
    { id: 'onnx-community/Llama-3.2-1B-Instruct-ONNX', kind: 'llm', label: 'Llama 3.2 1 Md — léger', license: 'llama' }
  ].map(m => ({ ...m, ...(m.kind === 'llm' ? { dtype: LLM_DTYPE } : {}), source: 'catalog' }));

  const $ = (id) => document.getElementById(id);
  const t = (s, ...a) => (window.VoxI18n ? VoxI18n.t(s, ...a) : s.replace(/\{(\d+)\}/g, (_, n) => a[n]));
  const cfg = () => (typeof state !== 'undefined' && state.config) || {};

  // ---------------------------------------------------------------------------
  // Modèles connus : catalogue + modèles ajoutés par l'utilisateur (réglage ondevice_models)
  // ---------------------------------------------------------------------------
  const hostOf = (m) => (m.host || cfg().ondevice_host || HUB).replace(/\/*$/, '/');
  const isHubHost = (url) => !url || /^https:\/\/huggingface\.co(?:\/|$)/i.test(String(url).trim());
  const cloudDisabled = () => !!(cfg().policy && cfg().policy.disable_cloud);
  const blockedHub = (m) => cloudDisabled() && m.source !== 'file' && isHubHost(hostOf(m));
  const prefixOf = (m) => `${hostOf(m)}${m.id}/resolve/`;
  const taskOf = (m) => m.task || TASKS[m.kind];
  const key = (m) => `${m.kind}:${m.id}@${hostOf(m)}`;

  function userModels() {
    const list = cfg().ondevice_models;
    return Array.isArray(list) ? list.filter(m => m && typeof m.id === 'string' && TASKS[m.kind]) : [];
  }
  function allModels() {
    const host = (cfg().ondevice_host || '').trim();
    return [...CATALOG.map(m => (host ? { ...m, host } : m)), ...userModels()];
  }

  async function saveUserModels(list) {
    const res = await window.voxFetch('/api/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ondevice_models: list }) });
    if (!res.ok) throw new Error('enregistrement impossible');
    if (typeof state !== 'undefined' && state.config) state.config.ondevice_models = list;
  }

  /** Nettoie une adresse de serveur de modèles : http(s) seulement, sans identifiants ni requête. */
  function cleanHost(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    let u;
    try { u = new URL(raw); } catch { throw new Error('adresse invalide'); }
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) throw new Error('adresse invalide (http ou https, sans identifiants)');
    return `${u.origin}${u.pathname.replace(/\/*$/, '/')}`;
  }
  const cleanId = (value) => {
    const id = String(value || '').trim().replace(/^\/+|\/+$/g, '');
    if (!/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+){0,3}$/.test(id) || id.includes('..')) throw new Error('identifiant invalide (lettres, chiffres, « . _ - » et « / »)');
    return id;
  };

  // ---------------------------------------------------------------------------
  // Cache des modèles (Cache Storage)
  // ---------------------------------------------------------------------------
  async function files(m) {
    if (!window.caches) return [];
    const cache = await caches.open(CACHE);
    const prefix = prefixOf(m);
    const out = [];
    for (const req of await cache.keys()) {
      if (!req.url.startsWith(prefix)) continue;
      const res = await cache.match(req);
      let size = Number(res && res.headers.get('content-length')) || 0;
      if (!size && res) size = (await res.clone().blob()).size;
      out.push({ url: req.url, size });
    }
    return out;
  }
  async function installedSize(m) {
    const list = await files(m);
    return list.length ? list.reduce((n, f) => n + f.size, 0) : 0;
  }
  async function remove(m) {
    const cache = await caches.open(CACHE);
    let n = 0;
    for (const f of await files(m)) if (await cache.delete(f.url)) n++;
    return n;
  }

  /** Importe les fichiers d'un dossier de modèle (webkitRelativePath : « dossier/onnx/model.onnx »). */
  async function importFolder(fileList, { kind, name }) {
    const entries = Array.from(fileList);
    if (!entries.length) throw new Error('dossier vide');
    const id = cleanId(name || (entries[0].webkitRelativePath || '').split('/')[0] || 'modele-importe');
    const model = { id: `local/${id}`, kind, label: `${id} (importé)`, host: LOCAL_HOST, source: 'file' };
    const cache = await caches.open(CACHE);
    const prefix = prefixOf(model);
    let count = 0;
    for (const f of entries) {
      const rel = (f.webkitRelativePath || f.name).split('/').slice(1).join('/') || f.name;
      if (!rel || rel.split('/').some(seg => seg === '..' || seg === '.')) continue;
      await cache.put(new Request(prefix + 'main/' + rel), new Response(f, { headers: { 'content-type': f.type || 'application/octet-stream', 'content-length': String(f.size) } }));
      count++;
    }
    if (!count) throw new Error('aucun fichier utilisable dans ce dossier');
    const list = userModels().filter(m => key(m) !== key(model));
    await saveUserModels([...list, model]);
    return model;
  }

  async function usage() {
    try {
      const e = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null;
      const persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false;
      return { used: e ? e.usage || 0 : 0, quota: e ? e.quota || 0 : 0, persisted };
    } catch { return { used: 0, quota: 0, persisted: false }; }
  }

  // ---------------------------------------------------------------------------
  // Moteur (Web Worker)
  // ---------------------------------------------------------------------------
  let worker = null, nextId = 1;
  const pending = new Map();
  function engine() {
    if (worker) return worker;
    worker = new Worker('ai-worker.js', { type: 'module' });
    worker.onmessage = (e) => {
      const msg = e.data || {};
      const job = pending.get(msg.id);
      if (!job) return;
      if (msg.progress) return job.onProgress && job.onProgress(msg.progress);
      pending.delete(msg.id);
      if (msg.ok) job.resolve(msg.result); else job.reject(new Error(msg.error || 'erreur du moteur'));
    };
    worker.onerror = (e) => {
      const err = new Error(`moteur d'IA indisponible${e && e.message ? ` : ${e.message}` : ''}`);
      for (const job of pending.values()) job.reject(err);
      pending.clear();
      worker = null;
    };
    return worker;
  }
  function call(cmd, payload = {}, onProgress, transfer = []) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, onProgress });
      try { engine().postMessage({ id, cmd, ...payload }, transfer); } catch (err) { pending.delete(id); reject(err); }
    });
  }

  /** Progression cumulée de tous les fichiers d'un chargement (0 à 1). */
  function progressTracker(onChange) {
    const perFile = new Map();
    return (p) => {
      if (!p || !p.file) return;
      if (p.status === 'progress' || p.status === 'done') perFile.set(p.file, { loaded: p.status === 'done' ? (p.total || p.loaded || 0) : (p.loaded || 0), total: p.total || 0 });
      let loaded = 0, total = 0;
      for (const f of perFile.values()) { loaded += f.loaded; total += f.total; }
      onChange({ loaded, total, ratio: total ? Math.min(1, loaded / total) : 0, file: p.file });
    };
  }

  const request = (m) => ({ task: taskOf(m), model: m.id, host: hostOf(m), dtype: m.dtype || undefined, disableCloud: cloudDisabled() });

  /** Télécharge un modèle (le moteur le charge, ce qui remplit le cache) puis libère la mémoire. */
  async function download(m, onChange) {
    if (blockedHub(m)) throw new Error('Téléchargement depuis Hugging Face bloqué par la politique « sans cloud ». Importez un dossier local ou configurez un serveur interne de modèles (VOXAI_MODELS_URL).');
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    const res = await call('load', request(m), progressTracker(onChange || (() => {})));
    await call('dispose');
    return res;
  }

  /** Essai chronométré : charge le modèle puis traite un court extrait (audio) ou une consigne (texte). */
  async function test(m, { audio, onChange } = {}) {
    if (blockedHub(m) && !(await installedSize(m))) {
      throw new Error('Téléchargement depuis Hugging Face bloqué par la politique « sans cloud ». Importez un dossier local ou configurez un serveur interne de modèles (VOXAI_MODELS_URL).');
    }
    const loaded = await call('load', request(m), progressTracker(onChange || (() => {})));
    const payload = taskOf(m) === TASKS.stt ? { audio, language: cfg().language_hint || undefined } : { prompt: SAMPLE_PROMPT, max_new_tokens: 64 };
    const run = await call('run', payload, null, audio && audio.buffer ? [audio.buffer] : []);
    return { ...loaded, ...run };
  }

  /** 30 premières secondes d'un fichier audio, en mono 16 kHz (format attendu par les modèles vocaux). */
  async function decodeSample(file, seconds = 30) {
    const ctx = new OfflineAudioContext(1, 1, 16000);
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    const data = buf.getChannelData(0);
    const out = new Float32Array(Math.min(data.length, 16000 * seconds));
    out.set(data.subarray(0, out.length));
    return out;
  }


  // ---------------------------------------------------------------------------
  // Transcription d'un enregistrement par le modèle vocal choisi (analyse des réunions)
  // ---------------------------------------------------------------------------
  const WINDOW_S = 300; // fenêtres de 5 minutes : mémoire et progression maîtrisées
  const SR = 16000;

  /** Fichier audio complet en mono 16 kHz (les canaux sont moyennés). */
  async function decodeAudio(file) {
    const ctx = new OfflineAudioContext(1, 1, SR);
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    if (buf.numberOfChannels === 1) return buf.getChannelData(0);
    const out = new Float32Array(buf.length);
    for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < out.length; i++) out[i] += d[i] / buf.numberOfChannels; }
    return out;
  }

  /** Fin de fenêtre : le moment le plus calme dans les 10 dernières secondes, pour ne pas couper un mot. */
  function quietCut(data, target) {
    const frame = SR / 10, from = Math.max(0, target - 10 * SR);
    let best = target, bestE = Infinity;
    for (let s = from; s + frame <= target; s += frame) {
      let e = 0;
      for (let i = s; i < s + frame; i++) e += data[i] * data[i];
      if (e < bestE) { bestE = e; best = s + Math.round(frame / 2); }
    }
    return best;
  }

  /** Modèle de transcription choisi dans les Paramètres, avec son état d'installation. */
  async function chosenStt() {
    const k = cfg().ondevice_stt_model;
    const m = k && allModels().find(x => x.kind === 'stt' && key(x) === k);
    if (!m) throw new Error('Aucun modèle de transcription sur l’appareil n’est choisi (Paramètres → Modèles sur l’appareil).');
    if (!(await installedSize(m))) throw new Error(`Le modèle « ${m.label || m.id} » n’est pas installé : téléchargez-le dans les Paramètres.`);
    return m;
  }

  /**
   * Transcrit un fichier audio sur l'appareil. onProgress({ phase: 'load'|'run', ratio, label }).
   * Résultat : { segments: [{ start, end, text }] } en secondes depuis le début du fichier, device.
   */
  async function transcribeFile(file, { onProgress, language } = {}) {
    const m = await chosenStt();
    const report = onProgress || (() => {});
    const loaded = await call('load', request(m), progressTracker((p) => report({ phase: 'load', ratio: p.ratio, label: m.label || m.id })));
    report({ phase: 'run', ratio: 0, label: m.label || m.id });
    const data = await decodeAudio(file);
    const segments = [];
    let from = 0;
    while (from < data.length) {
      let to = Math.min(data.length, from + WINDOW_S * SR);
      if (data.length - to > 20 * SR) to = quietCut(data, to); // sinon la fenêtre finit à la fin du fichier
      else to = data.length;
      const piece = data.slice(from, to);
      const res = await call('transcribe', { audio: piece, language: language || cfg().language_hint || undefined }, null, [piece.buffer]);
      const offset = from / SR;
      for (const s of res.segments) segments.push({ start: offset + s.start, end: offset + s.end, text: s.text });
      from = to;
      report({ phase: 'run', ratio: from / data.length, label: m.label || m.id });
    }
    return { segments, device: loaded.device, model: m.label || m.id };
  }


  // ---------------------------------------------------------------------------
  // Synthèse par le modèle de langage choisi (analyse des réunions)
  // ---------------------------------------------------------------------------
  /** Modèle de synthèse choisi dans les Paramètres, avec son état d'installation. */
  async function chosenLlm() {
    const k = cfg().ondevice_llm_model;
    const m = k && allModels().find(x => x.kind === 'llm' && key(x) === k);
    if (!m) throw new Error('Aucun modèle de synthèse sur l’appareil n’est choisi (Paramètres → Modèles sur l’appareil).');
    if (!(await installedSize(m))) throw new Error(`Le modèle « ${m.label || m.id} » n’est pas installé : téléchargez-le dans les Paramètres.`);
    return m;
  }

  /**
   * Génère une réponse à une conversation (messages { role, content }). onProgress({ phase: 'load'|'run', ratio?, tokens?, label }).
   * Résultat : { text, tokens, device, model }.
   */
  async function generate(messages, { onProgress, maxTokens } = {}) {
    const m = await chosenLlm();
    const report = onProgress || (() => {});
    const label = m.label || m.id;
    const loaded = await call('load', request(m), progressTracker((p) => report({ phase: 'load', ratio: p.ratio, label })));
    report({ phase: 'run', tokens: 0, label });
    const res = await call('generate', { messages, max_new_tokens: maxTokens || 800 }, (p) => report({ phase: 'run', tokens: p.tokens, label }));
    return { ...res, device: res.device || loaded.device, model: label };
  }

  async function support() {
    // Présence de l'API seulement : demander une carte graphique à l'ouverture des Paramètres peut figer
    // le navigateur sur certains postes. Le moteur (ai-worker.js) choisit le calcul réel au chargement d'un modèle.
    const gpu = !!navigator.gpu;
    return { webgpu: gpu, wasm: typeof WebAssembly === 'object', cache: !!window.caches };
  }

  // ---------------------------------------------------------------------------
  // Paramètres : liste des modèles, essai, ajout, import
  // ---------------------------------------------------------------------------
  const mb = (n) => `${(n / 1048576).toLocaleString(window.VoxI18n ? VoxI18n.locale : 'fr-FR', { maximumFractionDigits: n > 1e9 ? 0 : 1 })} Mo`;
  const gb = (n) => `${(n / 1073741824).toLocaleString(window.VoxI18n ? VoxI18n.locale : 'fr-FR', { maximumFractionDigits: 1 })} Go`;
  const size = (n) => (n >= 1073741824 ? gb(n) : mb(n));
  let busy = false;

  function setStatus(id, text, show = true) {
    const el = $(id);
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('hidden', !show || !text);
  }

  function fillSelect(select, kind, chosen, sizes) {
    select.innerHTML = '';
    const none = document.createElement('option');
    none.value = '';
    none.textContent = t('Aucun');
    select.appendChild(none);
    for (const m of allModels().filter(x => x.kind === kind)) {
      const o = document.createElement('option');
      o.value = key(m);
      o.textContent = `${m.source === 'catalog' ? t(m.label) : (m.label || m.id)}${sizes.get(key(m)) ? ' ✓' : ''}`;
      select.appendChild(o);
    }
    select.value = [...select.options].some(o => o.value === chosen) ? chosen : '';
  }

  function button(label, title, onClick, disabled) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.title = title;
    b.disabled = !!disabled;
    b.className = 'px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-[11px] font-semibold text-slate-200 border border-white/10 hover:border-violet-500/40 transition disabled:opacity-40';
    b.addEventListener('click', onClick);
    return b;
  }

  let renderToken = 0;
  async function renderSettings() {
    if (!$('onDeviceSettings')) return;
    const token = ++renderToken; // un affichage plus récent annule celui-ci (appels qui se chevauchent)
    const sup = await support();
    if (token !== renderToken) return;
    setStatus('odSupport', !sup.wasm || !sup.cache
      ? t('Ce navigateur ne permet pas d’exécuter des modèles sur l’appareil.')
      : sup.webgpu ? t('✅ WebGPU est pris en charge par ce navigateur : les modèles s’exécutent sur la carte graphique si elle est utilisable (« Tester » indique le calcul réellement utilisé).')
        : t('⚠️ WebGPU n’est pas pris en charge : les modèles s’exécuteraient sur le processeur, nettement plus lentement. Utilisez Chrome ou Edge récents.'));
    const sizes = new Map();
    const list = document.createDocumentFragment();
    for (const m of allModels()) {
      const bytes = await installedSize(m);
      if (token !== renderToken) return;
      sizes.set(key(m), bytes);
      const li = document.createElement('li');
      li.className = 'flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-slate-900/40 px-3 py-2';
      const info = document.createElement('div');
      info.className = 'min-w-0 flex-1';
      const name = document.createElement('div');
      name.className = 'text-xs text-slate-100 break-words';
      name.textContent = m.source === 'catalog' ? t(m.label) : (m.label || m.id);
      const meta = document.createElement('div');
      meta.className = 'text-[10px] text-slate-500 font-mono break-all';
      meta.textContent = `${m.kind === 'stt' ? t('Transcription') : t('Synthèse')} · ${m.id}${m.host ? ` · ${m.host}` : ''} · ${bytes ? t('installé ({0})', size(bytes)) : t('non installé')}`;
      const lic = LICENSES[m.license];
      if (lic) meta.textContent += ` · ${lic.open ? t('licence libre ({0})', lic.name) : t('conditions à accepter ({0})', lic.name)}`;
      info.append(name, meta);
      li.appendChild(info);
      const isFile = m.source === 'file';
      const hubOff = blockedHub(m);
      if (!isFile) li.appendChild(button(bytes ? '⟳' : '⬇️', hubOff ? t('Téléchargement externe désactivé (mode sans cloud)') : (bytes ? t('Télécharger de nouveau') : t('Télécharger')), () => run(m, 'download'), busy || hubOff));
      li.appendChild(button('🧪 ' + t('Tester'), t('Charger le modèle et mesurer sa vitesse'), () => run(m, 'test'), busy || (!bytes && (isFile || hubOff))));
      if (bytes) li.appendChild(button('🗑️', t('Supprimer le modèle de cet appareil'), () => run(m, 'delete'), busy));
      if (m.source !== 'catalog') li.appendChild(button('✖', t('Retirer de la liste'), () => run(m, 'forget'), busy));
      list.appendChild(li);
    }
    $('odList').replaceChildren(list);
    fillSelect($('odSttSelect'), 'stt', cfg().ondevice_stt_model || '', sizes);
    if ($('odLlmUse')) $('odLlmUse').checked = /^(1|true|yes|oui)$/i.test(String(cfg().ondevice_llm_use)) && !!$('odLlmSelect').value;
    if ($('odSttUse')) $('odSttUse').checked = /^(1|true|yes|oui)$/i.test(String(cfg().ondevice_stt_use)) && !!$('odSttSelect').value;
    fillSelect($('odLlmSelect'), 'llm', cfg().ondevice_llm_model || '', sizes);
    const u = await usage();
    setStatus('odStorage', u.quota
      ? t('Stockage du navigateur : {0} utilisés sur {1}{2}.', size(u.used), size(u.quota), u.persisted ? '' : ' ' + t('(non protégé : le navigateur peut vider les modèles si la place manque)'))
      : '');
  }

  async function pickAudio() {
    const input = $('odTestAudio');
    return new Promise((resolve) => {
      input.value = '';
      input.onchange = () => resolve(input.files && input.files[0] ? input.files[0] : null);
      input.click();
    });
  }

  /** Modèle à conditions d'utilisation non encore téléchargé : exige une confirmation explicite, lien à l'appui. */
  function confirmTerms(m, installedBytes) {
    const lic = LICENSES[m.license];
    if (!lic || lic.open || installedBytes) return true;
    return window.confirm(t('« {0} » est publié sous la licence {1}, dont vous devez accepter les conditions avant de le télécharger :\n{2}\n\nAvez-vous lu et acceptez-vous ces conditions ?', m.label ? t(m.label) : m.id, lic.name, lic.url));
  }

  /** Texte du résultat d'un essai (séparé pour pouvoir le tester sans moteur). */
  function formatResult(m, r, deviceMemoryGb) {
    const fmt = (x, d = 1) => (x === null || x === undefined ? '' : String(Math.round(x * 10 ** d) / 10 ** d));
    const lines = [
      `${m.label ? (m.source === 'catalog' ? t(m.label) : m.label) : m.id}`,
      `${t('Calcul')} : ${r.device === 'webgpu' ? t('carte graphique (WebGPU)') : t('processeur (WebAssembly)')}`,
      `${t('Durée')} : ${(r.ms / 1000).toFixed(1)} s${r.load_ms ? ` (${t('chargement')} : ${(r.load_ms / 1000).toFixed(1)} s)` : ''}`
    ];
    if (r.ttft_ms != null) lines.push(`${t('Temps avant le premier mot')} : ${(r.ttft_ms / 1000).toFixed(1)} s`);
    if (r.prefill_tps != null) lines.push(`${t('Préremplissage (lecture de la consigne)')} : ${fmt(r.prefill_tps)} ${t('jetons/s')}${r.prompt_tokens ? ` (${r.prompt_tokens} ${t('jetons')})` : ''}`);
    if (r.speed != null) lines.push(`${t(r.ttft_ms != null ? 'Décodage (écriture)' : 'Vitesse')} : ${r.speed} ${t(r.unit)}`);
    if (r.heap_mb != null) lines.push(`${t('Mémoire JavaScript')} : ${r.heap_mb} Mo`);
    if (deviceMemoryGb) lines.push(`${t('Mémoire de l’appareil (indication du navigateur)')} : ≥ ${deviceMemoryGb} Go`);
    return lines.join('\n') + '\n\n' + (r.output || t('(aucun texte produit)'));
  }

  async function run(m, action) {
    if (busy) return;
    if ((action === 'download' || action === 'test') && !confirmTerms(m, await installedSize(m))) return;
    busy = true;
    setStatus('odResult', '', false);
    try {
      if (action === 'download') {
        await download(m, (p) => setStatus('odProgress', t('Téléchargement de {0} : {1} %', m.label || m.id, Math.round(p.ratio * 100)) + (p.total ? ` (${size(p.loaded)} / ${size(p.total)})` : '')));
        setStatus('odProgress', t('✅ {0} est installé.', m.label || m.id));
      } else if (action === 'test') {
        let audio = null;
        if (taskOf(m) === TASKS.stt) {
          const file = await pickAudio();
          if (!file) { busy = false; return renderSettings(); }
          audio = await decodeSample(file);
        }
        const r = await test(m, { audio, onChange: (p) => setStatus('odProgress', t('Chargement de {0} : {1} %', m.label || m.id, Math.round(p.ratio * 100))) });
        setStatus('odProgress', '', false);
        setStatus('odResult', formatResult(m, r, navigator.deviceMemory));
      } else if (action === 'delete') {
        await remove(m);
      } else if (action === 'forget') {
        await remove(m);
        await saveUserModels(userModels().filter(x => key(x) !== key(m)));
      }
      if (action !== 'download') setStatus('odProgress', '', false);
    } catch (err) {
      setStatus('odProgress', '', false);
      setStatus('odResult', `⚠️ ${t('Échec')} : ${t(err.message)}`);
    } finally {
      busy = false;
      await renderSettings();
    }
  }

  async function addModel() {
    try {
      const kind = $('odAddKind').value === 'llm' ? 'llm' : 'stt';
      const id = cleanId($('odAddId').value);
      const host = cleanHost($('odAddHost').value);
      if (cloudDisabled() && !host) {
        throw new Error('En mode « sans cloud », renseignez l’adresse d’un serveur interne de modèles (ou importez un dossier local).');
      }
      const model = { id, kind, label: id, ...(host ? { host } : {}), source: host ? 'url' : 'hub' };
      if (allModels().some(m => key(m) === key(model))) throw new Error('modèle déjà dans la liste');
      await saveUserModels([...userModels(), model]);
      $('odAddId').value = '';
      $('odAddHost').value = '';
      setStatus('odResult', '', false);
      await renderSettings();
    } catch (err) {
      setStatus('odResult', `⚠️ ${t(err.message)}`);
    }
  }

  function setup() {
    if (!$('onDeviceSettings')) return;
    $('odAddBtn').addEventListener('click', addModel);
    $('odImportBtn').addEventListener('click', () => { $('odImportInput').value = ''; $('odImportInput').click(); });
    $('odImportInput').addEventListener('change', async () => {
      const input = $('odImportInput');
      if (!input.files || !input.files.length) return;
      busy = true;
      try {
        const kind = $('odAddKind').value === 'llm' ? 'llm' : 'stt';
        const model = await importFolder(input.files, { kind, name: $('odAddId').value.trim() || undefined });
        setStatus('odResult', t('✅ Modèle « {0} » importé ({1} fichiers).', model.label, input.files.length));
        $('odAddId').value = '';
      } catch (err) {
        setStatus('odResult', `⚠️ ${t(err.message)}`);
      } finally {
        busy = false;
        await renderSettings();
      }
    });
  }
  document.addEventListener('DOMContentLoaded', setup);

  window.VoxLocalAI = { CATALOG, LICENSES, formatResult, LOCAL_HOST, models: allModels, key, files, installedSize, remove, importFolder, download, test, decodeSample, decodeAudio, quietCut, transcribeFile, chosenStt, generate, chosenLlm, support, usage, renderSettings, cleanHost, cleanId };
})();

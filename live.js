/**
 * VoxAI - Transcription en direct (brouillon) pendant l'enregistrement.
 *
 * Deux moteurs pris en charge :
 *  - Gemini Live (relais serveur WebSocket /live-gemini → gemini-3.5-transcribe-live) :
 *    multi-navigateurs, détection automatique de langue, micro seul ou micro + son de la visio.
 *  - Navigateur (Web Speech API, Chrome / Edge, micro seul).
 *
 * Désactivée par défaut et coupée en mode 100 % sur site / « sans cloud ».
 * Le texte obtenu est un brouillon : l'analyse IA finale (après l'arrêt) reste
 * la transcription de référence, avec les orateurs et les horodatages précis.
 */
(function () {
  'use strict';

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const STORAGE_KEY = 'voxai_live_transcript';
  const ENGINE_KEY = 'voxai_live_engine';
  const CODE_KEY = 'voxai_live_code';
  const TARGET_RATE = 16000;
  const CHUNK_SAMPLES = 1600; // 100 ms à 16 kHz

  const live = {
    rec: null,
    ws: null,
    ctx: null,
    src: null,
    worklet: null,
    stream: null,
    active: false,     // une session d'enregistrement est en cours
    paused: false,
    segments: [],      // [{ t: secondes, text }]
    interim: '',
    errors: 0,
    fatal: false,
    pcmBuf: [],        // échantillons Float32 à 16 kHz en attente d'envoi
    geminiAvailable: false,
    geminiReason: 'checking'
  };

  const $ = (id) => document.getElementById(id);
  const tr = (s, ...args) => (window.VoxI18n ? VoxI18n.t(s, ...args) : s.replace(/\{(\d+)\}/g, (_, n) => args[n]));

  function cloudPolicyOff() {
    try { return !!(state.config && state.config.policy && state.config.policy.disable_cloud); } catch { return false; }
  }

  /**
   * Mode « 100 % sur site » (LLM et Whisper de l'entreprise) : aucune transcription
   * en direct externe (ni Web Speech ni Gemini Live) n'est autorisée.
   */
  function onPremOnly() {
    try { return !!state.config && state.config.provider !== 'gemini' && state.config.local_stt_mode !== 'cloud'; } catch { return false; }
  }

  function savedEngine() {
    try {
      const v = localStorage.getItem(ENGINE_KEY);
      if (v === 'gemini-live' || v === 'browser') return v;
    } catch { /* stockage indisponible */ }
    // Sans code d'accès enregistré, le moteur du navigateur reste le choix par défaut
    return live.geminiAvailable && (accessCode() || !SR) ? 'gemini-live' : 'browser';
  }

  /** Code d'accès au relais Gemini Live, conservé dans ce navigateur (hors sauvegardes .voxai). */
  function accessCode() {
    try { return (localStorage.getItem(CODE_KEY) || '').trim(); } catch { return ''; }
  }

  function saveAccessCode(code) {
    try { if (code) localStorage.setItem(CODE_KEY, code); else localStorage.removeItem(CODE_KEY); } catch { /* stockage indisponible */ }
  }

  function saveEngine(engine) {
    try { localStorage.setItem(ENGINE_KEY, engine); } catch { /* stockage indisponible */ }
  }

  function activeEngine() {
    const choice = savedEngine();
    if (choice === 'gemini-live' && live.geminiAvailable) return 'gemini-live';
    if (SR) return 'browser';
    if (live.geminiAvailable) return 'gemini-live';
    return 'none';
  }

  function blockedReason() {
    if (cloudPolicyOff()) return tr('Désactivée par votre administrateur (mode 100 % interne).');
    if (onPremOnly()) return tr('Désactivée en mode 100 % sur site : la transcription en direct enverrait l’audio à Google ou Microsoft.');
    if (!live.geminiAvailable && !SR) return tr('Non disponible dans ce navigateur : utilisez Chrome ou Edge (ou activez Gemini Live côté serveur).');
    return '';
  }

  function enabled() {
    try { if (!state.config) return false; } catch { return false; }
    if (cloudPolicyOff() || onPremOnly()) return false;
    try { return localStorage.getItem(STORAGE_KEY) === 'on'; } catch { return false; }
  }

  function setEnabled(on) {
    try { localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off'); } catch { /* stockage indisponible */ }
  }

  function langCode(allowEmpty = false) {
    let hint = '';
    try { hint = (state.config && state.config.language_hint) || ''; } catch { /* app.js pas encore chargé */ }
    const map = { fr: 'fr-FR', en: 'en-US', es: 'es-ES', de: 'de-DE', it: 'it-IT', pt: 'pt-PT', nl: 'nl-NL' };
    if (map[hint]) return map[hint];
    if (hint && hint.includes('-')) return hint;
    if (allowEmpty) return '';
    return navigator.language || 'fr-FR';
  }

  function elapsed() {
    try { return state.recordElapsedSec || 0; } catch { return 0; }
  }

  function setStatus(text, kind = 'info') {
    const el = $('liveStatus');
    if (!el) return;
    const colors = { info: 'text-slate-500', on: 'text-emerald-400', warn: 'text-amber-400', err: 'text-rose-400' };
    el.className = `text-[10px] ${colors[kind] || colors.info}`;
    el.textContent = text;
  }

  function updateHint() {
    const hint = $('liveHint');
    if (!hint) return;
    const eng = activeEngine();
    if (eng === 'gemini-live') {
      hint.textContent = tr('Brouillon via Gemini Live (serveur) : fonctionne sur tous les navigateurs, avec le micro seul ou le son de la visio. L’analyse IA finale reste la transcription de référence.');
    } else {
      hint.textContent = tr('Brouillon via la reconnaissance vocale du navigateur (Chrome / Edge) : l’audio est alors aussi envoyé à Google ou Microsoft. L’analyse IA finale reste la transcription de référence.');
    }
  }

  function render() {
    const box = $('liveBox');
    if (!box) return;
    if (!live.segments.length && !live.interim) {
      box.innerHTML = `<span class="text-slate-500 italic">${live.active ? escapeHtml(tr('Parlez, le texte apparaît ici…')) : ''}</span>`;
      return;
    }
    box.innerHTML = live.segments.map(s =>
      `<p><span class="live-ts">${formatDuration(s.t)}</span>${escapeHtml(s.text)}</p>`).join('') +
      (live.interim ? `<p class="live-interim">${escapeHtml(live.interim)}</p>` : '');
    box.scrollTop = box.scrollHeight;
  }

  // ==========================================================================
  // Moteur 1 : Gemini Live (WebSocket /live-gemini, PCM 16 kHz mono Int16 LE)
  // ==========================================================================

  function downsampleTo16k(samples, inputRate) {
    if (inputRate === TARGET_RATE) return samples;
    const ratio = inputRate / TARGET_RATE;
    const outLen = Math.max(1, Math.floor(samples.length / ratio));
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const a = samples[idx] || 0;
      const b = samples[Math.min(idx + 1, samples.length - 1)] || a;
      out[i] = a + (b - a) * frac;
    }
    return out;
  }

  function floatToInt16Base64(floatSamples) {
    const bytes = new Uint8Array(floatSamples.length * 2);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < floatSamples.length; i++) {
      const s = Math.max(-1, Math.min(1, floatSamples[i]));
      view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function stopGeminiLive() {
    if (live.worklet) {
      try { live.worklet.port.onmessage = null; live.worklet.disconnect(); } catch { /* noop */ }
      live.worklet = null;
    }
    if (live.src) {
      try { live.src.disconnect(); } catch { /* noop */ }
      live.src = null;
    }
    if (live.ctx) {
      try { if (live.ctx.state !== 'closed') live.ctx.close(); } catch { /* noop */ }
      live.ctx = null;
    }
    if (live.ws) {
      const ws = live.ws;
      live.ws = null;
      try {
        if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'stop' }));
        ws.close(1000, 'client_stop');
      } catch { /* noop */ }
    }
    live.pcmBuf = [];
  }

  async function startGeminiLive() {
    stopGeminiLive();
    if (!enabled() || activeEngine() !== 'gemini-live') return;
    if (!live.stream) {
      setStatus(tr('Flux audio indisponible pour Gemini Live.'), 'err');
      return;
    }
    const code = accessCode();
    if (!code) {
      setStatus(tr('Saisissez le code d’accès Gemini Live fourni par l’administrateur du serveur.'), 'warn');
      return;
    }
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const lang = langCode(true);
    const qs = lang ? `?lang=${encodeURIComponent(lang)}` : '';
    const wsUrl = `${proto}//${location.host}/live-gemini${qs}`;

    setStatus(tr('Connexion à Gemini Live…'), 'info');
    const ws = new WebSocket(wsUrl);
    live.ws = ws;
    let ready = false; // aucun son n'est envoyé avant l'accord du serveur
    ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', code }));

    ws.onmessage = (event) => {
      if (live.ws !== ws) return;
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (msg.error) {
        live.fatal = true;
        setStatus(tr(msg.error), 'err');
        stopGeminiLive();
        return;
      }
      if (msg.ready) {
        ready = true;
        const label = msg.lang && msg.lang !== 'auto' ? msg.lang : tr('auto');
        setStatus(tr('En écoute · Gemini Live ({0})', label), 'on');
        return;
      }
      if (msg.interimTranscript) {
        live.interim = msg.interimTranscript.trim();
        render();
      }
      if (msg.transcript) {
        const text = msg.transcript.trim();
        if (text) {
          live.segments.push({ t: Math.max(0, elapsed() - Math.ceil(text.split(/\s+/).length / 2.5)), text });
        }
        live.interim = '';
        render();
      }
    };

    ws.onerror = () => {
      if (live.ws !== ws) return;
      live.fatal = true;
      setStatus(tr('Connexion à Gemini Live impossible.'), 'err');
      stopGeminiLive();
    };

    ws.onclose = () => {
      if (live.ws !== ws) return;
      live.ws = null;
      if (live.active && !live.paused && !live.fatal) {
        setStatus(tr('Session Gemini Live fermée.'), 'warn');
      }
    };

    // Capture audio en PCM 16 kHz mono via pcm-worklet.js
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      let ctx;
      try { ctx = new AC({ sampleRate: TARGET_RATE }); } catch { ctx = new AC(); }
      live.ctx = ctx;
      await ctx.audioWorklet.addModule('pcm-worklet.js');
      if (live.ws !== ws || !live.active || live.paused) {
        try { ctx.close(); } catch { /* noop */ }
        if (live.ctx === ctx) live.ctx = null;
        return;
      }
      const src = ctx.createMediaStreamSource(live.stream);
      const node = new AudioWorkletNode(ctx, 'pcm-capture');
      live.src = src;
      live.worklet = node;

      node.port.onmessage = (e) => {
        if (live.ws !== ws || !live.active || live.paused || !ready || ws.readyState !== 1) return;
        const down = downsampleTo16k(e.data, ctx.sampleRate);
        for (let i = 0; i < down.length; i++) live.pcmBuf.push(down[i]);
        while (live.pcmBuf.length >= CHUNK_SAMPLES) {
          const chunk = live.pcmBuf.splice(0, CHUNK_SAMPLES);
          ws.send(JSON.stringify({ audio: floatToInt16Base64(chunk) }));
        }
      };

      src.connect(node);
      if (ctx.state === 'suspended') await ctx.resume();
    } catch (err) {
      live.fatal = true;
      setStatus(tr('Capture audio impossible : {0}', err.message), 'err');
      stopGeminiLive();
    }
  }

  // ==========================================================================
  // Moteur 2 : Reconnaissance vocale du navigateur (Web Speech API)
  // ==========================================================================

  function createRecognition() {
    const r = new SR();
    r.lang = langCode(false);
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 1;

    r.onresult = (event) => {
      live.errors = 0;
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const text = res[0].transcript.trim();
        if (!text) continue;
        if (res.isFinal) live.segments.push({ t: Math.max(0, elapsed() - Math.ceil(text.split(/\s+/).length / 2.5)), text });
        else interim += (interim ? ' ' : '') + text;
      }
      live.interim = interim;
      render();
    };

    r.onerror = (event) => {
      if (event.error === 'no-speech' || event.error === 'aborted') return;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        live.fatal = true;
        setStatus(tr('Reconnaissance vocale refusée par le navigateur ou bloquée par votre organisation.'), 'err');
        return;
      }
      live.errors++;
      if (event.error === 'network') setStatus(tr('Service de reconnaissance injoignable (connexion Internet requise).'), 'warn');
      else setStatus(tr('Erreur de reconnaissance : {0}', event.error), 'warn');
      if (live.errors >= 3) live.fatal = true;
    };

    // Chrome arrête la reconnaissance après un silence ou ~1 min : on relance tant que l'enregistrement continue
    r.onend = () => {
      live.interim = '';
      render();
      if (live.active && !live.paused && !live.fatal && enabled() && activeEngine() === 'browser') {
        setTimeout(() => { if (live.active && !live.paused && !live.fatal && activeEngine() === 'browser') safeStart(); }, 250);
      } else if (!live.fatal && live.active) {
        setStatus(live.paused ? tr('En pause') : tr('Arrêtée'));
      }
    };
    return r;
  }

  function safeStart() {
    const engine = activeEngine();
    if (engine === 'gemini-live') {
      startGeminiLive();
      return;
    }
    if (engine !== 'browser' || !SR) return;
    try {
      if (!live.rec) live.rec = createRecognition();
      live.rec.start();
      setStatus(tr('En écoute ({0})', live.rec.lang), 'on');
    } catch (err) {
      if (err.name !== 'InvalidStateError') setStatus(tr('Impossible de démarrer : {0}', err.message), 'err');
    }
  }

  function safeStop() {
    stopGeminiLive();
    if (!live.rec) return;
    try { live.rec.stop(); } catch { /* déjà arrêtée */ }
  }

  async function probeGeminiLive() {
    if (location.protocol === 'file:') {
      live.geminiAvailable = false;
      live.geminiReason = 'static';
      return;
    }
    try {
      const res = await fetch('live-gemini/status', { cache: 'no-store' });
      if (!res.ok) {
        live.geminiAvailable = false;
        live.geminiReason = 'unavailable';
        return;
      }
      const data = await res.json();
      live.geminiAvailable = !!data.available;
      live.geminiReason = data.reason || '';
    } catch {
      live.geminiAvailable = false;
      live.geminiReason = 'unavailable';
    }
  }

  // ==========================================================================
  // API utilisée par app.js
  // ==========================================================================

  window.VoxLive = {
    get supported() { return !!SR || live.geminiAvailable; },
    get engine() { return activeEngine(); },

    start(stream) {
      live.active = true;
      live.paused = false;
      live.segments = [];
      live.interim = '';
      live.errors = 0;
      live.fatal = false;
      live.rec = null;
      live.stream = stream || null;
      if (!this.supported || !enabled()) return;
      $('liveBox').classList.remove('hidden');
      render();
      safeStart();
    },

    pause() {
      live.paused = true;
      safeStop();
      if (live.active) setStatus(tr('En pause'));
    },

    resume() {
      live.paused = false;
      if (this.supported && enabled() && !live.fatal) safeStart();
    },

    /** Arrête et renvoie le texte du brouillon (avec horodatages approximatifs). */
    stop() {
      live.active = false;
      safeStop();
      live.stream = null;
      const finalText = live.segments.map(s => `[${formatDuration(s.t)}] ${s.text}`).join('\n')
        + (live.interim ? `${live.segments.length ? '\n' : ''}[${formatDuration(elapsed())}] ${live.interim}` : '');
      live.interim = '';
      return finalText.trim();
    },

    cancel() {
      live.active = false;
      live.segments = [];
      live.interim = '';
      live.stream = null;
      safeStop();
      this.reset();
    },

    reset() {
      const box = $('liveBox');
      if (box) { box.innerHTML = ''; box.classList.add('hidden'); }
      setStatus(this.supported ? (enabled() ? tr('Activée') : '') : '');
    }
  };

  /** Interrupteur et sélecteur de moteur selon la politique, le mode choisi et le serveur. */
  function refreshAvailability() {
    const toggle = $('liveToggle');
    const engineSelect = $('liveEngineSelect');
    if (!toggle) return;

    if (engineSelect) {
      const gemOpt = engineSelect.querySelector('option[value="gemini-live"]');
      const brOpt = engineSelect.querySelector('option[value="browser"]');
      if (gemOpt) gemOpt.disabled = !live.geminiAvailable;
      if (brOpt) brOpt.disabled = !SR;
      const showSelect = live.geminiAvailable && !!SR;
      engineSelect.classList.toggle('hidden', !showSelect);
      const current = activeEngine();
      if (current !== 'none') engineSelect.value = current;
      engineSelect.disabled = !!blockedReason();
    }

    updateHint();

    const reason = blockedReason();
    const codeInput = $('liveCodeInput');
    if (codeInput) codeInput.classList.toggle('hidden', !!reason || activeEngine() !== 'gemini-live');
    toggle.disabled = !!reason;
    $('liveToggleLabel').classList.toggle('opacity-50', !!reason);
    if (reason) {
      toggle.checked = false;
      if (live.active) safeStop();
      setStatus(reason, 'warn');
      return;
    }
    if (live.geminiReason === 'skipped_onprem') {
      live.geminiReason = 'checking';
      probeGeminiLive().then(() => refreshAvailability());
    }
    toggle.checked = enabled();
    if (!live.active) setStatus(enabled() ? tr('Activée') : '');
  }

  async function setup() {
    const toggle = $('liveToggle');
    if (!toggle) return;

    toggle.addEventListener('change', () => {
      setEnabled(toggle.checked);
      if (!live.active) { setStatus(toggle.checked ? tr('Activée') : ''); return; }
      if (toggle.checked) {
        live.fatal = false;
        $('liveBox').classList.remove('hidden');
        render();
        if (!live.paused) safeStart();
      } else {
        safeStop();
        setStatus(tr('Désactivée'));
      }
    });

    const engineSelect = $('liveEngineSelect');
    if (engineSelect) {
      engineSelect.addEventListener('change', () => {
        saveEngine(engineSelect.value);
        refreshAvailability();
        if (live.active && !live.paused && enabled()) {
          safeStop();
          live.fatal = false;
          live.rec = null;
          safeStart();
        }
      });
    }

    const codeInput = $('liveCodeInput');
    if (codeInput) {
      codeInput.value = accessCode();
      codeInput.addEventListener('change', () => {
        saveAccessCode(codeInput.value.trim());
        if (live.active && !live.paused && enabled() && activeEngine() === 'gemini-live') {
          live.fatal = false;
          startGeminiLive();
        }
      });
    }

    if (cloudPolicyOff() || onPremOnly()) {
      live.geminiAvailable = false;
      live.geminiReason = 'skipped_onprem';
    } else {
      await probeGeminiLive();
    }
    refreshAvailability();
    document.addEventListener('voxai:config-changed', refreshAvailability);
  }

  document.addEventListener('voxai:config-loaded', setup, { once: true });
})();

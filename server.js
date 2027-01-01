const http = require('http');
const express = require('express');
const path = require('path');
const { WebSocketServer } = require('ws');
const { GoogleGenAI, Modality } = require('@google/genai');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const ROOT = __dirname;
const MAX_PCM_MSG_BYTES = 512 * 1024;
const LANG_RE = /^[a-z]{2}(?:-[A-Z]{2})?$/;

function isCloudDisabled() {
  return ['1', 'true', 'yes', 'oui'].includes(
    String(process.env.VOXAI_DISABLE_CLOUD || 'false').toLowerCase()
  );
}

// Client Gemini Live (v1beta requis avec @google/genai >= 3.0.0)
const liveAi = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

const PUBLIC_FILES = new Set([
  'index.html',
  'theme-init.js',
  'i18n.js',
  'local-ai.js',
  'ai-worker.js',
  'app.js',
  'series.js',
  'ref-files.js',
  'onboarding.js',
  'db.js',
  'confluence.js',
  'live.js',
  'mp3.js',
  'mp3-worker.js',
  'pcm-worklet.js',
  'style.css',
  'sw.js',
  'manifest.webmanifest',
]);

function originOf(raw) {
  const m = String(raw || '').match(/^(https?:\/\/[A-Za-z0-9.:-]+)/);
  return m ? m[1] : '';
}

function buildCspHeader() {
  const custom = (process.env.VOXAI_CSP_CONNECT_SRC || '').trim();
  const disableCloud = isCloudDisabled();
  if (!custom && !disableCloud) return '';
  let connect = custom;
  if (!connect) {
    const origins = ["'self'"];
    for (const raw of [
      process.env.VOXAI_LLM_URL,
      process.env.VOXAI_STT_URL,
      process.env.VOXAI_DIARIZATION_URL,
      process.env.VOXAI_CONFLUENCE_URL,
      process.env.VOXAI_MODELS_URL,
    ]) {
      const o = originOf(raw);
      if (o && !origins.includes(o)) origins.push(o);
    }
    connect = origins.join(' ');
  }
  if (!/^[A-Za-z0-9 :/.*'_-]+$/.test(connect)) {
    console.error('VoxAI : VOXAI_CSP_CONNECT_SRC contient des caractères non autorisés');
    process.exit(1);
  }
  return `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; connect-src ${connect}; object-src 'none'; base-uri 'none'; form-action 'self'`;
}

const CSP_HEADER = buildCspHeader();

app.disable('x-powered-by');

app.use((req, res, next) => {
  if (CSP_HEADER) {
    res.setHeader('Content-Security-Policy', CSP_HEADER);
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Permissions-Policy',
    'microphone=(self), display-capture=(self), camera=(), geolocation=(), payment=(), usb=()'
  );
  next();
});

app.get('/healthz', (_req, res) => {
  res.type('text/plain').send('ok\n');
});

app.get('/voxai-defaults.json', (_req, res) => {
  const envMap = {
    provider: process.env.VOXAI_PROVIDER,
    local_llm_url: process.env.VOXAI_LLM_URL,
    on_prem_llm_url: process.env.VOXAI_LLM_URL,
    local_llm_model: process.env.VOXAI_LLM_MODEL,
    on_prem_llm_model: process.env.VOXAI_LLM_MODEL,
    local_llm_api_key: process.env.VOXAI_LLM_API_KEY,
    local_stt_mode: process.env.VOXAI_STT_MODE,
    on_prem_stt_url: process.env.VOXAI_STT_URL,
    on_prem_stt_model: process.env.VOXAI_STT_MODEL,
    on_prem_stt_api_key: process.env.VOXAI_STT_API_KEY,
    diarization_url: process.env.VOXAI_DIARIZATION_URL,
    diarization_enabled: process.env.VOXAI_DIARIZATION,
    language_hint: process.env.VOXAI_LANGUAGE,
    ui_language: process.env.VOXAI_UI_LANGUAGE,
    ondevice_host: process.env.VOXAI_MODELS_URL,
    confluence_url: process.env.VOXAI_CONFLUENCE_URL,
  };

  const config = {};
  for (const [key, value] of Object.entries(envMap)) {
    if (value) config[key] = value;
  }

  const disableCloud = isCloudDisabled();

  res.setHeader('Cache-Control', 'no-store');
  res.json({ config, policy: { disable_cloud: disableCloud } });
});

app.get('/confluence-proxy.json', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ enabled: false });
});

app.get('/live-gemini/status', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (isCloudDisabled()) {
    return res.json({ available: false, reason: 'cloud_disabled' });
  }
  if (!liveAi) {
    return res.json({ available: false, reason: 'no_server_key' });
  }
  return res.json({ available: true, model: 'gemini-3.5-transcribe-live' });
});

// Block dotfiles
app.use((req, res, next) => {
  if (req.path.split('/').some((segment) => segment.startsWith('.'))) {
    return res.status(404).end();
  }
  next();
});

const staticOpts = {
  dotfiles: 'ignore',
  etag: true,
  setHeaders(res, filePath) {
    if (filePath.endsWith('.webmanifest')) {
      res.setHeader('Content-Type', 'application/manifest+json');
    } else if (filePath.endsWith('.wasm')) {
      res.setHeader('Content-Type', 'application/wasm');
    }
    res.setHeader('Cache-Control', 'no-cache');
  },
};

app.use('/vendor', express.static(path.join(ROOT, 'vendor'), staticOpts));
app.use('/lang', express.static(path.join(ROOT, 'lang'), staticOpts));
app.use('/icons', express.static(path.join(ROOT, 'icons'), staticOpts));

app.get('/', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(ROOT, 'index.html'));
});

app.get('/:file', (req, res, next) => {
  const name = req.params.file;
  if (!PUBLIC_FILES.has(name)) {
    return next();
  }
  if (name === 'manifest.webmanifest') {
    res.setHeader('Content-Type', 'application/manifest+json');
  }
  if (name === 'sw.js' || name === 'index.html') {
    res.setHeader('Cache-Control', 'no-store');
  } else {
    res.setHeader('Cache-Control', 'no-cache');
  }
  res.sendFile(path.join(ROOT, name));
});

app.use((_req, res) => {
  res.status(404).type('text/plain').send('Not Found');
});

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PCM_MSG_BYTES });

function isAllowedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

server.on('upgrade', (req, socket, head) => {
  let pathname = '';
  try {
    pathname = new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname;
  } catch {
    socket.destroy();
    return;
  }
  if (pathname !== '/live-gemini') {
    socket.destroy();
    return;
  }
  if (!isAllowedOrigin(req)) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
});

wss.on('connection', async (clientWs, req) => {
  const sendJson = (obj) => {
    if (clientWs.readyState === 1) {
      clientWs.send(JSON.stringify(obj));
    }
  };

  if (isCloudDisabled()) {
    sendJson({ error: 'Désactivée par votre administrateur (mode 100 % interne).' });
    clientWs.close(1008, 'cloud_disabled');
    return;
  }
  if (!liveAi) {
    sendJson({ error: 'Transcription Gemini Live indisponible : aucune clé GEMINI_API_KEY côté serveur.' });
    clientWs.close(1011, 'no_server_key');
    return;
  }

  let langParam = '';
  try {
    const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const candidate = (u.searchParams.get('lang') || '').trim();
    if (LANG_RE.test(candidate)) langParam = candidate;
  } catch {
    langParam = '';
  }

  let session = null;
  let closed = false;
  let sessionReady = false;
  const closeUpstream = () => {
    if (session) {
      try { session.close(); } catch { /* déjà fermé */ }
      session = null;
    }
  };

  clientWs.on('close', () => {
    closed = true;
    closeUpstream();
  });

  clientWs.on('error', () => {
    closed = true;
    closeUpstream();
  });

  try {
    session = await liveAi.live.connect({
      model: 'gemini-3.5-transcribe-live',
      config: {
        responseModalities: [Modality.TEXT],
        inputAudioTranscription: {
          languageCodes: langParam ? [langParam] : [],
        },
      },
      callbacks: {
        onmessage: (message) => {
          const content = message && message.serverContent;
          if (!content) return;
          if (content.interimInputTranscription && content.interimInputTranscription.text) {
            sendJson({ interimTranscript: content.interimInputTranscription.text });
          }
          if (content.inputTranscription && content.inputTranscription.text) {
            sendJson({ transcript: content.inputTranscription.text });
          }
        },
        onerror: (err) => {
          const msg = (err && (err.message || String(err))) || 'Erreur Gemini Live.';
          sendJson({ error: msg });
        },
        onclose: (event) => {
          if (!closed && clientWs.readyState === 1) {
            const code = event && event.code ? event.code : '';
            const reason = event && event.reason ? String(event.reason) : '';
            if (!sessionReady || (code && code !== 1000)) {
              const detail = [code, reason].filter(Boolean).join(' — ');
              sendJson({ error: detail ? `Session Gemini Live fermée (${detail}).` : 'Session Gemini Live fermée avant le démarrage.' });
            }
            clientWs.close(1000, 'upstream_closed');
          }
        },
      },
    });
    if (closed) {
      closeUpstream();
      return;
    }
    sessionReady = true;
    sendJson({ ready: true, model: 'gemini-3.5-transcribe-live', lang: langParam || 'auto' });
  } catch (err) {
    const msg = (err && err.message) || 'Connexion à Gemini Live impossible.';
    sendJson({ error: msg });
    clientWs.close(1011, 'connect_failed');
    return;
  }

  clientWs.on('message', (raw) => {
    if (!session || closed) return;
    let payload;
    try {
      payload = JSON.parse(raw.toString('utf8'));
    } catch {
      return;
    }
    if (payload && payload.type === 'stop') {
      closed = true;
      closeUpstream();
      if (clientWs.readyState === 1) clientWs.close(1000, 'stopped');
      return;
    }
    if (payload && typeof payload.audio === 'string' && payload.audio.length > 0 && payload.audio.length <= MAX_PCM_MSG_BYTES) {
      try {
        session.sendRealtimeInput({
          audio: { data: payload.audio, mimeType: 'audio/pcm;rate=16000' },
        });
      } catch (err) {
        sendJson({ error: (err && err.message) || 'Erreur d’envoi audio.' });
      }
    }
  });
});

server.listen(PORT, HOST, () => {
  console.log(`VoxAI listening on http://${HOST}:${PORT}`);
});

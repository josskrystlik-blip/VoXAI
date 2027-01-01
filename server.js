const express = require('express');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const ROOT = __dirname;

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

app.disable('x-powered-by');

app.use((req, res, next) => {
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

  const disableCloud = ['1', 'true', 'yes', 'oui'].includes(
    String(process.env.VOXAI_DISABLE_CLOUD || 'false').toLowerCase()
  );

  res.setHeader('Cache-Control', 'no-store');
  res.json({ config, policy: { disable_cloud: disableCloud } });
});

app.get('/confluence-proxy.json', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ enabled: false });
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

app.listen(PORT, HOST, () => {
  console.log(`VoxAI listening on http://${HOST}:${PORT}`);
});

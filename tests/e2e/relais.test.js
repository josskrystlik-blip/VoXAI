/**
 * VoxAI — tests du relais Gemini Live (server.js) : le vrai serveur est lancé, Gemini est simulé.
 *   - fermé sans code d'accès, avec un code trop court ou en mode « sans cloud » ;
 *   - aucune connexion à Gemini sans le bon code ; origine étrangère refusée ;
 *   - sessions simultanées, débit et durée de connexion sans code limités ;
 *   - dans l'application : saisie du code, refus signalé, code absent des URL.
 *
 * Lancement : node tests/e2e/relais.test.js
 */
'use strict';

const { spawn } = require('child_process');
const net = require('net');
const path = require('path');
const WebSocket = require('ws');
const { ROOT, createRunner, assert, launchBrowser, openApp } = require('./lib');

const CODE = 'code-de-test-pour-le-relais';
const AUDIO_MSG = JSON.stringify({ audio: Buffer.alloc(3200).toString('base64') });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const servers = [];

const freePort = () => new Promise(resolve => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

async function relay(env = {}) {
  const port = await freePort();
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(VOXAI_|GEMINI_)/.test(k)));
  const proc = spawn(process.execPath, ['-r', path.join(__dirname, 'fixtures', 'faux-gemini-live.js'), 'server.js'],
    { cwd: ROOT, env: { ...clean, PORT: String(port), GEMINI_API_KEY: 'cle-test', ...env } });
  servers.push(proc);
  const r = { base: `http://127.0.0.1:${port}/`, url: `ws://127.0.0.1:${port}/live-gemini`, out: '', stop: () => proc.kill() };
  proc.stdout.on('data', d => { r.out += d; });
  proc.stderr.on('data', d => { r.out += d; });
  for (let i = 0; !/listening/.test(r.out); i++) { if (i > 100) throw new Error(`serveur non démarré : ${r.out}`); await sleep(50); }
  r.connects = () => (r.out.match(/GEMINI_CONNECT/g) || []).length;
  r.status = () => fetch(`${r.base}live-gemini/status`).then(x => x.json());
  return r;
}

/** Ouvre une connexion ; first : premier message (null : aucun). */
async function client(r, first, options = {}) {
  const ws = new WebSocket(r.url, options);
  const c = { ws, msgs: [], closed: null };
  ws.on('message', d => c.msgs.push(JSON.parse(d)));
  ws.on('close', code => { c.closed = code; });
  ws.on('error', err => { c.error = err.message; });
  ws.on('open', () => { if (first) ws.send(JSON.stringify(first)); });
  c.until = async (cond, what, ms = 4000) => {
    const end = Date.now() + ms;
    while (!cond()) { if (Date.now() > end) throw new Error(`délai dépassé : ${what} ${JSON.stringify(c.msgs)}`); await sleep(20); }
  };
  return c;
}
const auth = (code = CODE) => ({ type: 'auth', code });

(async () => {
  const t = createRunner('Tests du relais Gemini Live (server.js)');

  await t.scenario('Fermé sans code d’accès, avec un code trop court ou en mode sans cloud', async () => {
    for (const [env, reason] of [[{}, 'no_access_code'], [{ VOXAI_LIVE_ACCESS_CODE: 'court' }, 'no_access_code'], [{ VOXAI_LIVE_ACCESS_CODE: CODE, VOXAI_DISABLE_CLOUD: 'true' }, 'cloud_disabled'], [{ VOXAI_LIVE_ACCESS_CODE: CODE, GEMINI_API_KEY: '' }, 'no_server_key']]) {
      const r = await relay(env);
      const s = await r.status();
      assert(s.available === false && s.reason === reason, `état : ${JSON.stringify(s)}`);
      const c = await client(r, auth(env.VOXAI_LIVE_ACCESS_CODE || ''));
      await c.until(() => c.closed !== null, 'fermeture');
      assert(r.connects() === 0 && !c.msgs.some(m => m.ready), `relais ouvert : ${reason}`);
      r.stop();
    }
  });

  await t.scenario('Code exigé avant toute connexion à Gemini ; origine étrangère refusée', async () => {
    const r = await relay({ VOXAI_LIVE_ACCESS_CODE: CODE });
    const s = await r.status();
    assert(s.available === true && s.requires_code === true && !JSON.stringify(s).includes(CODE), `état : ${JSON.stringify(s)}`);
    for (const first of [auth('mauvais-code-mais-assez-long'), { type: 'auth' }, { type: 'auth', code: { a: 1 } }, JSON.parse(AUDIO_MSG)]) {
      const c = await client(r, first);
      await c.until(() => c.closed !== null, 'refus');
      assert(c.closed === 1008 && !c.msgs.some(m => m.ready), `réponse : ${c.closed} ${JSON.stringify(c.msgs)}`);
    }
    const foreign = await client(r, auth(), { origin: 'https://ailleurs.test' });
    await foreign.until(() => foreign.error, 'origine refusée');
    const silent = await client(r, null);
    await silent.until(() => silent.closed !== null, 'connexion muette fermée', 8000);
    assert(r.connects() === 0, 'Gemini contacté sans code valide');
    const ok = await client(r, auth());
    await ok.until(() => ok.msgs.some(m => m.ready), 'session ouverte');
    ok.ws.send(AUDIO_MSG);
    await ok.until(() => ok.msgs.some(m => m.transcript === 'Bonjour du relais'), 'transcription');
    ok.ws.close();
    r.stop();
  });

  await t.scenario('Sessions simultanées et débit limités ; place libérée à la fermeture', async () => {
    const r = await relay({ VOXAI_LIVE_ACCESS_CODE: CODE, VOXAI_LIVE_MAX_SESSIONS: '1' });
    const a = await client(r, auth());
    await a.until(() => a.msgs.some(m => m.ready), 'première session');
    const b = await client(r, auth());
    await b.until(() => b.closed !== null, 'seconde session refusée');
    assert(b.msgs[0].code === 'busy' && r.connects() === 1, `réponse : ${JSON.stringify(b.msgs)}`);
    const big = JSON.stringify({ audio: 'A'.repeat(400 * 1024) });
    for (let i = 0; i < 6; i++) a.ws.send(big);
    await a.until(() => a.closed !== null, 'débit excessif coupé');
    assert(a.msgs.some(m => m.code === 'rate_limit') && /GEMINI_CLOSE/.test(r.out), 'session Gemini non fermée');
    const c = await client(r, auth());
    await c.until(() => c.msgs.some(m => m.ready), 'place libérée');
    c.ws.close();
    r.stop();
  });

  const browser = await launchBrowser();
  await t.scenario('Application : code demandé, refus signalé, puis transcription ; code absent des URL', async () => {
    const r = await relay({ VOXAI_LIVE_ACCESS_CODE: CODE });
    const { context, page } = await openApp(browser, r.base, { config: { provider: 'gemini', gemini_api_key: 'cle-test' }, speech: true });
    const sockets = [];
    page.on('websocket', ws => sockets.push(ws.url()));
    assert(await page.inputValue('#liveEngineSelect') === 'browser' && await page.isHidden('#liveCodeInput'), 'sans code, le moteur du navigateur est proposé');
    await page.selectOption('#liveEngineSelect', 'gemini-live');
    await page.waitForSelector('#liveCodeInput:not(.hidden)');
    await page.click('#liveToggleLabel');
    await page.click('#mainRecordBtn');
    const status = (re) => page.waitForFunction(s => new RegExp(s).test(document.querySelector('#liveStatus').textContent), re, { timeout: 8000 });
    await status('Saisissez le code');
    assert(sockets.length === 0, 'connexion sans code');
    const enter = async (code) => { await page.fill('#liveCodeInput', code); await page.dispatchEvent('#liveCodeInput', 'change'); };
    await enter('mauvais-code-mais-assez-long');
    await status('refusé');
    assert(r.connects() === 0, 'Gemini contacté avec un mauvais code');
    await enter(CODE);
    await status('En écoute');
    await page.waitForFunction(() => /Bonjour du relais/.test(document.querySelector('#liveBox').textContent), null, { timeout: 8000 });
    assert(sockets.length === 2 && !sockets.some(u => u.includes('code')), `URL : ${sockets}`);
    assert(page.jsErrors.length === 0, `erreurs : ${page.jsErrors}`);
    await context.close();
    r.stop();
  });

  await browser.close();
  servers.forEach(p => p.kill());
  t.finish();
})().catch(err => { console.error(err); servers.forEach(p => p.kill()); process.exit(1); });

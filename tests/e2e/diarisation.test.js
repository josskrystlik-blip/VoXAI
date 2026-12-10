/**
 * VoxAI — tests de bout en bout : séparation des voix en mode sur site.
 *   - le serveur Whisper renvoie un champ « speaker » : VoxAI le reprend ;
 *   - sinon, un service de séparation des voix (POST /diarize, GET /health) fournit les tours de parole,
 *     fusionnés avec les segments Whisper par horodatage ;
 *   - service en panne ou désactivé : l'analyse continue sans séparation des voix ;
 *   - plusieurs pistes, renommage des orateurs, bouton de test des Paramètres, réglages Docker.
 *
 * Whisper, service de séparation des voix et LLM de l'entreprise simulés, aucun accès Internet.
 * Lancement : node tests/e2e/diarisation.test.js
 */
'use strict';

const fs = require('fs');
const { AUDIO, CORS, startServer, createRunner, assert, launchBrowser, openApp, importAudio } = require('./lib');

const wav = fs.readFileSync(AUDIO);
const track = (name) => ({ name, mimeType: 'audio/wav', buffer: wav });
const SERVICE_URL = 'http://voix.corp.test:8010';
const ON_PREM = { provider: 'local', local_llm_url: 'https://llm.corp.test/v1', local_llm_model: 'gpt-oss-120b', on_prem_stt_url: 'https://whisper.corp.test/v1' };
const WITH_SERVICE = { ...ON_PREM, diarization_enabled: true, diarization_url: SERVICE_URL };

/** Serveur Whisper simulé : une réponse verbose_json par piste (dans l'ordre des requêtes). */
function whisper(perTrack) {
  const w = { calls: 0, perTrack };
  w.handler = async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const segments = w.perTrack[Math.min(w.calls, w.perTrack.length - 1)];
    w.calls++;
    return route.fulfill({ headers: CORS, contentType: 'application/json', body: JSON.stringify({ text: segments.map(s => s.text).join(' '), segments }) });
  };
  return w;
}

/** Service de séparation des voix simulé : journalise les appels et le champ max_speakers. */
function service(turns, { health = true } = {}) {
  const s = { turns, diarize: [], health: 0, down: false, status: 200 };
  s.handler = async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (s.down) return route.abort('failed');
    const url = new URL(req.url());
    if (url.pathname === '/health') {
      s.health++;
      return health ? route.fulfill({ headers: CORS, contentType: 'application/json', body: '{"status":"ok","engine":"moteur-test"}' }) : route.fulfill({ status: 404, headers: CORS, body: '' });
    }
    const raw = (req.postDataBuffer() || Buffer.alloc(0)).toString('latin1');
    const max = (raw.match(/name="max_speakers"\r\n\r\n(\d+)/) || [])[1] || null;
    s.diarize.push({ method: req.method(), path: url.pathname, hasFile: /name="file"/.test(raw), maxSpeakers: max });
    if (s.status !== 200) return route.fulfill({ status: s.status, headers: CORS, body: 'erreur' });
    return route.fulfill({ headers: CORS, contentType: 'application/json', body: JSON.stringify({ turns: s.turns }) });
  };
  return s;
}

/** LLM de l'entreprise simulé : enregistre les demandes de synthèse. */
function llm() {
  const l = { prompts: [] };
  l.handler = async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const body = JSON.parse(req.postData() || '{}');
    l.prompts.push(body.messages.map(m => m.content).join('\n'));
    const content = JSON.stringify({ title: 'Réunion à voix séparées', summary: { executive: 'Budget validé.', executive_refs: [1], decisions: [], key_points: [], tags: [], action_items: [] } });
    return route.fulfill({ headers: CORS, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }) });
  };
  return l;
}

const view = (rec) => rec.transcription.map(s => [s.file_index, s.timestamp, s.speaker, s.text]);
const detailOf = (page, id) => page.evaluate(i => (window.VoxProgress[i].steps.find(x => x.id === 'track0') || {}).detail || '', id);

(async () => {
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await launchBrowser();
  const t = createRunner('Tests de bout en bout : séparation des voix sur site');

  await t.scenario('Whisper renvoie « speaker » : repris automatiquement, passages coupés à chaque changement de voix', async () => {
    const w = whisper([[
      { start: 0, end: 3, text: 'Bonjour à tous.', speaker: 'SPEAKER_00' },
      { start: 3, end: 6, text: 'Merci d’être là.', speaker: 'SPEAKER_00' },
      { start: 6, end: 10, text: 'Le budget est validé ?', speaker: 'SPEAKER_01' },
      { start: 10, end: 14, text: 'Oui, validé.', speaker: 'SPEAKER_00' }
    ]]);
    const sv = service([]);
    const l = llm();
    // Service configuré mais désactivé : il n'est pas appelé, la voix vient de Whisper
    const { context, page } = await openApp(browser, base, { config: { ...ON_PREM, diarization_enabled: false, diarization_url: SERVICE_URL }, servers: { 'whisper.corp.test': w.handler, 'voix.corp.test': sv.handler, 'llm.corp.test': l.handler } });
    const rec = await importAudio(page, [track('reunion.wav')]);
    assert(rec.status === 'completed', `statut : ${rec.status} ${rec.error_message || ''}`);
    assert(JSON.stringify(view(rec)) === JSON.stringify([
      [1, '00:00', 'Orateur 1', 'Bonjour à tous. Merci d’être là.'],
      [1, '00:06', 'Orateur 2', 'Le budget est validé ?'],
      [1, '00:10', 'Orateur 1', 'Oui, validé.']
    ]), `passages : ${JSON.stringify(view(rec))}`);
    assert(sv.diarize.length === 0, 'service appelé alors qu’il est désactivé');
    assert(l.prompts[0].includes('Orateur 2: Le budget est validé ?'), 'voix absentes du texte envoyé à la synthèse');
    assert(/3 passages · 2 orateurs/.test(await detailOf(page, rec.id)), `avancement : ${await detailOf(page, rec.id)}`);
    assert(page.jsErrors.length === 0, `erreurs : ${page.jsErrors}`);
    await context.close();
  });

  await t.scenario('Service de séparation des voix : fusion par horodatage, indication du nombre de voix', async () => {
    const w = whisper([[
      { start: 0, end: 4, text: 'Bonjour.' },
      { start: 4, end: 8, text: 'Salut, ça va ?' },
      { start: 9, end: 12, text: 'Oui.' },
      { start: 20, end: 22, text: 'Fin.' }
    ]]);
    const sv = service([
      { start: 0, end: 4.2, speaker: 'SPEAKER_00' },
      { start: 4.2, end: 9.5, speaker: 'SPEAKER_01' },
      { start: 9.5, end: 14, speaker: 'SPEAKER_00' },
      { start: 25, end: 30, speaker: 'SPEAKER_02' }
    ]);
    const { context, page } = await openApp(browser, base, { config: WITH_SERVICE, servers: { 'whisper.corp.test': w.handler, 'voix.corp.test': sv.handler, 'llm.corp.test': llm().handler } });
    // Série de 3 participants : le service reçoit « au plus 4 voix »
    const series = await page.evaluate(() => fetch('/api/series', { method: 'POST', body: JSON.stringify({ name: 'Point Alpha', participants: [{ name: 'Alice' }, { name: 'Bob' }, { name: 'Chloé' }] }) }).then(r => r.json()));
    await page.evaluate(id => { localStorage.setItem('voxai_last_series', id); return VoxSeries.reload(); }, series.id);
    await page.selectOption('#seriesSelect', series.id);
    const rec = await importAudio(page, [track('reunion.wav')]);
    assert(rec.status === 'completed', `statut : ${rec.status} ${rec.error_message || ''}`);
    assert(JSON.stringify(view(rec)) === JSON.stringify([
      [1, '00:00', 'Orateur 1', 'Bonjour.'],
      [1, '00:04', 'Orateur 2', 'Salut, ça va ?'],
      [1, '00:09', 'Orateur 1', 'Oui.'],   // à cheval sur deux tours : le plus long l'emporte
      [1, '00:20', 'Orateur 3', 'Fin.']     // dans un silence : tour le plus proche
    ]), `passages : ${JSON.stringify(view(rec))}`);
    assert(sv.diarize.length === 1 && sv.diarize[0].method === 'POST' && sv.diarize[0].path === '/diarize' && sv.diarize[0].hasFile, `appels du service : ${JSON.stringify(sv.diarize)}`);
    assert(sv.diarize[0].maxSpeakers === '4', `max_speakers : ${sv.diarize[0].maxSpeakers}`);
    assert(w.calls === 1, 'Whisper non appelé une fois');
    assert(/4 passages · 3 orateurs/.test(await detailOf(page, rec.id)), `avancement : ${await detailOf(page, rec.id)}`);
    // Hors série : aucune indication de nombre de voix
    await page.click('#newRecordBtn');
    await page.selectOption('#seriesSelect', '');
    await importAudio(page, [track('hors-serie.wav')]);
    assert(sv.diarize.length === 2 && sv.diarize[1].maxSpeakers === null, `hors série : ${JSON.stringify(sv.diarize[1])}`);
    await context.close();
  });

  await t.scenario('Service injoignable, en erreur ou sans réponse exploitable : l’analyse continue sans séparation', async () => {
    const segs = [{ start: 0, end: 4, text: 'Bonjour.' }, { start: 4, end: 8, text: 'Salut.' }];
    const sv = service([]);
    sv.down = true;
    const { context, page } = await openApp(browser, base, { config: WITH_SERVICE, servers: { 'whisper.corp.test': whisper([segs]).handler, 'voix.corp.test': sv.handler, 'llm.corp.test': llm().handler } });
    let rec = await importAudio(page, [track('a.wav')]);
    assert(rec.status === 'completed', `injoignable : ${rec.status} ${rec.error_message || ''}`);
    assert(JSON.stringify(view(rec)) === JSON.stringify([[1, '00:00', 'Orateur (Piste 1)', 'Bonjour. Salut.']]), `passages : ${JSON.stringify(view(rec))}`);
    assert(/séparation des voix indisponible/.test(await detailOf(page, rec.id)), `avertissement : ${await detailOf(page, rec.id)}`);
    // Erreur HTTP du service
    sv.down = false; sv.status = 500;
    await page.click('#newRecordBtn');
    rec = await importAudio(page, [track('b.wav')]);
    assert(rec.status === 'completed' && rec.transcription[0].speaker === 'Orateur (Piste 1)', `erreur 500 : ${rec.status}`);
    assert(/séparation des voix indisponible/.test(await detailOf(page, rec.id)), 'avertissement absent après une erreur HTTP');
    // Service qui répond sans tours exploitables : pas de voix inventées
    sv.status = 200; sv.turns = [{ start: 5, end: 2, speaker: 'X' }, { start: 'a', end: 3, speaker: 'Y' }, { start: 0, end: 4, speaker: '' }];
    await page.click('#newRecordBtn');
    rec = await importAudio(page, [track('c.wav')]);
    assert(rec.status === 'completed' && rec.transcription[0].speaker === 'Orateur (Piste 1)', `tours invalides : ${JSON.stringify(view(rec))}`);
    await context.close();
  });

  await t.scenario('Plusieurs pistes : voix numérotées par piste, jamais enregistrées comme alias d’un participant', async () => {
    const w = whisper([
      [{ start: 0, end: 4, text: 'Bonjour.', speaker: 'A' }, { start: 4, end: 8, text: 'Salut.', speaker: 'B' }],
      [{ start: 0, end: 5, text: 'Ici la visio.', speaker: 'B' }, { start: 5, end: 9, text: 'Merci.', speaker: 'A' }]
    ]);
    const { context, page } = await openApp(browser, base, { config: ON_PREM, servers: { 'whisper.corp.test': w.handler, 'llm.corp.test': llm().handler } });
    const series = await page.evaluate(() => fetch('/api/series', { method: 'POST', body: JSON.stringify({ name: 'Point Beta', participants: [{ name: 'Alice' }] }) }).then(r => r.json()));
    await page.evaluate(id => { localStorage.setItem('voxai_last_series', id); return VoxSeries.reload(); }, series.id);
    await page.selectOption('#seriesSelect', series.id);
    const rec = await importAudio(page, [track('salle.wav'), track('visio.wav')]);
    assert(rec.status === 'completed', `statut : ${rec.status} ${rec.error_message || ''}`);
    assert(JSON.stringify(view(rec)) === JSON.stringify([
      [1, '00:00', 'Orateur 1 (Piste 1)', 'Bonjour.'],
      [1, '00:04', 'Orateur 2 (Piste 1)', 'Salut.'],
      [2, '00:00', 'Orateur 1 (Piste 2)', 'Ici la visio.'],   // « B » est la 1re voix de cette piste
      [2, '00:05', 'Orateur 2 (Piste 2)', 'Merci.']
    ]), `passages : ${JSON.stringify(view(rec))}`);
    // Renommer une voix : le vrai nom rejoint la série, l'étiquette automatique n'est pas gardée comme alias
    const out = await page.evaluate(id => fetch(`/api/recordings/${id}/speakers`, { method: 'POST', body: JSON.stringify({ from: 'Orateur 2 (Piste 2)', to: 'Alice' }) }).then(r => r.json()), rec.id);
    assert(out.success, 'renommage refusé');
    const saved = (await page.evaluate(() => fetch('/api/series').then(r => r.json())))[0];
    const alice = saved.participants.find(p => p.name === 'Alice');
    assert(alice && alice.aliases.length === 0, `alias enregistrés : ${JSON.stringify(alice && alice.aliases)}`);
    await context.close();
  });

  await t.scenario('Bouton de test : service joignable, Whisper avec ou sans « speaker », aucun enregistrement', async () => {
    const w = whisper([[{ start: 0, end: 4, text: 'Bonjour.' }]]);
    const sv = service([]);
    const { context, page } = await openApp(browser, base, { config: ON_PREM, servers: { 'whisper.corp.test': w.handler, 'voix.corp.test': sv.handler, 'llm.corp.test': llm().handler } });
    const test = async () => {
      await page.click('#diarizationTestBtn');
      await page.waitForFunction(() => !/en cours/.test(document.querySelector('#diarizationTestStatus').textContent) && document.querySelector('#diarizationTestStatus').textContent.trim());
      return page.textContent('#diarizationTestStatus');
    };
    await page.evaluate(() => openSettingsModal());
    assert(await page.isVisible('#diarizationTestBtn') && await page.isHidden('#diarizationFields'), 'bloc « Séparer les voix » non affiché');
    // Aucun enregistrement : le test de Whisper n'a pas de parole à utiliser
    assert(/Aucun enregistrement pour tester/.test(await test()), 'message « aucun enregistrement » absent');
    await page.evaluate(() => closeSettingsModal());
    await importAudio(page, [track('reunion.wav')]);
    await page.evaluate(() => openSettingsModal());
    // Whisper sans « speaker », pas de service : il faut en renseigner un
    let msg = await test();
    assert(/Whisper ne renvoie pas les voix : renseignez un service/.test(msg), `sans service : ${msg}`);
    // Whisper avec « speaker »
    w.perTrack = [[{ start: 0, end: 4, text: 'Bonjour.', speaker: 'SPEAKER_00' }]];
    msg = await test();
    assert(/renvoie déjà les voix : rien d’autre à installer/.test(msg), `avec speaker : ${msg}`);
    // Service renseigné et joignable
    w.perTrack = [[{ start: 0, end: 4, text: 'Bonjour.' }]];
    await page.check('#diarizationEnabled');
    assert(await page.isVisible('#diarizationFields'), 'champ de l’adresse non affiché');
    await page.fill('#diarizationUrl', SERVICE_URL);
    msg = await test();
    assert(/Service de séparation des voix joignable \(moteur-test\)/.test(msg) && /le service ci-dessus s’en charge/.test(msg), `service joignable : ${msg}`);
    assert(sv.health === 1 && sv.diarize.length === 0, 'le test ne doit appeler que /health');
    // Service injoignable
    sv.down = true;
    msg = await test();
    assert(/Service injoignable/.test(msg), `service en panne : ${msg}`);
    // Enregistrement des réglages
    sv.down = false;
    await page.evaluate(() => saveSettings());
    await page.waitForTimeout(300);
    const cfg = await page.evaluate(() => fetch('/api/config').then(r => r.json()));
    assert(cfg.diarization_enabled === true && cfg.diarization_url === SERVICE_URL, `réglages : ${cfg.diarization_enabled} ${cfg.diarization_url}`);
    assert(page.jsErrors.length === 0, `erreurs : ${page.jsErrors}`);
    await context.close();
  });

  await t.scenario('Réglages de l’administrateur (Docker) : service imposé par défaut, même en mode « sans cloud »', async () => {
    const w = whisper([[{ start: 0, end: 4, text: 'Bonjour.' }, { start: 4, end: 8, text: 'Salut.' }]]);
    const sv = service([{ start: 0, end: 4, speaker: 'A' }, { start: 4, end: 8, speaker: 'B' }]);
    const defaults = {
      config: { local_llm_url: 'https://llm.corp.test/v1', local_llm_model: 'gpt-oss-120b', on_prem_stt_url: 'https://whisper.corp.test/v1', diarization_url: SERVICE_URL, diarization_enabled: 'true' },
      policy: { disable_cloud: true }
    };
    const { context, page } = await openApp(browser, base, { defaults, servers: { 'whisper.corp.test': w.handler, 'voix.corp.test': sv.handler, 'llm.corp.test': llm().handler } });
    const cfg = await page.evaluate(() => state.config);
    assert(cfg.diarization_url === SERVICE_URL && /^true$/i.test(String(cfg.diarization_enabled)), `réglages : ${JSON.stringify([cfg.diarization_url, cfg.diarization_enabled])}`);
    const rec = await importAudio(page, [track('reunion.wav')]);
    assert(rec.status === 'completed' && JSON.stringify(rec.transcription.map(s => s.speaker)) === '["Orateur 1","Orateur 2"]', `voix : ${JSON.stringify(view(rec))}`);
    // Bilan de confidentialité : le service apparaît, et reste sur site
    await page.evaluate(() => openSettingsModal());
    const flows = await page.innerText('#dataFlowList');
    assert(/séparation des voix/.test(flows) && /voix\.corp\.test:8010/.test(flows) && /100 % sur site/.test(flows), `flux de données : ${flows.replace(/\n/g, ' | ')}`);
    assert(page.jsErrors.length === 0, `erreurs : ${page.jsErrors}`);
    await context.close();
  });

  await browser.close();
  server.close();
  t.finish();
})().catch(err => { console.error(err); process.exit(1); });

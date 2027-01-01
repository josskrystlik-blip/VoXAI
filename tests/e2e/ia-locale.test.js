/**
 * VoxAI — tests de bout en bout : modèles d'IA sur l'appareil (lot 1 : gestionnaire et banc d'essai).
 *   - le vrai moteur (Transformers.js + ONNX Runtime Web de vendor/ai) démarre sous la CSP, sans aucun CDN ;
 *   - un modèle minuscule (tests/e2e/fixtures/tiny-embed) est téléchargé depuis un serveur de modèles
 *     simulé, conservé dans le navigateur, essayé, puis réutilisé sans réseau et supprimé ;
 *   - un dossier de modèle importé fonctionne sans aucune requête réseau ;
 *   - ajout d'un modèle (validation) et choix des modèles enregistrés dans les Paramètres.
 * La vitesse et la qualité des vrais modèles ne sont pas testables ici (pas de GPU ni de téléchargement).
 *
 * Lancement : node tests/e2e/ia-locale.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { startServer, createRunner, assert, launchBrowser, openApp, getConfig, importAudio, gemini, llmServer, whisperServer } = require('./lib');

const FIXTURE = path.join(__dirname, 'fixtures', 'tiny-embed');
const HOST = 'https://models.example.test/';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const STT_KEY = 'stt:onnx-community/whisper-base@https://huggingface.co/';
const SEGMENTS = [{ start: 0, end: 4, text: 'Bonjour à tous, on valide le budget de cent vingt mille euros.' }, { start: 4.5, end: 9, text: 'Bob envoie le devis avant vendredi.' }];
const LLM_KEY = 'llm:onnx-community/Qwen2.5-0.5B-Instruct@https://huggingface.co/';
const DEVICE_CFG = { provider: 'local', local_llm_url: 'https://llm.corp.test/v1', local_llm_model: 'gpt-oss-120b', on_prem_stt_url: 'https://whisper.corp.test/v1', ondevice_stt_model: STT_KEY, ondevice_stt_use: true, ondevice_llm_model: LLM_KEY, ondevice_llm_use: true };
const DEVICE_JSON = { title: 'Réunion budget', language: 'fr', summary: { executive: 'Budget validé sur l’appareil.', key_points: [{ text: 'Budget de 120 k€', refs: [1] }], decisions: [{ text: 'Lancer en janvier', refs: [1] }], action_items: [{ task: 'Envoyer le devis', assignee: 'Bob', deadline: 'À définir', status: 'todo', refs: [2] }], tags: ['budget'] } };
const TINY = { id: 'tiny-embed', kind: 'stt', task: 'feature-extraction', host: HOST, label: 'Mini modèle', source: 'url' };

/** Serveur de modèles simulé : sert tests/e2e/fixtures/<modèle>/… selon l'adresse « /<modèle>/resolve/main/<fichier> ». */
async function modelHost(context, log) {
  await context.route(`${HOST}**`, async (route) => {
    const url = new URL(route.request().url());
    log.push(url.pathname);
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const m = url.pathname.match(/^\/tiny-embed\/resolve\/[^/]+\/(.+)$/);
    const file = m && path.join(FIXTURE, m[1]);
    if (!file || !fs.existsSync(file)) return route.fulfill({ status: 404, headers: CORS, body: 'not found' });
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/octet-stream' }, body: fs.readFileSync(file) });
  });
}

/** Bloque toute requête vers un autre hôte que l'application et le serveur de modèles simulé (aucun CDN). */
function watchOutside(context, base) {
  const outside = [];
  // Diagnostic (utile en CI) : requêtes en échec ou refusées
  context.on('requestfailed', (req) => console.log(`      [réseau] échec ${req.url().slice(0, 140)} : ${req.failure() && req.failure().errorText}`));
  context.on('response', (res) => { if (res.status() >= 400) console.log(`      [réseau] ${res.status()} ${res.url().slice(0, 140)}`); });
  context.on('request', (req) => {
    const u = req.url();
    if (u.startsWith(base) || u.startsWith(HOST) || u.startsWith('data:') || u.startsWith('blob:')) return;
    outside.push(u);
  });
  return outside;
}

const openSettings = async (page) => { await page.waitForFunction(() => typeof state !== 'undefined' && state.config); await page.evaluate(() => openSettingsModal()); await page.waitForSelector('#onDeviceSettings'); await page.waitForFunction(() => document.querySelectorAll('#odList li').length > 0); };
const row = (page, label) => page.locator('#odList li', { hasText: label });
const text = (page, id) => page.evaluate((i) => document.getElementById(i).textContent, id);

(async () => {
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await launchBrowser();
  const t = createRunner('Tests de bout en bout : modèles d’IA sur l’appareil');

  await t.scenario('Paramètres : section des modèles, catalogue, état de WebGPU, aucune requête externe', async () => {
    const { context, page } = await openApp(browser, base, {});
    const outside = watchOutside(context, base);
    await openSettings(page);
    const list = await text(page, 'odList');
    assert(/Whisper tiny/.test(list) && /Qwen 2\.5/.test(list) && /Gemma 3/.test(list), `catalogue : ${list.slice(0, 200)}`);
    assert(/WebGPU/.test(await text(page, 'odSupport')), `état WebGPU absent : ${await text(page, 'odSupport')}`);
    assert(/non installé/.test(list), 'état « non installé » absent');
    assert(!outside.length, `requêtes externes : ${outside}`);
    assert(page.jsErrors.length === 0, `erreurs : ${page.jsErrors}`);
    await context.close();
  });

  await t.scenario('Modèle téléchargé depuis un serveur de modèles : essai avec le vrai moteur, conservation, réutilisation sans réseau, suppression', async () => {
    const log = [];
    const { context, page } = await openApp(browser, base, { config: { ondevice_models: [TINY] } });
    await modelHost(context, log);
    const outside = watchOutside(context, base);
    await openSettings(page);
    // Téléchargement
    await row(page, 'Mini modèle').getByRole('button', { name: '⬇️' }).click();
    await page.waitForFunction(() => /installé \(/.test(document.getElementById('odList').textContent), null, { timeout: 60000 });
    assert(log.some(p => p === '/tiny-embed/resolve/main/config.json') && log.some(p => /\/onnx\/model(_quantized)?\.onnx$/.test(p)), `fichiers demandés : ${log}`);
    const cached = await page.evaluate(async () => (await (await caches.open('voxai-models')).keys()).map(r => r.url));
    assert(cached.some(u => /\/tiny-embed\/resolve\/main\/onnx\/model(_quantized)?\.onnx$/.test(u)), `cache : ${cached}`);
    // Essai : vrai moteur WebAssembly sous la CSP
    await row(page, 'Mini modèle').getByRole('button', { name: /Tester/ }).click();
    await page.waitForFunction(() => /vecteur de|Échec/.test(document.getElementById('odResult').textContent), null, { timeout: 60000 });
    const result = await text(page, 'odResult');
    assert(/vecteur de 1×4/.test(result) && /processeur \(WebAssembly\)|carte graphique/.test(result), `résultat de l'essai : ${result}`);
    // Réutilisation sans réseau (serveur de modèles injoignable) et après rechargement
    await context.unroute(`${HOST}**`);
    await context.route(`${HOST}**`, route => route.abort('failed'));
    await page.reload();
    await page.waitForSelector('#openSettingsBtn');
    await openSettings(page);
    await row(page, 'Mini modèle').getByRole('button', { name: /Tester/ }).click();
    await page.waitForFunction(() => /vecteur de|Échec/.test(document.getElementById('odResult').textContent), null, { timeout: 60000 });
    assert(/vecteur de 1×4/.test(await text(page, 'odResult')), `essai hors ligne : ${await text(page, 'odResult')}`);
    // Suppression
    await row(page, 'Mini modèle').getByRole('button', { name: '🗑️' }).click();
    await page.waitForFunction(() => /non installé/.test([...document.querySelectorAll('#odList li')].find(li => /Mini modèle/.test(li.textContent)).textContent));
    assert(!(await page.evaluate(async () => (await (await caches.open('voxai-models')).keys()).some(r => r.url.includes('tiny-embed')))), 'fichiers du modèle encore en cache');
    assert(!outside.length, `requêtes externes (CDN…) : ${outside}`);
    assert(page.jsErrors.length === 0, `erreurs : ${page.jsErrors}`);
    await context.close();
  });

  await t.scenario('Modèle importé depuis un dossier : fonctionne sans aucune requête réseau ; retrait de la liste', async () => {
    const { context, page } = await openApp(browser, base, {});
    const outside = watchOutside(context, base);
    await openSettings(page);
    await page.locator('#onDeviceSettings details summary').click();
    await page.fill('#odAddId', 'mini-importe');
    await page.setInputFiles('#odImportInput', FIXTURE);
    await page.waitForFunction(() => /importé/.test(document.getElementById('odResult').textContent));
    await page.waitForFunction(() => /mini-importe[\s\S]*installé \(/.test(document.getElementById('odList').textContent));
    assert(/mini-importe/.test(await text(page, 'odList')) && /installé \(/.test(await text(page, 'odList')), `liste : ${await text(page, 'odList')}`);
    const cfg = await getConfig(page);
    assert(cfg.ondevice_models.length === 1 && cfg.ondevice_models[0].source === 'file', 'modèle importé non enregistré');
    // Le modèle importé est de type « transcription » : essai avec une tâche explicite
    await page.evaluate(async () => { const m = VoxLocalAI.models().find(x => x.source === 'file'); const r = await VoxLocalAI.test({ ...m, task: 'feature-extraction' }); window.__r = r.output; });
    assert(/vecteur de 1×4/.test(await page.evaluate(() => window.__r)), 'essai du modèle importé');
    assert(!outside.length, `requêtes externes : ${outside}`);
    await row(page, 'mini-importe').getByRole('button', { name: '✖' }).click();
    await page.waitForFunction(() => !/mini-importe/.test(document.getElementById('odList').textContent));
    assert((await getConfig(page)).ondevice_models.length === 0, 'modèle non retiré');
    assert(page.jsErrors.length === 0, `erreurs : ${page.jsErrors}`);
    await context.close();
  });

  await t.scenario('Ajout d’un modèle : validation, enregistrement ; choix des modèles conservé', async () => {
    const { context, page } = await openApp(browser, base, {});
    await openSettings(page);
    await page.locator('#onDeviceSettings details summary').click();
    for (const [id, host, err] of [['../etc/passwd', '', /identifiant invalide/], ['org/modele', 'ftp://x.test/', /adresse invalide/], ['org/modele', 'https://user:pw@x.test/', /adresse invalide/]]) {
      await page.fill('#odAddId', id); await page.fill('#odAddHost', host);
      await page.click('#odAddBtn');
      assert(err.test(await text(page, 'odResult')), `« ${id} » « ${host} » accepté : ${await text(page, 'odResult')}`);
    }
    await page.fill('#odAddId', 'org/mon-modele'); await page.fill('#odAddHost', 'https://modeles.entreprise.test/hub');
    await page.click('#odAddBtn');
    await page.waitForFunction(() => /org\/mon-modele/.test(document.getElementById('odList').textContent));
    const added = (await getConfig(page)).ondevice_models[0];
    assert(added.id === 'org/mon-modele' && added.host === 'https://modeles.entreprise.test/hub/' && added.source === 'url', `modèle ajouté : ${JSON.stringify(added)}`);
    // Choix pour chaque étape, enregistré avec les Paramètres
    const sttKey = await page.evaluate(() => VoxLocalAI.key(VoxLocalAI.models().find(m => /whisper-base/.test(m.id))));
    await page.selectOption('#odSttSelect', sttKey);
    await page.check('#odSttUse');
    await page.click('#saveSettingsBtn');
    await page.waitForSelector('#settingsModal', { state: 'hidden' });
    assert((await getConfig(page)).ondevice_stt_model === sttKey, 'choix de transcription non enregistré');
    assert(/^(1|true)$/i.test(String((await getConfig(page)).ondevice_stt_use)), 'case « transcrire avec ce modèle » non enregistrée');
    await page.reload();
    await page.waitForSelector('#openSettingsBtn');
    await openSettings(page);
    assert(await page.inputValue('#odSttSelect') === sttKey && /org\/mon-modele/.test(await text(page, 'odList')), 'réglages non conservés');
    assert(await page.isChecked('#odSttUse'), 'case « transcrire avec ce modèle » non conservée');
    assert(page.jsErrors.length === 0, `erreurs : ${page.jsErrors}`);
    await context.close();
  });

  await t.scenario('Licences et mesures : conditions à accepter avant téléchargement, résultat d’essai détaillé', async () => {
    const { context, page } = await openApp(browser, base, {});
    const outside = watchOutside(context, base);
    await openSettings(page);
    const gemma = row(page, 'Gemma 3');
    assert(/conditions à accepter \(Gemma\)/.test(await gemma.textContent()), 'licence Gemma non signalée');
    assert(/licence libre \(MIT\)/.test(await row(page, 'Whisper tiny').textContent()), 'licence Whisper non signalée');
    assert(/licence libre \(Apache-2\.0\)/.test(await row(page, 'Qwen 2.5 0,5').textContent()), 'licence Qwen non signalée');
    // Refus : aucune requête, aucun téléchargement
    let message = '';
    page.removeAllListeners('dialog'); page.once('dialog', (d) => { message = d.message(); d.dismiss(); });
    await gemma.getByRole('button', { name: '⬇️' }).click();
    await page.waitForTimeout(500);
    assert(/ai\.google\.dev\/gemma\/terms/.test(message) && /Gemma/.test(message), `message de licence : ${message}`);
    assert(!outside.some(u => /huggingface/.test(u)), `requête malgré le refus : ${outside}`);
    assert(!/est installé/.test(await text(page, 'odProgress')), 'téléchargement lancé malgré le refus');
    // Résultat d'essai d'un modèle de synthèse : toutes les mesures, deux langues d'interface
    const out = await page.evaluate(() => VoxLocalAI.formatResult(
      { id: 'x', kind: 'llm', label: 'Mon modèle' },
      { device: 'webgpu', ms: 4200, load_ms: 1500, ttft_ms: 900, prefill_tps: 120.5, prompt_tokens: 40, speed: 14.2, unit: 'jetons/s', heap_mb: 310, output: 'Résumé.' }, 8));
    for (const re of [/carte graphique \(WebGPU\)/, /Temps avant le premier mot : 0\.9 s/, /Préremplissage.*120\.5 jetons\/s \(40 jetons\)/, /Décodage \(écriture\) : 14\.2 jetons\/s/, /Mémoire JavaScript : 310 Mo/, /Mémoire de l’appareil.*≥ 8 Go/, /Résumé\./]) {
      assert(re.test(out), `mesure absente ${re} :\n${out}`);
    }
    const stt = await page.evaluate(() => VoxLocalAI.formatResult({ id: 'w', kind: 'stt' }, { device: 'wasm', ms: 3000, speed: 2.5, unit: 'x temps réel', output: 'bonjour' }, 0));
    assert(/Vitesse : 2\.5 x temps réel/.test(stt) && !/premier mot/.test(stt), `essai de transcription :\n${stt}`);
    assert(page.jsErrors.length === 0, `erreurs : ${page.jsErrors}`);
    await context.close();
  });

  await t.scenario('Transcription sur l’appareil : l’audio ne part ni vers Whisper ni vers Gemini, la synthèse reste sur site', async () => {
    const llm = llmServer(), whisper = whisperServer(), g = gemini();
    const { context, page } = await openApp(browser, base, {
      servers: { 'llm.corp.test': llm.handler, 'whisper.corp.test': whisper.handler }, gemini: g,
      config: { provider: 'local', local_llm_url: 'https://llm.corp.test/v1', local_llm_model: 'gpt-oss-120b', on_prem_stt_url: 'https://whisper.corp.test/v1', ondevice_stt_model: STT_KEY, ondevice_stt_use: true }
    });
    await page.evaluate((segments) => { window.__calls = 0; VoxLocalAI.transcribeFile = async (file, opts) => { window.__calls++; opts.onProgress({ phase: 'run', ratio: 0.5, label: 'Whisper base' }); return { segments, device: 'wasm', model: 'Whisper base' }; }; }, SEGMENTS);
    const rec = await importAudio(page);
    assert(rec.status === 'completed', `statut : ${rec.status} ${rec.error_message || ''}`);
    assert(await page.evaluate(() => window.__calls) === 1, 'le modèle de l’appareil n’a pas été appelé une fois');
    assert(whisper.calls === 0 && g.analyses.length === 0 && g.syntheses.length === 0, `audio ou texte parti ailleurs (Whisper ${whisper.calls}, Gemini ${g.analyses.length + g.syntheses.length})`);
    assert(rec.transcription.length === 1 && /budget de cent vingt mille/.test(rec.transcription[0].text) && /devis avant vendredi/.test(rec.transcription[0].text) && rec.transcription[0].timestamp === '00:00', `transcription : ${JSON.stringify(rec.transcription)}`);
    const prompt = JSON.stringify(llm.calls.filter(c => c.body && c.body.response_format)[0].body);
    assert(/budget de cent vingt mille/.test(prompt), 'la synthèse n’a pas reçu la transcription de l’appareil');
    assert(rec.summary && /Synthèse produite sur site/.test(rec.summary.executive), 'synthèse sur site absente');
    // Bilan de confidentialité
    const flows = await page.evaluate(() => dataFlows(state.config).flows.find(f => /transcription$/.test(f.label)));
    assert(/modèle sur l’appareil/.test(flows.dest) && !flows.cloud, `bilan : ${JSON.stringify(flows)}`);
    assert(page.jsErrors.length === 0, `erreurs : ${page.jsErrors}`);
    await context.close();
  });

  await t.scenario('Synthèse en échec : la transcription de l’appareil est conservée et réutilisée à la nouvelle tentative', async () => {
    const g = gemini();
    const { context, page } = await openApp(browser, base, { gemini: g, config: { provider: 'gemini', gemini_api_key: '', ondevice_stt_model: STT_KEY, ondevice_stt_use: true } });
    await page.evaluate((segments) => { window.__calls = 0; VoxLocalAI.transcribeFile = async () => { window.__calls++; return { segments, device: 'wasm', model: 'Whisper base' }; }; }, SEGMENTS);
    const failed = await importAudio(page);
    assert(failed.status === 'error' && /Clé API Gemini manquante/.test(failed.error_message) && /conservée/.test(failed.error_message), `échec attendu : ${failed.status} ${failed.error_message}`);
    assert(failed.transcription.length === 1, 'transcription non conservée');
    // La clé est ajoutée, l'analyse relancée : aucune nouvelle transcription
    await page.evaluate(() => fetch('/api/config', { method: 'POST', body: JSON.stringify({ gemini_api_key: 'cle-test' }) }));
    // Sans clé, l'application ouvre les Paramètres peu après le démarrage : attendre leur ouverture avant de les fermer
    await page.waitForSelector('#settingsModal:not(.hidden)');
    await page.evaluate(() => closeSettingsModal());
    await page.click('#reprocessBtn');
    await page.waitForFunction(() => state.activeRecording.status === 'completed', null, { timeout: 20000 });
    assert(await page.evaluate(() => window.__calls) === 1, 'la transcription a été refaite');
    assert(g.analyses.length === 0, 'l’audio est parti vers Gemini');
    assert(g.syntheses.length === 1, `synthèse Gemini : ${g.syntheses.length}`);
    assert(!(await page.evaluate(() => state.activeRecording.transcription_device)), 'marque de reprise non effacée');
    await context.close();
  });

  await t.scenario('Moteur de transcription : fenêtres coupées au plus calme, modèle absent ou non installé signalé', async () => {
    const { context, page } = await openApp(browser, base, {});
    // Coupure : le silence (de 4,0 à 4,3 s) est préféré à la parole
    const cut = await page.evaluate(() => {
      const sr = 16000, d = new Float32Array(5 * sr).fill(0.5);
      d.fill(0, 4.0 * sr, 4.3 * sr);
      return VoxLocalAI.quietCut(d, 5 * sr) / sr;
    });
    assert(cut >= 4.0 && cut <= 4.3, `coupure à ${cut} s`);
    // Audio stéréo 44,1 kHz d'une seconde : décodé en mono 16 kHz
    const len = await page.evaluate(async () => {
      const rate = 44100, n = rate, buf = new ArrayBuffer(44 + n * 4), v = new DataView(buf);
      const w = (o, str) => [...str].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
      w(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
      v.setUint32(24, rate, true); v.setUint32(28, rate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 4, true);
      return (await VoxLocalAI.decodeAudio(new Blob([buf], { type: 'audio/wav' }))).length;
    });
    assert(Math.abs(len - 16000) < 50, `audio décodé : ${len} échantillons`);
    // Aucun modèle choisi, puis modèle choisi mais non installé
    const none = await page.evaluate(() => VoxLocalAI.transcribeFile(new Blob([]), {}).then(() => '', e => e.message));
    assert(/Aucun modèle de transcription/.test(none), `sans modèle : ${none}`);
    await page.evaluate((k) => { state.config.ondevice_stt_model = k; }, STT_KEY);
    const missing = await page.evaluate(() => VoxLocalAI.transcribeFile(new Blob([]), {}).then(() => '', e => e.message));
    assert(/n’est pas installé/.test(missing), `non installé : ${missing}`);
    await context.close();
  });

  /** Remplace le moteur de l'appareil par des simulations (transcription et génération) et note les appels. */
  const stubEngine = (page, { segments = SEGMENTS, text = JSON.stringify(DEVICE_JSON), fail = false } = {}) => page.evaluate(({ segments, text, fail }) => {
    window.__stt = 0; window.__gen = [];
    VoxLocalAI.transcribeFile = async () => { window.__stt++; return { segments, device: 'wasm', model: 'Whisper base' }; };
    VoxLocalAI.generate = async (messages, opts) => { window.__gen.push(messages); if (fail) throw new Error('mémoire insuffisante'); opts.onProgress({ phase: 'run', tokens: 8, label: 'Qwen' }); return { text, tokens: 8, device: 'wasm', model: 'Qwen' }; };
  }, { segments, text, fail });

  await t.scenario('Synthèse sur l’appareil : aucun texte ne part ailleurs, résultat enregistré, notes non rédigées dans ce mode', async () => {
    const llm = llmServer(), whisper = whisperServer(), g = gemini();
    const { context, page } = await openApp(browser, base, { servers: { 'llm.corp.test': llm.handler, 'whisper.corp.test': whisper.handler }, gemini: g, config: DEVICE_CFG });
    await stubEngine(page);
    await page.evaluate(() => { document.getElementById('recordNotesInput').value = 'budget 120 k€'; document.getElementById('recordNotesInput').dispatchEvent(new Event('input')); });
    const rec = await importAudio(page);
    assert(rec.status === 'completed', `statut : ${rec.status} ${rec.error_message || ''}`);
    assert(await page.evaluate(() => window.__gen.length) === 1, 'une seule génération attendue (transcription courte)');
    const prompt = await page.evaluate(() => JSON.stringify(window.__gen[0]));
    assert(/budget de cent vingt mille/.test(prompt), 'transcription absente du prompt');
    assert(!/Notes prises par l.utilisateur/.test(prompt), 'consigne des notes envoyée au petit modèle');
    assert(llm.calls.length === 0 && whisper.calls === 0 && g.analyses.length + g.syntheses.length === 0, `texte ou audio parti ailleurs : LLM ${llm.calls.length}, Whisper ${whisper.calls}, Gemini ${g.analyses.length + g.syntheses.length}`);
    assert(/Budget validé sur l’appareil/.test(rec.summary.executive) && rec.title === 'Réunion budget' && rec.summary.action_items[0].assignee === 'Bob', `synthèse : ${JSON.stringify(rec.summary)}`);
    assert(!rec.notes_result, 'notes rédigées par le petit modèle (non prévu)');
    const flows = await page.evaluate(() => dataFlows(state.config).flows.map(f => `${f.label}=${f.dest}|${f.cloud}`));
    assert(flows.some(f => /^Texte → synthèse=Cet ordinateur/.test(f) && /false$/.test(f)), `bilan : ${flows}`);
    assert(page.jsErrors.length === 0, `erreurs : ${page.jsErrors}`);
    await context.close();
  });

  await t.scenario('Synthèse sur l’appareil : réunion longue en parties, consolidation par groupes, taille des parties limitée', async () => {
    const segments = Array.from({ length: 90 }, (_, i) => ({ start: i * 20, end: i * 20 + 19, text: `Sujet ${i} : ` + 'mot '.repeat(120) }));
    const { context, page } = await openApp(browser, base, { config: DEVICE_CFG });
    await stubEngine(page, { segments });
    const rec = await importAudio(page);
    assert(rec.status === 'completed', `statut : ${rec.status} ${rec.error_message || ''}`);
    const sizes = await page.evaluate(() => window.__gen.map(m => m[1].content.length));
    const parts = sizes.length;
    assert(parts >= 12, `parties + consolidations : ${parts}`); // > 6 parties : groupes intermédiaires puis consolidation finale
    const longest = Math.max(...sizes.slice(0, parts - 4));
    assert(longest < 9000, `partie trop longue pour un petit modèle : ${longest} caractères`);
    assert(/Budget validé/.test(rec.summary.executive), 'synthèse finale absente');
    await context.close();
  });

  await t.scenario('Synthèse sur l’appareil : texte libre conservé si le JSON est invalide ; échec = transcription conservée puis réutilisée', async () => {
    const { context, page } = await openApp(browser, base, { config: DEVICE_CFG });
    await stubEngine(page, { text: 'Voici le résumé : le budget est validé.' });
    const free = await importAudio(page);
    assert(free.status === 'completed' && /le budget est validé/.test(free.summary.executive), `texte libre : ${free.status} ${JSON.stringify(free.summary)}`);
    await context.close();
    const second = await openApp(browser, base, { config: DEVICE_CFG });
    await stubEngine(second.page, { fail: true });
    const failed = await importAudio(second.page);
    assert(failed.status === 'error' && /mémoire insuffisante/.test(failed.error_message) && /conservée/.test(failed.error_message) && failed.transcription.length === 1, `échec : ${failed.status} ${failed.error_message}`);
    await stubEngine(second.page); // moteur réparé : la transcription (1 appel) n'est pas refaite
    await second.page.evaluate(() => { window.__stt = 1; });
    await second.page.click('#reprocessBtn');
    await second.page.waitForFunction(() => state.activeRecording.status === 'completed', null, { timeout: 20000 });
    assert(await second.page.evaluate(() => window.__stt) === 1, 'la transcription a été refaite');
    await second.context.close();
  });

  await t.scenario('Moteur de synthèse : modèle absent ou non installé signalé ; case enregistrée dans les Paramètres', async () => {
    const { context, page } = await openApp(browser, base, {});
    const none = await page.evaluate(() => VoxLocalAI.generate([{ role: 'user', content: 'x' }]).then(() => '', e => e.message));
    assert(/Aucun modèle de synthèse/.test(none), `sans modèle : ${none}`);
    await page.evaluate((k) => { state.config.ondevice_llm_model = k; }, LLM_KEY);
    const missing = await page.evaluate(() => VoxLocalAI.generate([{ role: 'user', content: 'x' }]).then(() => '', e => e.message));
    assert(/n’est pas installé/.test(missing), `non installé : ${missing}`);
    // Poids quantifiés pour les modèles de langage du catalogue (4 bits), pas pour la transcription
    const dt = await page.evaluate(() => VoxLocalAI.CATALOG.map(m => `${m.kind}:${JSON.stringify(m.dtype || null)}`));
    assert(dt.filter(x => x.startsWith('llm:')).every(x => /q4f16/.test(x)) && dt.filter(x => x.startsWith('stt:')).every(x => x.endsWith('null')), `dtype : ${dt}`);
    await openSettings(page);
    await page.selectOption('#odLlmSelect', LLM_KEY);
    await page.check('#odLlmUse');
    await page.click('#saveSettingsBtn');
    await page.waitForSelector('#settingsModal', { state: 'hidden' });
    assert(/^(1|true)$/i.test(String((await getConfig(page)).ondevice_llm_use)), 'case « rédiger avec ce modèle » non enregistrée');
    await context.close();
  });

  await browser.close();
  server.close();
  t.finish();
})().catch(err => { console.error(err); process.exit(1); });

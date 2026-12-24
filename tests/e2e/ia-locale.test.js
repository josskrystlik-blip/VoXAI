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
const { startServer, createRunner, assert, launchBrowser, openApp, getConfig } = require('./lib');

const FIXTURE = path.join(__dirname, 'fixtures', 'tiny-embed');
const HOST = 'https://models.example.test/';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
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
    await page.click('#saveSettingsBtn');
    await page.waitForSelector('#settingsModal', { state: 'hidden' });
    assert((await getConfig(page)).ondevice_stt_model === sttKey, 'choix de transcription non enregistré');
    await page.reload();
    await page.waitForSelector('#openSettingsBtn');
    await openSettings(page);
    assert(await page.inputValue('#odSttSelect') === sttKey && /org\/mon-modele/.test(await text(page, 'odList')), 'réglages non conservés');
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

  await browser.close();
  server.close();
  t.finish();
})().catch(err => { console.error(err); process.exit(1); });

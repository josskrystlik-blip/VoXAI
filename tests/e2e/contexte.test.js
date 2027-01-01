/**
 * VoxAI — tests de bout en bout : contexte de la réunion et point de vue de l'organisation.
 *   - le contexte saisi avant la réunion (participants, organisations, absents) accompagne l'analyse ;
 *   - il se modifie dans la fiche et s'applique à la relance de l'IA ;
 *   - « Mon organisation » (Paramètres) fixe le point de vue de la synthèse, jamais de la transcription ;
 *   - sans contexte ni organisation, les consignes ne contiennent rien de tout cela.
 *
 * Gemini simulé, aucun accès Internet.
 * Lancement : node tests/e2e/contexte.test.js
 */
'use strict';

const fs = require('fs');
const { AUDIO, startServer, createRunner, assert, launchBrowser, gemini, openApp, importAudio, getConfig } = require('./lib');

const wav = fs.readFileSync(AUDIO);
const track = (name) => ({ name, mimeType: 'audio/wav', buffer: wav });
const GEMINI = { provider: 'gemini', gemini_api_key: 'cle-test' };
const CONTEXT = 'Acme : Alice et Bruno. Globex : Claire. Hugo absent.';
const prompt = (body) => body.contents[0].parts.map(p => p.text || '').join('\n');
/** Attend qu'une condition (côté test) devienne vraie. */
async function until(cond, ms = 15000) {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error('délai dépassé'); await new Promise(r => setTimeout(r, 50)); }
}
/** Analyse terminée côté serveur (et plus seulement affichée) : plus aucune écriture en cours. */
async function settled(page) {
  await page.waitForFunction(() => fetch(`/api/recordings/${state.activeRecording.id}`).then(r => r.json()).then(r => r.status === 'completed'), null, { timeout: 20000, polling: 200 });
}
const SUMMARY = (executive) => ({ title: 'Revue', summary: { executive, executive_refs: [1], decisions: [], key_points: [], tags: [], action_items: [] } });

(async () => {
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await launchBrowser();
  const t = createRunner('Tests de bout en bout : contexte de la réunion et point de vue');

  await t.scenario('Contexte saisi avant la réunion : transmis à l’analyse, conservé, modifiable puis appliqué à la relance', async () => {
    const g = gemini();
    const { context, page } = await openApp(browser, base, { gemini: g, config: { ...GEMINI, org_name: 'Globex' } });
    await page.fill('#recordContextInput', CONTEXT);
    page.nextPrompt = 'Revue Acme';
    let rec = await importAudio(page, track('revue.wav'));
    assert(rec.status === 'completed' && rec.context === CONTEXT, `statut ${rec.status}, contexte « ${rec.context} »`);
    assert(await page.inputValue('#recordContextInput') === '', 'champ du contexte non vidé après l’envoi');
    let p = prompt(g.analyses[0]);
    assert(p.includes(CONTEXT) && p.includes('Hugo absent') && p.includes('n\'invente aucun participant'), 'contexte absent de la requête');
    assert(/du point de vue de « Globex »/.test(p), 'point de vue de l’organisation absent');
    assert(await page.inputValue('#detailContextInput') === CONTEXT, 'contexte non affiché dans la fiche');
    // Modification dans la fiche, puis relance : le nouveau texte est utilisé
    if (await page.isHidden('#detailContextPanel')) await page.click('#detailContextToggle');
    await page.fill('#detailContextInput', 'Acme : Alice. Globex : Claire.');
    await page.dispatchEvent('#detailContextInput', 'change');
    await page.waitForFunction(() => state.activeRecording.context === 'Acme : Alice. Globex : Claire.');
    await page.click('#reprocessBtn');
    await until(() => g.analyses.length === 2);
    await settled(page);
    p = prompt(g.analyses[g.analyses.length - 1]);
    assert(g.analyses.length === 2 && p.includes('Acme : Alice. Globex : Claire.') && !p.includes('Hugo absent'), `relance : ${g.analyses.length} requêtes, ancien contexte ${p.includes('Hugo absent')}`);
    // Contexte vidé : plus rien dans la consigne, et il disparaît de l'enregistrement
    await page.fill('#detailContextInput', '');
    await page.dispatchEvent('#detailContextInput', 'change');
    await page.waitForFunction(() => !state.activeRecording.context);
    await page.click('#reprocessBtn');
    await until(() => g.analyses.length === 3);
    await settled(page);
    p = prompt(g.analyses[g.analyses.length - 1]);
    assert(g.analyses.length === 3 && !p.includes('Contexte donné par l\'utilisateur') && /Globex/.test(p), 'contexte vidé encore transmis');
    assert(page.jsErrors.length === 0, `erreurs : ${page.jsErrors}`);
    await context.close();
  });

  await t.scenario('Plusieurs pistes : contexte donné à la transcription, point de vue réservé à la synthèse', async () => {
    const g = gemini({
      analysis: () => ({ transcription: [{ speaker: 'Alice', timestamp: '00:00', text: 'Bonjour, voici notre besoin.' }] }),
      synthesis: () => SUMMARY('Besoin Acme.')
    });
    const { context, page } = await openApp(browser, base, { gemini: g, config: { ...GEMINI, org_name: 'Globex' } });
    await page.fill('#recordContextInput', CONTEXT);
    page.nextPrompt = 'Revue deux pistes';
    const rec = await importAudio(page, [track('salle.wav'), track('visio.wav')]);
    assert(rec.status === 'completed' && rec.context === CONTEXT, `statut ${rec.status}`);
    const tr = g.analyses.map(prompt);
    assert(tr.length === 2 && tr.every(x => x.includes(CONTEXT)), 'contexte absent des transcriptions');
    assert(tr.every(x => !/point de vue/i.test(x)), 'point de vue transmis à la transcription');
    const syn = prompt(g.syntheses[0]);
    assert(syn.includes(CONTEXT) && /du point de vue de « Globex »/.test(syn), 'synthèse sans contexte ni point de vue');
    await context.close();
  });

  await t.scenario('Paramètres : « Mon organisation » enregistrée ; sans organisation ni contexte, aucune consigne ajoutée', async () => {
    const g = gemini();
    const { context, page } = await openApp(browser, base, { gemini: g, config: GEMINI });
    await page.click('#openSettingsBtn');
    await page.fill('#orgNameInput', '  Globex ');
    await page.click('#saveSettingsBtn');
    await page.waitForSelector('#settingsModal', { state: 'hidden' });
    assert((await getConfig(page)).org_name === 'Globex', `organisation enregistrée : ${(await getConfig(page)).org_name}`);
    await page.click('#openSettingsBtn');
    assert(await page.inputValue('#orgNameInput') === 'Globex', 'organisation non réaffichée');
    await page.fill('#orgNameInput', '');
    await page.click('#saveSettingsBtn');
    await page.waitForSelector('#settingsModal', { state: 'hidden' });
    page.nextPrompt = 'Mémo';
    const rec = await importAudio(page, track('memo.wav'));
    const p = prompt(g.analyses[0]);
    assert(rec.status === 'completed' && !rec.context && !/Point de vue|Contexte donné/.test(p), 'consigne ajoutée sans contexte ni organisation');
    assert(page.jsErrors.length === 0, `erreurs : ${page.jsErrors}`);
    await context.close();
  });

  await browser.close();
  server.close();
  t.finish();
})().catch(err => { console.error(err); process.exit(1); });

/**
 * VoxAI — tests de bout en bout : interface en anglais.
 *   - langue automatique : navigateur anglais → interface anglaise, navigateur français → français ;
 *   - sélecteur des Paramètres : bascule immédiate et persistance ;
 *   - langue imposée par l'administrateur (voxai-defaults.json) ;
 *   - langue de l'IA : toujours celle de la réunion, quelle que soit celle de l'interface ;
 *   - intégrité du fichier lang/en.js (mêmes marqueurs {0}… que le français).
 *
 * Gemini simulé, aucun accès Internet.
 * Lancement : node tests/e2e/langue.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { AUDIO, startServer, createRunner, assert, launchBrowser, gemini, openApp, importAudio, getConfig } = require('./lib');

const wav = fs.readFileSync(AUDIO);
const GEMINI = { provider: 'gemini', gemini_api_key: 'cle-test' };
const prompt = (body) => body.contents[0].parts.map(p => p.text || '').join('\n');
const bodyText = (page) => page.evaluate(() => document.body.innerText);

(async () => {
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await launchBrowser();
  const t = createRunner('Tests de bout en bout : interface en anglais');

  await t.scenario('Navigateur anglais : interface en anglais ; navigateur français : interface en français', async () => {
    let r = await openApp(browser, base, { config: GEMINI, locale: 'en-GB' });
    assert(await r.page.evaluate(() => document.documentElement.lang) === 'en', 'lang du document non anglaise');
    let txt = await bodyText(r.page);
    assert(/New recording|Series/.test(txt) && !/Nouvel enregistrement/.test(txt), `interface non anglaise : ${txt.slice(0, 200)}`);
    assert(r.page.jsErrors.length === 0, `erreurs : ${r.page.jsErrors}`);
    await r.context.close();
    r = await openApp(browser, base, { config: GEMINI, locale: 'fr-FR' });
    txt = await bodyText(r.page);
    assert(/Nouvel enregistrement|Séries/.test(txt) && !/New recording/.test(txt), 'interface française altérée');
    await r.context.close();
  });

  await t.scenario('Sélecteur : bascule immédiate, persistance, retour au français', async () => {
    const { context, page } = await openApp(browser, base, { config: GEMINI, locale: 'fr-FR' });
    await page.click('#openSettingsBtn');
    await page.selectOption('#uiLanguageSelect', 'en');
    await page.click('#saveSettingsBtn');
    await page.waitForSelector('#settingsModal', { state: 'hidden' });
    assert((await getConfig(page)).ui_language === 'en', 'langue non enregistrée');
    assert(!/Nouvel enregistrement/.test(await bodyText(page)), 'interface restée en français');
    await page.reload();
    await page.waitForSelector('#openSettingsBtn');
    assert(await page.evaluate(() => document.documentElement.lang) === 'en', 'langue non conservée après rechargement');
    await page.click('#openSettingsBtn');
    await page.selectOption('#uiLanguageSelect', 'fr');
    await page.click('#saveSettingsBtn');
    await page.waitForSelector('#settingsModal', { state: 'hidden' });
    assert(/Nouvel enregistrement|Séries/.test(await bodyText(page)) && !/New recording/.test(await bodyText(page)), 'retour au français incomplet');
    assert(page.jsErrors.length === 0, `erreurs : ${page.jsErrors}`);
    await context.close();
  });

  await t.scenario('Langue imposée par l’administrateur, et langue de l’IA indépendante de l’interface', async () => {
    const g = gemini();
    const { context, page } = await openApp(browser, base, { gemini: g, config: GEMINI, defaults: { config: { ui_language: 'en' } }, locale: 'fr-FR' });
    const lang = await page.evaluate(() => document.documentElement.lang);
    assert(lang === 'en' || (await getConfig(page)).ui_language === 'en', `langue imposée non appliquée (${lang})`);
    page.nextPrompt = 'Meeting';
    const rec = await importAudio(page, { name: 'm.wav', mimeType: 'audio/wav', buffer: wav });
    assert(rec.status === 'completed', 'analyse non terminée');
    assert(/langue principalement parlée dans la réunion/.test(prompt(g.analyses[0])), 'règle de langue de la réunion absente du prompt');
    await context.close();
  });

  await t.scenario('Fichier lang/en.js : mêmes marqueurs que le français', async () => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'lang', 'en.js'), 'utf8');
    let dict;
    global.window = {};
    global.VoxI18n = { register: (c, n, d) => { dict = d; } };
    new Function('VoxI18n', src)(global.VoxI18n);
    const marks = (s) => (s.match(/\{\d+\}/g) || []).sort().join(',');
    const bad = Object.entries(dict).filter(([k, v]) => marks(k) !== marks(v));
    assert(Object.keys(dict).length > 600, 'dictionnaire anormalement court');
    assert(!bad.length, `marqueurs différents : ${bad.slice(0, 3).map(b => b[0])}`);
  });

  await browser.close();
  server.close();
  t.finish();
})().catch(err => { console.error(err); process.exit(1); });

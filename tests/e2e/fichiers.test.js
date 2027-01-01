/**
 * VoxAI — tests de bout en bout : fichiers de référence locaux (par série et par réunion),
 * extraction PDF locale (vendor/pdf/), recherche BM25, citations cliquables, sauvegarde .voxai,
 * suppression en cascade et mode sur site.
 *
 * Aucun accès Internet : Gemini et LLM d'entreprise simulés.
 * Lancement : node tests/e2e/fichiers.test.js
 */
'use strict';

const fs = require('fs');
const { AUDIO, startServer, createRunner, assert, launchBrowser, gemini, llmServer, whisperServer, openApp, importAudio, downloadText } = require('./lib');

const CONFIG = { provider: 'gemini', gemini_api_key: 'cle-test' };
const wav = fs.readFileSync(AUDIO);
const audio = (name) => ({ name, mimeType: 'audio/wav', buffer: wav });

/** Construit un PDF minimal valide (1 page) contenant éventuellement une ligne de texte. */
function buildMinimalPdf(text) {
  const escPdf = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const stream = text
    ? `BT /F1 12 Tf 72 720 Td (${escPdf(text)}) Tj ET`
    : 'q Q';
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n',
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n',
    `5 0 obj << /Length ${Buffer.byteLength(stream, 'utf8')} >> stream\n${stream}\nendstream endobj\n`
  ];
  let out = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, 'utf8'));
    out += obj;
  }
  const xrefPos = Buffer.byteLength(out, 'utf8');
  out += `xref\n0 ${objects.length + 1}\n`;
  out += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    out += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  out += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(out, 'utf8');
}

async function createSeries(page, name) {
  await page.click('#seriesManageBtn');
  await page.waitForSelector('#seriesModal:not(.hidden)');
  await page.click('#seriesNewBtn');
  await page.waitForSelector('#seriesForm:not(.hidden)');
  await page.fill('#seriesName', name);
  await page.click('#seriesSaveBtn');
  await page.waitForFunction(() => document.querySelector('#seriesFormStatus').textContent === '✓ Série enregistrée');
  const list = await page.evaluate(() => fetch('/api/series').then(r => r.json()));
  return list.find(s => s.name === name);
}

(async () => {
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await launchBrowser();
  const t = createRunner('Tests de bout en bout : fichiers de référence locaux');

  await t.scenario('Import .txt/.md/.csv/.json/.pdf texte, refus PDF scanné et >10 Mo', async () => {
    const { context, page } = await openApp(browser, base, { gemini: gemini(), config: CONFIG });
    const rec = await importAudio(page, audio('reunion.wav'));
    assert(rec && rec.id, 'enregistrement créé');

    await page.click('#detailRefToggle');
    await page.waitForSelector('#detailRefPanel:not(.hidden)');

    const textFiles = [
      { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Budget annuel confirmé : 120 000 euros.', 'utf8') },
      { name: 'cahier.md', mimeType: 'text/markdown', buffer: Buffer.from('# Cahier\nLivraison prévue en mars.', 'utf8') },
      { name: 'kpi.csv', mimeType: 'text/csv', buffer: Buffer.from('indicateur,valeur\nNPS,54\n', 'utf8') },
      { name: 'config.json', mimeType: 'application/json', buffer: Buffer.from('{"projet":"Alpha"}', 'utf8') },
      { name: 'contrat.pdf', mimeType: 'application/pdf', buffer: buildMinimalPdf('Clause penalite retard 5 pourcent') }
    ];
    await page.setInputFiles('#detailRefFileInput', textFiles);
    await page.waitForFunction(() => document.querySelector('#detailRefCount').textContent === '5', null, { timeout: 15000 });
    assert(await page.textContent('#detailRefBtnCount') === '5', 'compteur pastille fichiers');

    // Refus d'un PDF sans texte extractible (scanné)
    await page.setInputFiles('#detailRefFileInput', { name: 'scan.pdf', mimeType: 'application/pdf', buffer: buildMinimalPdf('') });
    await page.waitForFunction(() => /sans texte extractible/i.test(document.querySelector('#detailRefStatus').textContent));
    assert(await page.textContent('#detailRefCount') === '5', 'PDF scanné refusé sans ajout');

    // Refus d'un fichier > 10 Mo
    const huge = Buffer.alloc(10 * 1024 * 1024 + 1024, 0x61);
    await page.setInputFiles('#detailRefFileInput', { name: 'gros.txt', mimeType: 'text/plain', buffer: huge });
    await page.waitForFunction(() => /10 Mo/i.test(document.querySelector('#detailRefStatus').textContent));
    assert(await page.textContent('#detailRefCount') === '5', 'fichier >10 Mo refusé');

    // Retrait d'un fichier
    await page.click('#detailRefFilesList .ref-file-row .ref-file-del');
    await page.waitForFunction(() => document.querySelector('#detailRefCount').textContent === '4');
    assert(page.jsErrors.length === 0, `erreurs : ${page.jsErrors}`);
    await context.close();
  });

  await t.scenario('Héritage série → réunion, citations cliquables et modale d’aperçu XSS-safe', async () => {
    const g = gemini({
      chat: () => 'La clause est claire : [📄 contrat-serie.pdf, p. 1] confirme <script>alert(1)</script>.'
    });
    const { context, page } = await openApp(browser, base, { gemini: g, config: CONFIG });
    const series = await createSeries(page, 'Comité Produit');
    await page.waitForSelector('#seriesRefSection:not(.hidden)');
    await page.setInputFiles('#seriesRefFileInput', {
      name: 'contrat-serie.pdf',
      mimeType: 'application/pdf',
      buffer: buildMinimalPdf('Seuil de validation 42 jours ouvrables')
    });
    await page.waitForFunction(() => /contrat-serie\.pdf/.test(document.querySelector('#seriesRefFilesList').textContent), null, { timeout: 15000 });
    await page.click('#seriesCloseBtn');

    await page.selectOption('#seriesSelect', series.id);
    const rec = await importAudio(page, audio('comite.wav'));
    await page.click('#detailRefToggle');
    await page.waitForFunction(() => /contrat-serie\.pdf/.test(document.querySelector('#detailRefFilesList').textContent));
    assert(/Série/.test(await page.textContent('#detailRefFilesList')), 'badge héritage série affiché');
    assert(await page.$$eval('#detailRefFilesList .ref-file-del', els => els.length) === 0, 'fichier hérité non supprimable depuis la réunion');

    // Onglet Assistant de la réunion : le prompt contient l'extrait + pastille cliquable
    await page.click('#tabChatBtn');
    await page.fill('#chatInput', 'Quel est le seuil de validation ?');
    await page.click('#chatSendBtn');
    await page.waitForSelector('.ref-cite-pill', { timeout: 15000 });
    const promptSent = JSON.stringify(g.chats[g.chats.length - 1]);
    assert(promptSent.includes('42 jours ouvrables') && promptSent.includes('contrat-serie.pdf'), 'extrait transmis à l’assistant');
    assert(!JSON.stringify(g.analyses[0]).includes('42 jours ouvrables'), 'non injecté dans la synthèse automatique');

    // Clic sur la pastille → modale d'aperçu sécurisée
    await page.click('.ref-cite-pill');
    await page.waitForSelector('#refPreviewModal:not(.hidden)');
    await page.waitForFunction(() => !/Chargement/.test(document.querySelector('#refPreviewBody').textContent));
    const bodyText = await page.textContent('#refPreviewBody');
    assert(bodyText.includes('42 jours ouvrables'), `aperçu : ${bodyText}`);
    await page.click('#refPreviewClose');
    assert(await page.isHidden('#refPreviewModal'), 'modale fermée');

    // Assistant global : vérifie aussi l'injection BM25
    const nBefore = g.chats.length;
    await page.evaluate(id => fetch('/api/assistant/chat', { method: 'POST', body: JSON.stringify({ message: 'seuil validation', focus_id: id }) }).then(r => r.json()), rec.id);
    assert(g.chats.length === nBefore + 1 && JSON.stringify(g.chats[nBefore]).includes('42 jours ouvrables'), 'extrait transmis à l’assistant global');

    // Suppression de la série : le dialogue indique le nombre de fichiers et supprime en cascade
    await page.click('#seriesManageBtn');
    await page.waitForSelector('#seriesModal:not(.hidden)');
    await page.click(`#seriesList .series-item[data-id="${series.id}"]`);
    await page.click('#seriesDeleteBtn');
    await page.waitForFunction(() => /Série supprimée/.test(document.querySelector('#toastMessage').textContent));
    assert(page.dialogs.some(d => /1 fichier/.test(d) && /supprimé/.test(d)), `confirmation cascade : ${page.dialogs}`);
    const remaining = await page.evaluate(id => fetch(`/api/ref-files?owner_type=series&owner_id=${id}`).then(r => r.json()), series.id);
    assert(remaining.length === 0, 'fichiers de la série supprimés en cascade');
    assert(page.jsErrors.length === 0, `erreurs : ${page.jsErrors}`);
    await context.close();
  });

  await t.scenario('Sauvegarde .voxai avec/sans fichiers de référence et mode sur site', async () => {
    const llm = llmServer({ reply: () => 'Réponse sur site.' });
    const whisper = whisperServer();
    const onPremConfig = {
      provider: 'local',
      local_llm_url: 'http://llm.local/v1',
      local_llm_model: 'gpt-oss-120b',
      on_prem_stt_url: 'http://whisper.local/v1'
    };
    const { context, page } = await openApp(browser, base, { servers: { 'llm.local': llm.handler, 'whisper.local': whisper.handler }, config: onPremConfig });
    const rec = await importAudio(page, audio('backup.wav'));
    assert(rec.status === 'completed', `analyse sur site : ${rec.status}`);
    await page.evaluate(async (id) => {
      await fetch('/api/ref-files', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          owner_type: 'recording',
          owner_id: id,
          name: 'memo-interne.txt',
          ext: 'txt',
          file_size: 48,
          page_count: 1,
          char_count: 48,
          chunks: [{ index: 0, page: null, text: 'Code secret interne : ZETA-99.' }]
        })
      });
    }, rec.id);

    // Mode sur site : le LLM d'entreprise reçoit bien l'extrait
    await page.evaluate(id => fetch(`/api/recordings/${id}/chat`, { method: 'POST', body: JSON.stringify({ message: 'Quel est le code interne ?' }) }).then(r => r.json()), rec.id);
    const llmCall = llm.calls.filter(c => c.path.endsWith('/chat/completions')).pop();
    assert(llmCall && JSON.stringify(llmCall.body).includes('ZETA-99'), 'LLM sur site reçoit les extraits');

    // Export AVEC fichiers de référence (coché par défaut)
    await page.click('#openSettingsBtn');
    await page.waitForSelector('#settingsModal:not(.hidden)');
    assert(await page.isChecked('#backupIncludeRefs'), 'case inclure cochée par défaut');
    const [dlWith] = await Promise.all([page.waitForEvent('download'), page.click('#backupExportBtn')]);
    const txtWith = await downloadText(dlWith);
    assert(txtWith.includes('memo-interne.txt') && txtWith.includes('ZETA-99'), 'backup avec fichiers de référence');

    // Export SANS fichiers de référence
    await page.uncheck('#backupIncludeRefs');
    const [dlWithout] = await Promise.all([page.waitForEvent('download'), page.click('#backupExportBtn')]);
    const txtWithout = await downloadText(dlWithout);
    assert(!txtWithout.includes('ZETA-99'), 'backup sans fichiers de référence');

    assert(page.jsErrors.length === 0, `erreurs : ${page.jsErrors}`);
    await context.close();
  });

  await browser.close();
  server.close();
  t.finish();
})().catch(err => { console.error(err); process.exit(1); });

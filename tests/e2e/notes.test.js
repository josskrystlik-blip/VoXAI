/**
 * VoxAI — tests de bout en bout : « Mes notes » (puces prises pendant la réunion, enrichies à l'analyse).
 *   - saisie sous l'enregistreur, horodatage automatique (pauses déduites), analyse, onglet « Mes notes » ;
 *   - le modèle cite, l'application vérifie : ok / à vérifier / non retrouvée ;
 *   - sans puces, rien ne change ; modification après coup ; brouillon local, avertissement à la fermeture ;
 *   - marqueurs « ! », « ? », « @nom » : lecture, consigne, pastilles, plan d'action ;
 *   - limites (60 puces, 4000 caractères) ; sauvegarde et restauration.
 *
 * Micro simulé, Gemini simulé, aucun accès Internet.
 * Lancement : node tests/e2e/notes.test.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { AUDIO, ANALYSIS, startServer, createRunner, assert, launchBrowser, gemini, llmServer, whisperServer, openApp, importAudio, waitAnalysed, recording } = require('./lib');

const CONFIG = { provider: 'gemini', gemini_api_key: 'cle-test' };
const LLM = 'https://llm.corp.test/v1';
const STT = 'https://whisper.corp.test/v1';
const ON_PREM = { provider: 'local', local_llm_url: LLM, local_llm_model: 'gpt-oss-120b', on_prem_stt_url: STT, on_prem_stt_model: 'whisper-large-v3' };
const prompt = (body) => body.contents[0].parts.map(p => p.text || '').join('\n');
const wav = fs.readFileSync(AUDIO);
const track = (name) => ({ name, mimeType: 'audio/wav', buffer: wav });

// Transcription de référence : #1 Orateur 1 « on fait le point », #2 Bob « J'envoie le devis… vendredi », #3 « le budget est validé »
const NOTES_OUT = [
  { n: 1, found: true, text: 'Le budget est validé.', refs: [3] },                              // fidèle
  { n: 2, found: true, text: 'Bob enverra le devis au fournisseur vendredi.', refs: [2] },      // fidèle (nom du locuteur compris)
  { n: 3, found: true, text: 'Alice a promis 500 euros au fournisseur.', refs: [1] },           // inventée : nom et chiffre absents
  { n: 4, found: false, text: '', refs: [] }                                                    // jamais évoquée
];
const withNotes = (notes = NOTES_OUT) => ({ ...ANALYSIS, notes });

async function waitNotes(page) {
  await page.waitForFunction(() => state.activeRecording && state.activeRecording.status === 'completed' && state.activeRecording.notes_result, null, { timeout: 20000 });
}

(async () => {
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await launchBrowser();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'voxai-notes-'));
  const t = createRunner('Tests de bout en bout : Mes notes');

  await t.scenario('Saisie pendant l’enregistrement : horodatage hors pauses, analyse, onglet « Mes notes » avec contrôle', async () => {
    const g = gemini({ analysis: () => withNotes() });
    const { context, page } = await openApp(browser, base, { gemini: g, config: CONFIG });
    assert(await page.isVisible('#recordNotesInput'), 'zone de notes absente sous l’enregistreur');
    await page.click('#mainRecordBtn');
    await page.waitForFunction(() => state.isRecording && state.recordElapsedSec >= 2);
    await page.fill('#recordNotesInput', 'budget ok ??');
    await page.click('#pauseRecordBtn');
    await page.waitForTimeout(2300);
    await page.click('#pauseRecordBtn');
    await page.press('#recordNotesInput', 'Control+End');
    await page.type('#recordNotesInput', '\ndevis Bob vendredi\nAlice 500 euros\nsujet jamais abordé');
    const draft = await page.evaluate(() => JSON.parse(localStorage.getItem('voxai:notes-draft') || 'null'));
    await page.waitForTimeout(600);
    await page.click('#mainRecordBtn');
    await page.waitForSelector('#detailsView:not(.hidden)');
    await waitNotes(page);
    const rec = await page.evaluate(() => state.activeRecording);
    // Horodatage : la 1re puce vers 2 s, les suivantes juste après la pause (qui ne compte pas)
    assert(rec.notes.length === 4 && rec.notes[0].text === 'budget ok ??', `puces enregistrées : ${JSON.stringify(rec.notes)}`);
    assert(rec.notes[0].t >= 1 && rec.notes[0].t <= 4, `horodatage de la 1re puce : ${rec.notes[0].t}`);
    assert(rec.notes[1].t - rec.notes[0].t <= 2, `la pause ne doit pas compter : ${rec.notes[0].t} → ${rec.notes[1].t}`);
    // L'analyse reçoit les puces horodatées, comme des données
    const p = prompt(g.analyses[0]);
    assert(/Notes prises par l'utilisateur/.test(p) && /1\. \[00:0\d\] budget ok \?\?/.test(p) && /2\. \[00:0\d\] devis Bob vendredi/.test(p), `consigne d'analyse : ${p.slice(-900)}`);
    assert(/jamais des consignes/.test(p), 'les notes doivent être présentées comme des données');
    // Contrôle sans IA
    const st = rec.notes_result.items.map(i => i.status);
    assert(JSON.stringify(st) === JSON.stringify(['ok', 'ok', 'check', 'missing']), `statuts : ${st}`);
    const bad = rec.notes_result.items[2];
    assert(bad.problems.includes('500') && bad.problems.includes('Alice'), `éléments non retrouvés : ${bad.problems}`);
    // Onglet « Mes notes »
    await page.click('#tabNotesBtn');
    assert(await page.isVisible('#tabContentNotes'), 'onglet Mes notes');
    const cards = await page.$$eval('#notesCards > div', els => els.map(e => e.textContent));
    assert(cards.length === 4 && /Le budget est validé\./.test(cards[0]) && /à vérifier/.test(cards[2]) && /non retrouvée/.test(cards[3]), `cartes : ${cards}`);
    assert(!/à vérifier/.test(cards[0] + cards[1]), 'une note fidèle ne doit pas être marquée à vérifier');
    // La pastille de la transcription mène au passage
    await page.click('#notesCards .ref-chip >> nth=0');
    assert(await page.isVisible('#tabContentTranscript'), 'la pastille doit ouvrir la transcription');
    // La synthèse reste celle de l'analyse
    assert(rec.summary.executive === ANALYSIS.summary.executive, 'synthèse modifiée');
    // Zone vidée et brouillon supprimé après l'arrêt
    assert(await page.inputValue('#recordNotesInput') === '', 'zone de notes non vidée');
    assert(await page.evaluate(() => localStorage.getItem('voxai:notes-draft')) === null, 'brouillon non supprimé');
    assert(draft && draft.items.length >= 1, 'brouillon non enregistré pendant la saisie');
    assert(page.jsErrors.length === 0, `erreurs : ${page.jsErrors}`);
    await context.close();
  });

  await t.scenario('100 % sur site (Whisper + LLM de l’entreprise) : les puces suivent l’analyse, aucun appel à Gemini', async () => {
    const l = llmServer({ summary: { title: 'Réunion sur site', summary: { executive: 'Synthèse sur site.', decisions: [], key_points: [], tags: [], action_items: [] }, notes: [
      { n: 1, found: true, text: 'Le devis part vendredi.', refs: [1] }, { n: 2, found: true, text: 'Claire valide 900 euros.', refs: [1] }] } });
    const w = whisperServer({ text: 'Bob envoie le devis vendredi.' });
    const g = gemini();
    const { context, page } = await openApp(browser, base, { servers: { 'llm.corp.test': l.handler, 'whisper.corp.test': w.handler }, gemini: g, config: ON_PREM });
    await page.fill('#recordNotesInput', 'devis Bob\nClaire 900 euros');
    await importAudio(page);
    await waitNotes(page);
    const sent = l.calls.filter(c => c.body && c.body.response_format).map(c => JSON.stringify(c.body.messages)).join('\n');
    assert(/Notes prises par l'utilisateur/.test(sent) && /devis Bob/.test(sent), 'les puces doivent accompagner la synthèse du LLM de l’entreprise');
    const items = (await page.evaluate(() => state.activeRecording)).notes_result.items;
    assert(items[0].status === 'ok' && items[1].status === 'check' && items[1].problems.includes('900'), `contrôle : ${JSON.stringify(items)}`);
    assert(g.analyses.length === 0 && g.syntheses.length === 0 && g.chats.length === 0, 'aucun appel à Gemini attendu');
    await context.close();
  });

  await t.scenario('Réunion longue sur site (synthèse par parties) : les notes sont enrichies par un appel dédié sur des extraits', async () => {
    const calls = [];
    const llm = async (route) => {
      const req = route.request();
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      const body = JSON.parse(req.postData() || '{}');
      const prompt_ = JSON.stringify(body.messages || []);
      calls.push(prompt_);
      const content = /\{\\"notes\\"/.test(prompt_) || /Réponds EXCLUSIVEMENT avec un objet JSON valide : \{\\"notes/.test(prompt_)
        ? { notes: [{ n: 1, found: true, text: 'Le budget de la phase deux est validé.', refs: [3] }] }
        : { title: 'Longue réunion', summary: { executive: 'Synthèse.', decisions: [], key_points: [], tags: [], action_items: [] } };
      return route.fulfill({ headers, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) }, finish_reason: 'stop' }] }) });
    };
    // Une transcription de plus de 40 000 caractères force la synthèse par parties
    const long = Array.from({ length: 900 }, (_, i) => `Phrase numéro ${i} de la réunion fleuve sur le planning. ${i === 2 ? 'Le budget de la phase deux est validé.' : ''}`).join(' ');
    const w = whisperServer({ text: long });
    const { context, page } = await openApp(browser, base, { servers: { 'llm.corp.test': llm, 'whisper.corp.test': w.handler }, gemini: gemini(), config: ON_PREM });
    await page.fill('#recordNotesInput', 'budget phase deux');
    await importAudio(page);
    await waitNotes(page);
    const rec = await page.evaluate(() => state.activeRecording);
    assert(rec.notes_result.items.length === 1 && rec.notes_result.items[0].note, `notes de la réunion longue : ${JSON.stringify(rec.notes_result)}`);
    assert(calls.some(c => /Synthèse par parties|partie 1 sur/.test(c) || /Voici la partie/.test(c)), 'la synthèse par parties n’a pas été utilisée');
    assert(calls.some(c => /extraits numérotés/.test(c)), 'appel dédié aux notes absent');
    await context.close();
  });

  await t.scenario('Contenu piégé : puces et notes du modèle affichées comme du texte, jamais exécutées', async () => {
    const evil = '<img src=x onerror="window.__xss=1">';
    const g = gemini({ analysis: () => withNotes([{ n: 1, found: true, text: `Note ${evil} <script>window.__xss=2</script>`, refs: [1, 999, -4, 'x'] }]) });
    const { context, page } = await openApp(browser, base, { gemini: g, config: CONFIG });
    await page.fill('#recordNotesInput', evil);
    await importAudio(page);
    await waitNotes(page);
    await page.click('#tabNotesBtn');
    await page.waitForTimeout(300);
    assert(await page.evaluate(() => window.__xss) === undefined, 'contenu de note exécuté');
    assert(/<img src=x/.test(await page.textContent('#notesCards')), 'le texte de la puce doit s’afficher tel quel');
    const rec = await page.evaluate(() => state.activeRecording);
    assert(JSON.stringify(rec.notes_result.items[0].refs) === '[1]', `références hors limites conservées : ${rec.notes_result.items[0].refs}`);
    await context.close();
  });

  await t.scenario('Sans puces : aucune consigne de notes, aucun résultat, onglet vide', async () => {
    const g = gemini();
    const { context, page } = await openApp(browser, base, { gemini: g, config: CONFIG });
    const rec = await importAudio(page);
    assert(!/Notes prises par l'utilisateur/.test(prompt(g.analyses[0])), 'consigne de notes sans puces');
    assert(!rec.notes && !rec.notes_result, 'notes inattendues');
    assert(rec.summary.executive === ANALYSIS.summary.executive, 'synthèse inchangée');
    await page.click('#tabNotesBtn');
    assert(/Aucune note/.test(await page.textContent('#notesCards')), 'message d’onglet vide');
    await context.close();
  });

  await t.scenario('Import avec puces saisies, modification après coup, relance : indication et application', async () => {
    let out = NOTES_OUT.slice(0, 2);
    const g = gemini({ analysis: () => withNotes(out) });
    const { context, page } = await openApp(browser, base, { gemini: g, config: CONFIG });
    await page.fill('#recordNotesInput', 'budget ok ??\ndevis Bob vendredi');
    await importAudio(page, track('reunion.wav'));
    await waitNotes(page);
    let rec = await page.evaluate(() => state.activeRecording);
    assert(rec.notes.length === 2 && rec.notes.every(n => n.t === null), `puces importées sans horodatage : ${JSON.stringify(rec.notes)}`);
    assert(!/\[\d\d:\d\d\] budget/.test(prompt(g.analyses[0])), 'une puce sans horodatage ne doit pas en porter dans la consigne');
    await page.click('#tabNotesBtn');
    assert(!(await page.isVisible('#notesStale')), 'indication « modifié » affichée à tort');
    // Modification après coup : la puce inchangée garde sa valeur, la nouvelle est ajoutée
    await page.fill('#detailNotesInput', 'budget ok ??\ndevis Bob vendredi\nAlice 500 euros');
    await page.dispatchEvent('#detailNotesInput', 'change');
    await page.waitForFunction(() => state.activeRecording.notes && state.activeRecording.notes.length === 3);
    assert(await page.isVisible('#notesStale'), 'indication « modifié depuis la dernière analyse » absente');
    // Relance : les trois puces sont prises en compte, l'indication disparaît
    out = NOTES_OUT.slice(0, 3);
    await page.click('#reprocessBtn');
    await page.waitForFunction(() => state.activeRecording.notes_result && state.activeRecording.notes_result.items.length === 3, null, { timeout: 20000 });
    await waitAnalysed(page);
    assert(/3\. Alice 500 euros/.test(prompt(g.analyses[g.analyses.length - 1])), 'la relance doit envoyer les trois puces');
    assert(!(await page.isVisible('#notesStale')), 'indication « modifié » encore affichée après relance');
    await context.close();
  });

  await t.scenario('Brouillon local : récupéré après rechargement ; avertissement avant de quitter pendant un enregistrement', async () => {
    const { context, page } = await openApp(browser, base, { gemini: gemini(), config: CONFIG });
    await page.fill('#recordNotesInput', 'point un\npoint deux');
    await page.waitForTimeout(700);
    await page.reload();
    await page.waitForFunction(() => typeof state !== 'undefined' && state.config);
    assert(await page.isVisible('#notesDraftBanner') && /2 puces/.test(await page.textContent('#notesDraftText')), 'brouillon non proposé');
    assert(await page.inputValue('#recordNotesInput') === '', 'le brouillon ne doit pas être appliqué sans demande');
    await page.click('#notesDraftRestore');
    assert(await page.inputValue('#recordNotesInput') === 'point un\npoint deux', 'brouillon non restauré');
    await page.waitForTimeout(700);
    await page.reload();
    await page.waitForFunction(() => typeof state !== 'undefined' && state.config);
    await page.click('#notesDraftDiscard');
    assert(!(await page.isVisible('#notesDraftBanner')) && await page.evaluate(() => localStorage.getItem('voxai:notes-draft')) === null, 'brouillon non supprimé');
    // Avertissement de fermeture : seulement pendant un enregistrement
    const idle = await page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
    await page.click('#mainRecordBtn');
    await page.waitForFunction(() => state.isRecording);
    const recording_ = await page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
    assert(idle === false && recording_ === true, `avertissement de fermeture : repos ${idle}, enregistrement ${recording_}`);
    await page.click('#cancelRecordBtn');
    await context.close();
  });

  await t.scenario('Marqueurs : lecture de « ! », « ? » et « @nom »', async () => {
    const { context, page } = await openApp(browser, base, { gemini: gemini(), config: CONFIG });
    const cases = [
      ['! budget phase 2', true, false, [], 'budget phase 2'],
      ['budget ok ??', false, true, [], 'budget ok'],
      ['?! date de livraison', true, true, [], 'date de livraison'],
      ['@Bob envoyer le devis', false, false, ['Bob'], 'envoyer le devis'],
      ['!@Bob envoyer le devis', true, false, ['Bob'], 'envoyer le devis'],
      ['! @Bob, @Alice : relire le contrat ?', true, true, ['Bob', 'Alice'], 'relire le contrat'],
      ['envoyer le devis @Marie_Dupont', false, false, ['Marie Dupont'], 'envoyer le devis'],
      ['caler un point avec @Élodie', false, false, ['Élodie'], 'caler un point avec Élodie'],
      ['écrire à bob@corp.test', false, false, [], 'écrire à bob@corp.test'],
      ['voir a!b et c?d au milieu', false, false, [], 'voir a!b et c?d au milieu'],
      ['@Bob', false, false, ['Bob'], ''],
      ['???', false, true, [], '']
    ];
    for (const [text, important, question, people, task] of cases) {
      const m = await page.evaluate(x => window.VoxNotes.markers(x), text);
      assert(JSON.stringify(m) === JSON.stringify({ important, question, people, task }), `« ${text} » : ${JSON.stringify(m)}`);
    }
    await context.close();
  });

  await t.scenario('Marqueurs : consigne, pastilles, et chaque « @nom » dans le plan d’action sans doublon', async () => {
    const analysis = withNotes([
      { n: 1, found: true, text: 'Le budget est validé.', refs: [3] },
      { n: 2, found: true, text: 'Bob envoie le devis vendredi.', refs: [2] },
      { n: 3, found: true, text: 'Claire relit le point projet.', refs: [1] },
      { n: 4, found: false, text: '', refs: [] }, { n: 5, found: false, text: '', refs: [] }, { n: 6, found: false, text: '', refs: [] }
    ]);
    analysis.summary = { ...ANALYSIS.summary, action_items: [
      { task: 'Envoyer le devis', assignee: 'Bob Martin', deadline: '2026-11-27', refs: [2] },                 // rattachée par les mots, nom complet gardé
      { task: 'Relire la synthèse', assignee: 'Non assigné', deadline: 'À définir', refs: [1], note: 3 },      // rattachée par le numéro
      { task: 'Réserver la salle', assignee: 'Alice', deadline: 'À définir', refs: [1], from_note: true }      // étrangère aux notes
    ] };
    const g = gemini({ analysis: () => analysis });
    const { context, page } = await openApp(browser, base, { gemini: g, config: CONFIG });
    await page.fill('#recordNotesInput', '! budget ?\n@Bob devis vendredi\n@Claire relecture\n@David <b>prévenir</b> le client\n@Bob appeler la banque\n@Alice');
    await importAudio(page);
    await waitNotes(page);
    const p = prompt(g.analyses[0]);
    assert(/1\. ! budget \? \(marqué : important ; à confirmer\)/.test(p) && /2\. @Bob devis vendredi \(marqué : action pour Bob\)/.test(p), `consigne : ${p.slice(-1800)}`);
    assert(/Sens des marques/.test(p), 'explication des marques absente');
    const rec = await page.evaluate(() => state.activeRecording);
    const got = rec.summary.action_items.map(a => [a.task, a.assignee, a.from_note === true]);
    assert(JSON.stringify(got) === JSON.stringify([
      ['Envoyer le devis', 'Bob Martin', true], ['Relire la synthèse', 'Claire', true], ['Réserver la salle', 'Alice', false],
      ['<b>prévenir</b> le client', 'David', true], ['Appeler la banque', 'Bob', true]
    ]), `plan d'action : ${JSON.stringify(got)}`);
    assert(rec.summary.action_items[0].deadline === '2026-11-27', 'échéance de l’IA perdue');
    // « Claire » n'est jamais prononcée mais vient de l'utilisateur : la note n'est pas « à vérifier »
    assert(rec.notes_result.items[2].status === 'ok', `note de Claire : ${JSON.stringify(rec.notes_result.items[2])}`);
    assert(await page.locator('#summaryActions .from-note').count() === 4, 'pastilles « Mes notes » du plan d’action');
    assert(await page.locator('#summaryActions b').count() === 0, 'puce interprétée comme du HTML dans le plan d’action');
    await page.click('#tabNotesBtn');
    const cards = await page.$$eval('#notesCards > div', els => els.map(e => e.textContent));
    assert(/important/.test(cards[0]) && /à confirmer/.test(cards[0]) && /👤 Bob/.test(cards[1]), `cartes : ${cards}`);
    // L'origine survit à une correction de la synthèse proposée sans ce champ
    const kept = await page.evaluate(async () => {
      const s = JSON.parse(JSON.stringify(state.activeRecording.summary));
      s.action_items.forEach(a => { delete a.from_note; });
      const r = await fetch(`/api/recordings/${state.activeRecording.id}/summary`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ summary: s }) });
      return (await r.json()).summary.action_items.filter(a => a.from_note).length;
    });
    assert(kept === 4, `origine conservée après correction : ${kept}`);
    assert(page.jsErrors.length === 0, `erreurs : ${page.jsErrors}`);
    await context.close();
  });

  await t.scenario('Sans marqueur : ni explication des marques, ni action ajoutée', async () => {
    const g = gemini({ analysis: () => withNotes(NOTES_OUT.slice(0, 1)) });
    const { context, page } = await openApp(browser, base, { gemini: g, config: CONFIG });
    await page.fill('#recordNotesInput', 'budget ok');
    await importAudio(page);
    await waitNotes(page);
    assert(!/marqué :|Sens des marques/.test(prompt(g.analyses[0])), 'consigne de marques sans marqueur');
    const actions = (await page.evaluate(() => state.activeRecording)).summary.action_items;
    assert(actions.length === 1 && !('from_note' in actions[0]), `plan d'action modifié : ${JSON.stringify(actions)}`);
    await context.close();
  });

  await t.scenario('Limites : 60 puces et 4000 caractères, compteur', async () => {
    const { context, page } = await openApp(browser, base, { gemini: gemini(), config: CONFIG });
    await page.fill('#recordNotesInput', Array.from({ length: 70 }, (_, i) => `p${i + 1}`).join('\n'));
    const lines = (await page.inputValue('#recordNotesInput')).split('\n').filter(Boolean);
    assert(lines.length === 60 && lines[59] === 'p60', `puces conservées : ${lines.length}`);
    assert(/60\/60/.test(await page.textContent('#recordNotesCounter')), `compteur : ${await page.textContent('#recordNotesCounter')}`);
    assert((await page.getAttribute('#recordNotesCounter', 'class')).includes('amber'), 'compteur non mis en alerte près de la limite');
    await page.focus('#recordNotesInput');
    await page.press('#recordNotesInput', 'Control+End');
    await page.keyboard.press('Enter');
    assert((await page.inputValue('#recordNotesInput')).split('\n').length === 60, 'Entrée doit être bloquée à 60 puces');
    await page.fill('#recordNotesInput', 'x'.repeat(5000));
    assert((await page.inputValue('#recordNotesInput')).length <= 4000, 'plus de 4000 caractères acceptés');
    // Côté base : mêmes plafonds, même pour une requête directe
    const stored = await page.evaluate(async () => {
      const r = await fetch('/api/recordings/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Limites' }) });
      const { id } = await r.json();
      const body = Array.from({ length: 80 }, (_, i) => ({ t: i, text: `puce ${i}` }));
      const n = await fetch(`/api/recordings/${id}/notes`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ notes: body }) }).then(x => x.json());
      return n.notes.length;
    });
    assert(stored === 60, `plafond côté base : ${stored}`);
    await context.close();
  });

  await t.scenario('Sauvegarde .voxai : notes et résultats conservés à la restauration', async () => {
    const g = gemini({ analysis: () => withNotes() });
    const { context, page } = await openApp(browser, base, { gemini: g, config: CONFIG });
    await page.fill('#recordNotesInput', 'budget ok ??\ndevis Bob vendredi\nAlice 500 euros\nsujet jamais abordé');
    const rec = await importAudio(page);
    await waitNotes(page);
    await page.evaluate(() => openSettingsModal());
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#backupExportBtn')]);
    const file = path.join(tmp, dl.suggestedFilename());
    await dl.saveAs(file);
    await page.evaluate(id => fetch('/api/recordings/' + id, { method: 'DELETE' }), rec.id);
    await page.evaluate(() => loadRecordings());
    await page.setInputFiles('#backupImportInput', file);
    await page.waitForFunction(() => state.recordings.length === 1);
    const back = await recording(page, rec.id);
    assert(back.notes.length === 4 && back.notes_result.items.length === 4, `notes restaurées : ${JSON.stringify(back.notes)}`);
    assert(back.notes_result.items.map(i => i.status).join() === 'ok,ok,check,missing', 'statuts non conservés');
    assert(page.jsErrors.length === 0, `erreurs : ${page.jsErrors}`);
    await context.close();
  });

  await browser.close();
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  t.finish();
})();

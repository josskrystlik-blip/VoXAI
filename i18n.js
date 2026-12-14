/**
 * VoxAI - Langue de l'interface.
 *
 * Le français est la langue source : les textes de l'application sont écrits en français, et chaque
 * fichier de langue (lang/en.js…) donne la traduction de chaque texte français. Ajouter une langue =
 * ajouter un fichier lang/xx.js qui appelle VoxI18n.register('xx', 'Nom', { 'Texte français': 'Translation' }).
 *
 * Les textes variables s'écrivent avec des repères {0}, {1}… dans le fichier de langue :
 *   'Téléchargement : {0}': 'Download: {0}'
 *
 * Traduction du DOM : les textes et attributs (placeholder, title, aria-label, alt) sont traduits au
 * chargement, puis à chaque modification de la page. Un texte absent du fichier reste en français.
 * Les contenus de l'utilisateur et de l'IA (transcriptions, synthèses, titres, conversations)
 * ne sont jamais traduits : ils portent l'attribut data-no-i18n.
 *
 * Chargé avant les autres scripts (fichier séparé : politique CSP stricte, pas de script en ligne).
 */
(function () {
  'use strict';

  const KEY = 'voxai_ui_lang';
  const SOURCE = 'fr';
  const LOCALES = { fr: 'fr-FR', en: 'en-GB' };
  const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE']);

  const langs = { [SOURCE]: { name: 'Français', exact: new Map(), patterns: [] } };
  let current = SOURCE;
  let observer = null;
  let missing = null; // collecte des textes non traduits (tests)

  const norm = (s) => String(s).replace(/\s+/g, ' ').trim();

  function register(code, name, dict) {
    const exact = new Map();
    const patterns = [];
    const byKey = new Map();
    for (const [fr, tr] of Object.entries(dict || {})) {
      const key = norm(fr);
      byKey.set(key, tr);
      if (/\{\d+\}/.test(key)) {
        const re = new RegExp('^' + key.split(/(\{\d+\})/).map(p => /^\{\d+\}$/.test(p) ? '(.*?)' : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('') + '$');
        patterns.push({ re, order: (key.match(/\{(\d+)\}/g) || []).map(m => Number(m.slice(1, -1))), tr });
      } else {
        exact.set(key, tr);
      }
    }
    langs[code] = { name, exact, patterns, byKey };
    if (code === current) applyAll();
  }

  /** Traduit un texte français (sans blancs en trop) ; renvoie null s'il n'y a pas de traduction. */
  function lookup(text) {
    const l = langs[current];
    if (!l || current === SOURCE) return null;
    const hit = l.exact.get(text);
    if (hit !== undefined) return hit;
    for (const p of l.patterns) {
      const m = p.re.exec(text);
      if (m) {
        const vals = {};
        p.order.forEach((n, i) => { vals[n] = m[i + 1]; });
        // Les valeurs capturées peuvent elles-mêmes être des textes connus (ex. un mois, un statut)
        return p.tr.replace(/\{(\d+)\}/g, (_, n) => (vals[n] != null ? (lookupLoose(vals[n]) ?? vals[n]) : ''));
      }
    }
    return null;
  }

  /** Traduit un texte en conservant les symboles (emoji, ponctuation) qui l'entourent. */
  function lookupLoose(key) {
    const direct = lookup(key);
    if (direct != null) return direct;
    const m = /^([^\p{L}\p{N}{]*)([\s\S]*?)([^\p{L}\p{N}}]*)$/u.exec(key);
    if (!m || (!m[1] && !m[3]) || !m[2]) return null;
    const core = lookup(m[2]);
    return core == null ? null : m[1] + core + m[3];
  }

  /** Traduction d'un texte depuis le code : t('Téléchargement : {0}', nom). */
  function t(fr, ...args) {
    const filled = (s) => String(s).replace(/\{(\d+)\}/g, (_, n) => (args[n] != null ? args[n] : ''));
    const l = langs[current];
    const hit = current !== SOURCE && l ? l.byKey.get(norm(fr)) : undefined;
    return filled(hit !== undefined ? hit : fr);
  }

  function translateText(node) {
    const raw = node.nodeValue;
    if (node.__voxWritten === raw) return; // notre propre écriture
    const key = norm(raw);
    if (!key || !/[A-Za-zÀ-ÿ]/.test(key)) { node.__voxFr = undefined; return; }
    node.__voxFr = raw;
    const tr = lookupLoose(key);
    if (tr == null) { if (missing && current !== SOURCE) missing.add(key); return; }
    const lead = raw.match(/^\s*/)[0], trail = raw.match(/\s*$/)[0];
    node.__voxWritten = lead + tr + trail;
    node.nodeValue = node.__voxWritten;
  }

  function translateAttr(el, name) {
    const raw = el.getAttribute(name);
    if (raw == null) return;
    const written = el.__voxWritten && el.__voxWritten[name];
    if (written === raw) return;
    const key = norm(raw);
    el.__voxFrAttrs = el.__voxFrAttrs || {};
    el.__voxFrAttrs[name] = raw;
    const tr = key ? lookupLoose(key) : null;
    if (tr == null) { if (missing && key && current !== SOURCE && /[A-Za-zÀ-ÿ]/.test(key)) missing.add(key); return; }
    el.__voxWritten = el.__voxWritten || {};
    el.__voxWritten[name] = tr;
    el.setAttribute(name, tr);
  }

  const skipped = (el) => !el || SKIP_TAGS.has(el.tagName) || (el.closest && el.closest('[data-no-i18n]'));

  function translateTree(root) {
    if (!root) return;
    if (root.nodeType === 3) { if (!skipped(root.parentElement)) translateText(root); return; }
    if (root.nodeType !== 1 || skipped(root)) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    const nodes = [root];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const n of nodes) {
      if (n.nodeType === 3) { if (!skipped(n.parentElement)) translateText(n); continue; }
      if (skipped(n)) continue;
      for (const a of ATTRS) if (n.hasAttribute(a)) translateAttr(n, a);
    }
  }

  /** Retour au français : textes et attributs d'origine. */
  function restoreTree(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    const nodes = [root];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const n of nodes) {
      if (n.nodeType === 3) {
        if (n.__voxFr !== undefined && n.__voxWritten === n.nodeValue) { n.nodeValue = n.__voxFr; }
        n.__voxWritten = undefined;
      } else if (n.__voxFrAttrs) {
        for (const [name, v] of Object.entries(n.__voxFrAttrs)) {
          if (n.__voxWritten && n.__voxWritten[name] === n.getAttribute(name)) n.setAttribute(name, v);
        }
        n.__voxWritten = undefined;
      }
    }
  }

  function onMutations(records) {
    if (current === SOURCE) return;
    for (const r of records) {
      if (r.type === 'childList') r.addedNodes.forEach(translateTree);
      else if (r.type === 'characterData') { if (!skipped(r.target.parentElement)) translateText(r.target); }
      else if (r.type === 'attributes' && !skipped(r.target)) translateAttr(r.target, r.attributeName);
    }
  }

  function applyAll() {
    if (!document.body) return;
    document.documentElement.lang = current;
    if (current === SOURCE) {
      restoreTree(document.documentElement);
      if (document.__voxTitle) document.title = document.__voxTitle;
    } else {
      if (!document.__voxTitle) document.__voxTitle = document.title;
      const title = lookupLoose(norm(document.__voxTitle));
      if (title != null) document.title = title;
      translateTree(document.body);
    }
    document.dispatchEvent(new CustomEvent('voxai:language', { detail: current }));
  }

  function startObserver() {
    if (observer || !document.body) return;
    observer = new MutationObserver(onMutations);
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }

  /** Langue du navigateur parmi celles disponibles (français par défaut). */
  function detect() {
    const prefs = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || SOURCE]);
    for (const p of prefs) {
      const base = String(p).toLowerCase().split('-')[0];
      if (langs[base]) return base;
    }
    return SOURCE;
  }

  function stored() { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } }

  /** Langue à appliquer pour un réglage : '' (automatique) ou le code d'une langue. */
  function resolve(setting) {
    const code = String(setting || '').toLowerCase();
    return langs[code] ? code : detect();
  }

  /** Applique la langue du réglage ('' = automatique) et la mémorise pour le prochain chargement. */
  function setLanguage(setting) {
    try { if (setting) localStorage.setItem(KEY, setting); else localStorage.removeItem(KEY); } catch { /* stockage indisponible */ }
    const next = resolve(setting);
    if (next === current) return;
    current = next;
    applyAll();
  }

  /** Initialisation : langue mémorisée, sinon celle du navigateur. */
  function init() {
    current = resolve(stored());
    startObserver();
    applyAll();
  }

  window.VoxI18n = {
    register, t, setLanguage, detect, resolve, init,
    get lang() { return current; },
    get locale() { return LOCALES[current] || current; },
    get stored() { return stored(); },
    available() { return Object.entries(langs).map(([code, l]) => ({ code, name: l.name })); },
    /** Tests : active/lit la collecte des textes sans traduction. */
    collectMissing(on = true) { missing = on ? new Set() : null; return missing; },
    missing() { return missing ? [...missing] : []; }
  };

  // Les fichiers de langue sont chargés juste après ce script : l'initialisation attend le DOM
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

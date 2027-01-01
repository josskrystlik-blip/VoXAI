/**
 * VoxAI — Fichiers de référence locaux (par série et par réunion).
 *
 * - Formats pris en charge : .txt, .md, .csv, .json (UTF-8, repli windows-1252) et .pdf texte.
 * - Extraction 100 % locale dans le navigateur via pdf.js embarqué dans vendor/pdf/ (aucun CDN).
 * - Découpage en morceaux par page / section prêt pour BM25 (et d'éventuels embeddings futurs).
 * - Pastilles de citation cliquables [📄 nom, p. X] avec aperçu modal sécurisé (DOM échappé).
 */
(function () {
  'use strict';

  const MAX_BYTES = 10 * 1024 * 1024;
  const MAX_CHARS = 500000;
  const CHUNK_SIZE = 1200;
  const CHUNK_OVERLAP = 150;
  const TEXT_EXTS = new Set(['txt', 'md', 'csv', 'json']);
  const ALLOWED_EXTS = new Set(['txt', 'md', 'csv', 'json', 'pdf']);

  const $ = (id) => document.getElementById(id);
  const tr = (s, ...args) => (window.VoxI18n ? VoxI18n.t(s, ...args) : s.replace(/\{(\d+)\}/g, (_, n) => args[n]));
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fmtSize = (n) => {
    if (!n) return '0 o';
    if (n < 1024) return `${n} o`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} Ko`;
    return `${(n / (1024 * 1024)).toFixed(1)} Mo`;
  };

  let pdfLibPromise = null;
  async function loadPdfLib() {
    if (pdfLibPromise) return pdfLibPromise;
    pdfLibPromise = (async () => {
      const modUrl = new URL('vendor/pdf/pdf.min.js', location.href).href;
      const workerUrl = new URL('vendor/pdf/pdf.worker.min.js', location.href).href;
      const pdfjs = await import(modUrl);
      if (pdfjs.GlobalWorkerOptions) {
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      }
      return pdfjs;
    })().catch((err) => {
      pdfLibPromise = null;
      throw err;
    });
    return pdfLibPromise;
  }

  function decodeTextBuffer(buffer) {
    const bytes = new Uint8Array(buffer);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      try {
        return new TextDecoder('windows-1252').decode(bytes);
      } catch {
        return new TextDecoder('utf-8').decode(bytes);
      }
    }
  }

  function chunkPages(pages) {
    const chunks = [];
    let total = 0;
    for (const { page, text } of pages) {
      const normalized = String(text || '').replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
      if (!normalized) continue;
      let start = 0;
      while (start < normalized.length && total < MAX_CHARS) {
        let end = Math.min(normalized.length, start + CHUNK_SIZE);
        if (end < normalized.length) {
          const paraBreak = normalized.lastIndexOf('\n\n', end);
          const sentBreak = normalized.lastIndexOf('. ', end);
          if (paraBreak > start + CHUNK_SIZE * 0.55) end = paraBreak + 1;
          else if (sentBreak > start + CHUNK_SIZE * 0.6) end = sentBreak + 1;
        }
        const slice = normalized.slice(start, end).trim();
        if (slice) {
          const clipped = slice.slice(0, MAX_CHARS - total);
          chunks.push({ index: chunks.length, page: page || null, text: clipped });
          total += clipped.length;
        }
        if (end >= normalized.length) break;
        start = Math.max(end - CHUNK_OVERLAP, start + 1);
      }
    }
    return { chunks, charCount: total };
  }

  async function extractPdfPages(arrayBuffer) {
    const pdfjs = await loadPdfLib();
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(arrayBuffer),
      useSystemFonts: true,
      isEvalSupported: false,
      disableFontFace: true
    });
    const doc = await loadingTask.promise;
    const pages = [];
    let hasText = false;
    try {
      for (let p = 1; p <= doc.numPages; p++) {
        const page = await doc.getPage(p);
        const content = await page.getTextContent();
        let line = '';
        let lastY = null;
        for (const item of content.items) {
          if (!item || typeof item.str !== 'string') continue;
          const y = item.transform ? Math.round(item.transform[5]) : null;
          if (lastY !== null && y !== null && Math.abs(y - lastY) > 6) line += '\n';
          else if (line && !line.endsWith('\n') && !line.endsWith(' ') && item.str && !item.str.startsWith(' ')) line += ' ';
          line += item.str;
          lastY = y;
        }
        const cleaned = line.trim();
        if (cleaned) {
          hasText = true;
          pages.push({ page: p, text: cleaned });
        }
      }
    } finally {
      if (doc.destroy) await doc.destroy().catch(() => {});
    }
    if (!hasText) {
      throw new Error(tr('PDF sans texte extractible (document scanné ou image non pris en charge).'));
    }
    return { pages, pageCount: doc.numPages };
  }

  async function extractFile(file) {
    if (!file) throw new Error(tr('Fichier manquant.'));
    const ext = String(file.name.split('.').pop() || '').toLowerCase();
    if (!ALLOWED_EXTS.has(ext)) {
      throw new Error(tr('Format non pris en charge (.txt, .md, .csv, .json, .pdf uniquement).'));
    }
    if (file.size > MAX_BYTES) {
      throw new Error(tr('Fichier trop volumineux (limite : 10 Mo).'));
    }
    const buffer = await file.arrayBuffer();
    let pages = [];
    let pageCount = 1;
    if (ext === 'pdf') {
      const pdf = await extractPdfPages(buffer);
      pages = pdf.pages;
      pageCount = pdf.pageCount;
    } else if (TEXT_EXTS.has(ext)) {
      const raw = decodeTextBuffer(buffer);
      if (!raw.trim()) throw new Error(tr('Le fichier est vide.'));
      pages = [{ page: null, text: raw }];
    }
    const { chunks, charCount } = chunkPages(pages);
    if (!chunks.length) throw new Error(tr('Aucun texte lisible n’a été extrait de ce fichier.'));
    return {
      name: file.name,
      ext,
      file_size: file.size,
      page_count: pageCount,
      char_count: charCount,
      chunks
    };
  }

  async function apiList(ownerType, ownerId, includeSeries = false) {
    if (!ownerId) return [];
    const params = new URLSearchParams({ owner_type: ownerType, owner_id: ownerId });
    if (includeSeries) params.set('include_series', '1');
    const res = await window.voxFetch(`/api/ref-files?${params.toString()}`);
    return res.ok ? res.json() : [];
  }

  async function apiAdd(ownerType, ownerId, file) {
    const extracted = await extractFile(file);
    const res = await window.voxFetch('/api/ref-files', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ owner_type: ownerType, owner_id: ownerId, ...extracted })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || tr('Import impossible.'));
    return data;
  }

  async function apiRemove(id) {
    const res = await window.voxFetch(`/api/ref-files/${encodeURIComponent(id)}`, { method: 'DELETE' });
    return res.ok;
  }

  function renderFileList(container, files, currentOwnerType, onDelete) {
    if (!container) return;
    if (!files.length) {
      container.innerHTML = `<p class="text-[11px] text-slate-500 py-1">${esc(tr('Aucun fichier de référence. Ajoutez des .txt, .md, .csv, .json ou .pdf texte.'))}</p>`;
      return;
    }
    container.innerHTML = files.map(f => {
      const inherited = currentOwnerType === 'recording' && f.owner_type === 'series';
      const meta = [
        f.ext.toUpperCase(),
        fmtSize(f.file_size),
        f.ext === 'pdf' && f.page_count ? tr('{0} p.', f.page_count) : ''
      ].filter(Boolean).join(' · ');
      return `<div class="ref-file-row">
        <div class="ref-file-icon" aria-hidden="true">${f.ext === 'pdf' ? 'PDF' : f.ext.toUpperCase()}</div>
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="text-xs font-medium text-slate-200 truncate" data-no-i18n title="${esc(f.name)}">${esc(f.name)}</span>
            ${inherited ? `<span class="ref-scope-badge" title="${esc(tr('Hérité de la série'))}">${esc(tr('Série'))}</span>` : ''}
          </div>
          <div class="text-[10px] text-slate-500 font-mono">${esc(meta)}</div>
        </div>
        ${inherited
          ? ''
          : `<button type="button" class="ref-file-del" data-ref-del="${esc(f.id)}" title="${esc(tr('Retirer ce fichier'))}" aria-label="${esc(tr('Retirer {0}', f.name))}">
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>
            </button>`}
      </div>`;
    }).join('');
    container.querySelectorAll('[data-ref-del]').forEach(btn => {
      btn.addEventListener('click', () => onDelete(btn.dataset.refDel));
    });
  }

  // ---------------------------------------------------------------------------
  // Panneau de fichiers de la fiche enregistrement
  // ---------------------------------------------------------------------------
  let activeRecId = null;

  async function refreshRecordingPanel(recId) {
    activeRecId = recId || (typeof state !== 'undefined' && state.activeRecording ? state.activeRecording.id : null);
    const listEl = $('detailRefFilesList');
    const countEl = $('detailRefCount');
    const badgeEl = $('detailRefBtnCount');
    if (!activeRecId) {
      if (listEl) listEl.innerHTML = '';
      if (countEl) countEl.textContent = '0';
      if (badgeEl) { badgeEl.textContent = '0'; badgeEl.classList.add('hidden'); }
      return;
    }
    const files = await apiList('recording', activeRecId, true);
    if (countEl) countEl.textContent = String(files.length);
    if (badgeEl) {
      badgeEl.textContent = String(files.length);
      badgeEl.classList.toggle('hidden', files.length === 0);
    }
    renderFileList(listEl, files, 'recording', async (id) => {
      await apiRemove(id);
      await refreshRecordingPanel(activeRecId);
      if (typeof showToast === 'function') showToast(tr('Fichier retiré'), '🗑️');
    });
  }

  async function handleFileUpload(fileList, ownerType, ownerId, statusEl, onDone) {
    if (!ownerId || !fileList || !fileList.length) return;
    if (statusEl) { statusEl.className = 'text-[11px] text-amber-400'; statusEl.textContent = tr('Extraction du texte en cours…'); }
    let ok = 0;
    const errors = [];
    for (const file of Array.from(fileList)) {
      try {
        await apiAdd(ownerType, ownerId, file);
        ok++;
      } catch (err) {
        errors.push(`${file.name} : ${err.message}`);
      }
    }
    if (statusEl) {
      if (errors.length) {
        statusEl.className = 'text-[11px] text-rose-400';
        statusEl.textContent = errors.join(' · ');
      } else {
        statusEl.className = 'text-[11px] text-emerald-400';
        statusEl.textContent = tr('{0} fichier(s) ajouté(s).', ok);
      }
    }
    if (typeof showToast === 'function') {
      if (errors.length && !ok) showToast(errors[0], '⚠️');
      else if (ok) showToast(tr('{0} fichier(s) de référence ajouté(s)', ok), '📄');
    }
    if (onDone) await onDone();
  }

  // ---------------------------------------------------------------------------
  // Panneau de fichiers de la série
  // ---------------------------------------------------------------------------
  let activeSeriesId = null;

  async function refreshSeriesPanel(seriesId) {
    activeSeriesId = seriesId || null;
    const wrap = $('seriesRefSection');
    const listEl = $('seriesRefFilesList');
    const statusEl = $('seriesRefStatus');
    if (statusEl) statusEl.textContent = '';
    if (!wrap) return;
    wrap.classList.toggle('hidden', !activeSeriesId);
    if (!activeSeriesId) { if (listEl) listEl.innerHTML = ''; return; }
    const files = await apiList('series', activeSeriesId, false);
    renderFileList(listEl, files, 'series', async (id) => {
      await apiRemove(id);
      await refreshSeriesPanel(activeSeriesId);
      if (activeRecId) await refreshRecordingPanel(activeRecId);
      if (typeof showToast === 'function') showToast(tr('Fichier retiré'), '🗑️');
    });
  }

  async function countForSeries(seriesId) {
    const files = await apiList('series', seriesId, false);
    return files.length;
  }

  // ---------------------------------------------------------------------------
  // Pastilles de citation cliquables & aperçu modal sécurisé
  // ---------------------------------------------------------------------------
  const CITE_RE = /\[(?:\s*📄\s*|Fichier\s*:\s*)([^\]\n,]{1,180}?)(?:\s*,\s*p\.?\s*(\d{1,4}))?\s*\]/gi;

  function linkifyCitations(root) {
    if (!root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || (!node.nodeValue.includes('📄') && !node.nodeValue.includes('Fichier'))) return NodeFilter.FILTER_REJECT;
        const p = node.parentElement;
        if (!p || p.closest('button, code, pre, a')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const text = node.nodeValue;
      CITE_RE.lastIndex = 0;
      if (!CITE_RE.test(text)) continue;
      CITE_RE.lastIndex = 0;
      const frag = document.createDocumentFragment();
      let last = 0;
      let m;
      while ((m = CITE_RE.exec(text)) !== null) {
        if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
        const name = m[1].trim();
        const page = m[2] ? parseInt(m[2], 10) : null;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ref-cite-pill';
        btn.setAttribute('data-no-i18n', '');
        btn.textContent = page ? `${name} · p. ${page}` : name;
        btn.title = tr('Voir l’extrait source : {0}', name);
        btn.addEventListener('click', () => openCitationPreview(name, page));
        frag.appendChild(btn);
        last = m.index + m[0].length;
      }
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      node.parentNode.replaceChild(frag, node);
    }
  }

  function closePreview() {
    const modal = $('refPreviewModal');
    if (!modal) return;
    modal.classList.add('hidden');
    modal.style.display = 'none';
  }

  async function openCitationPreview(name, page) {
    const modal = $('refPreviewModal');
    if (!modal) return;
    const rec = typeof state !== 'undefined' ? state.activeRecording : null;
    const params = new URLSearchParams({ name });
    if (page) params.set('page', String(page));
    if (rec && rec.id) params.set('recording_id', rec.id);
    if (rec && rec.series_id) params.set('series_id', rec.series_id);

    $('refPreviewTitle').textContent = name;
    $('refPreviewMeta').textContent = page ? tr('Page {0}', page) : tr('Document de référence');
    $('refPreviewBody').textContent = tr('Chargement de l’extrait…');
    modal.classList.remove('hidden');
    modal.style.display = 'flex';

    try {
      const res = await window.voxFetch(`/api/ref-files/excerpt?${params.toString()}`);
      if (!res.ok) {
        $('refPreviewBody').textContent = tr('Ce fichier n’est plus présent dans la base locale.');
        return;
      }
      const data = await res.json();
      $('refPreviewTitle').textContent = data.name;
      const scopeLabel = data.owner_type === 'series' ? tr('Série') : tr('Réunion');
      $('refPreviewMeta').textContent = [
        scopeLabel,
        data.page ? tr('Page {0}', data.page) : '',
        data.ext ? data.ext.toUpperCase() : ''
      ].filter(Boolean).join(' · ');
      $('refPreviewBody').textContent = data.excerpt || '';
    } catch (err) {
      $('refPreviewBody').textContent = err.message;
    }
  }

  function wireDropzone(zone, handler) {
    if (!zone) return;
    zone.addEventListener('dragover', (e) => {
      e.preventDefault();
      zone.classList.add('ref-drop-active');
    });
    zone.addEventListener('dragleave', () => zone.classList.remove('ref-drop-active'));
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('ref-drop-active');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
        handler(e.dataTransfer.files);
      }
    });
  }

  function toggleDetailDrawer(which) {
    const ctxPanel = $('detailContextPanel');
    const refPanel = $('detailRefPanel');
    const ctxBtn = $('detailContextToggle');
    const refBtn = $('detailRefToggle');
    if (which === 'context' && ctxPanel) {
      const open = ctxPanel.classList.toggle('hidden');
      if (!open && refPanel) refPanel.classList.add('hidden');
      if (ctxBtn) ctxBtn.setAttribute('aria-expanded', String(!open));
      if (refBtn) refBtn.setAttribute('aria-expanded', 'false');
    } else if (which === 'ref' && refPanel) {
      const open = refPanel.classList.toggle('hidden');
      if (!open && ctxPanel) ctxPanel.classList.add('hidden');
      if (refBtn) refBtn.setAttribute('aria-expanded', String(!open));
      if (ctxBtn) ctxBtn.setAttribute('aria-expanded', 'false');
      if (!open && activeRecId) refreshRecordingPanel(activeRecId);
    }
  }

  function syncContextDot() {
    const dot = $('detailContextDot');
    const input = $('detailContextInput');
    if (dot && input) dot.classList.toggle('hidden', !input.value.trim());
  }

  function init() {
    const ctxBtn = $('detailContextToggle');
    const refBtn = $('detailRefToggle');
    if (ctxBtn) ctxBtn.addEventListener('click', () => toggleDetailDrawer('context'));
    if (refBtn) refBtn.addEventListener('click', () => toggleDetailDrawer('ref'));

    const ctxInput = $('detailContextInput');
    if (ctxInput) ctxInput.addEventListener('input', syncContextDot);

    const detailInput = $('detailRefFileInput');
    if (detailInput) {
      detailInput.addEventListener('change', (e) => {
        const files = e.target.files;
        handleFileUpload(files, 'recording', activeRecId, $('detailRefStatus'), () => refreshRecordingPanel(activeRecId));
        e.target.value = '';
      });
    }
    wireDropzone($('detailRefDropzone'), (files) => {
      handleFileUpload(files, 'recording', activeRecId, $('detailRefStatus'), () => refreshRecordingPanel(activeRecId));
    });

    const seriesInput = $('seriesRefFileInput');
    if (seriesInput) {
      seriesInput.addEventListener('change', (e) => {
        const files = e.target.files;
        handleFileUpload(files, 'series', activeSeriesId, $('seriesRefStatus'), async () => {
          await refreshSeriesPanel(activeSeriesId);
          if (activeRecId) await refreshRecordingPanel(activeRecId);
        });
        e.target.value = '';
      });
    }
    wireDropzone($('seriesRefDropzone'), (files) => {
      handleFileUpload(files, 'series', activeSeriesId, $('seriesRefStatus'), async () => {
        await refreshSeriesPanel(activeSeriesId);
        if (activeRecId) await refreshRecordingPanel(activeRecId);
      });
    });

    const previewClose = $('refPreviewClose');
    const previewModal = $('refPreviewModal');
    if (previewClose) previewClose.addEventListener('click', closePreview);
    if (previewModal) {
      previewModal.addEventListener('click', (e) => {
        if (e.target === previewModal) closePreview();
      });
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && previewModal && !previewModal.classList.contains('hidden')) closePreview();
    });
  }

  window.VoxRefFiles = {
    extractFile,
    refreshRecordingPanel,
    refreshSeriesPanel,
    countForSeries,
    linkifyCitations,
    openCitationPreview,
    syncContextDot,
    refreshAll() {
      if (activeRecId) refreshRecordingPanel(activeRecId);
      if (activeSeriesId) refreshSeriesPanel(activeSeriesId);
      syncContextDot();
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

/**
 * Copie pdf.js (Apache-2.0) dans vendor/pdf pour extraire le texte des fichiers PDF
 * directement dans le navigateur, sans CDN ni envoi réseau.
 * Extension .js (et non .mjs) pour garantir un type MIME JavaScript sur tous les serveurs statiques.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pkgDir = path.join(root, 'node_modules', 'pdfjs-dist');
const outDir = path.join(root, 'vendor', 'pdf');

fs.mkdirSync(outDir, { recursive: true });
fs.copyFileSync(path.join(pkgDir, 'build', 'pdf.min.mjs'), path.join(outDir, 'pdf.min.js'));
fs.copyFileSync(path.join(pkgDir, 'build', 'pdf.worker.min.mjs'), path.join(outDir, 'pdf.worker.min.js'));
fs.copyFileSync(path.join(pkgDir, 'LICENSE'), path.join(outDir, 'LICENSE-pdfjs.txt'));

const version = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8')).version;
fs.writeFileSync(
  path.join(outDir, 'NOTICE.txt'),
  `Extracteur PDF du navigateur (hors CDN), copié par « npm run build:pdf ».\n\n` +
  `- pdfjs-dist ${version} : licence Apache-2.0 (voir LICENSE-pdfjs.txt)\n`
);
console.log(`pdf.js ${version} copié dans vendor/pdf`);

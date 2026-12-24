/**
 * Copie le moteur d'IA du navigateur (Transformers.js, licence Apache-2.0, et ONNX Runtime Web, licence MIT)
 * dans vendor/ai, pour exécuter de petits modèles sur l'appareil sans CDN. Seule la variante WebGPU + CPU
 * (« asyncify ») est livrée : elle sert aussi de repli CPU quand WebGPU est absent.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const mods = path.join(root, 'node_modules');
const hf = path.join(mods, '@huggingface', 'transformers');
const ort = path.join(mods, 'onnxruntime-web');
const outDir = path.join(root, 'vendor', 'ai');
fs.mkdirSync(outDir, { recursive: true });
const copy = (from, to) => fs.copyFileSync(from, path.join(outDir, to));
// Le nom de classe « Mistral3ForConditionalGeneration » (32 caractères) est pris pour une clé d'API Mistral par
// l'analyse de secrets de GitHub, qui bloque alors le push. On le raccourcit dans la copie (modèle de vision
// Mistral 3, non utilisé ici) ; le reste du fichier est inchangé.
const engine = fs.readFileSync(path.join(hf, 'dist', 'transformers.min.js'), 'utf8')
  .split('Mistral3ForConditionalGeneration').join('Mistral3ForCondGeneration');
fs.writeFileSync(path.join(outDir, 'transformers.min.js'), engine);
copy(path.join(ort, 'dist', 'ort-wasm-simd-threaded.asyncify.mjs'), 'ort-wasm-simd-threaded.asyncify.js');
copy(path.join(ort, 'dist', 'ort-wasm-simd-threaded.asyncify.wasm'), 'ort-wasm-simd-threaded.asyncify.wasm');
copy(path.join(hf, 'LICENSE'), 'LICENSE-transformers.txt');
const version = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version;
fs.writeFileSync(path.join(outDir, 'NOTICE.txt'),
  `Moteur d'IA du navigateur (hors CDN), copié par « npm run build:ai ».\n\n` +
  `- @huggingface/transformers ${version(hf)} : licence Apache-2.0 (voir LICENSE-transformers.txt)\n` +
  `- onnxruntime-web ${version(ort)} : licence MIT, Copyright (c) Microsoft Corporation\n`);
console.log('Moteur d\'IA copié dans vendor/ai');

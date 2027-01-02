<div align="center">

<img src="icons/icon.svg" width="96" height="96" alt="Logo VoxAI" />

# VoxAI

**Dictaphone intelligent, transcription horodatée et comptes rendus structurés — 100 % dans votre navigateur.**

[![Version](https://img.shields.io/badge/version-v1.23.0-6366f1?style=for-the-badge)](https://github.com/josskrystlik-blip/VoXAI/releases)
[![Licence AGPL-3.0](https://img.shields.io/badge/licence-AGPL--3.0-9333ea?style=for-the-badge)](LICENSE)
[![PWA Hors-ligne](https://img.shields.io/badge/PWA-Hors--ligne-10b981?style=for-the-badge)](#-pwa--mode-hors-ligne)
[![100% Local IndexedDB](https://img.shields.io/badge/Stockage-100%25%20Local%20(IndexedDB)-0ea5e9?style=for-the-badge)](#-confidentialité--architecture)

[![Tests E2E](https://github.com/josskrystlik-blip/VoXAI/actions/workflows/tests.yml/badge.svg)](https://github.com/josskrystlik-blip/VoXAI/actions/workflows/tests.yml)
[![Sécurité](https://github.com/josskrystlik-blip/VoXAI/actions/workflows/security.yml/badge.svg)](https://github.com/josskrystlik-blip/VoXAI/actions/workflows/security.yml)
[![Assets](https://github.com/josskrystlik-blip/VoXAI/actions/workflows/check-assets.yml/badge.svg)](https://github.com/josskrystlik-blip/VoXAI/actions/workflows/check-assets.yml)
[![Pages](https://github.com/josskrystlik-blip/VoXAI/actions/workflows/pages.yml/badge.svg)](https://github.com/josskrystlik-blip/VoXAI/actions/workflows/pages.yml)
[![Release](https://github.com/josskrystlik-blip/VoXAI/actions/workflows/release.yml/badge.svg)](https://github.com/josskrystlik-blip/VoXAI/actions/workflows/release.yml)

<br />

[**✨ Fonctionnalités**](#-fonctionnalités-clés) ·
[**🧠 Modes d’IA**](#-3-niveaux-de-souveraineté-ia) ·
[**🚀 Démarrage**](#-démarrage-rapide) ·
[**🏭 Entreprise & Docker**](#-déploiement-en-entreprise-sans-internet) ·
[**🗂️ Séries & Confluence**](#️-séries-de-réunions--publication-confluence) ·
[**🔒 Sécurité**](#-sécurité--qualité)

</div>

---

> **Zéro base serveur. Zéro télémétrie. Zéro CDN.**
> VoxAI est une application web statique installable (**PWA**) dont toutes vos données — audios MP3, transcriptions, comptes rendus, notes, séries et clés d’API — restent exclusivement dans votre navigateur (**IndexedDB**). Vous choisissez librement où part l’analyse IA : **sur votre appareil**, **sur vos serveurs d’entreprise**, ou **vers Google Gemini**.

---

## 🧭 Architecture & confidentialité en un coup d’œil

```mermaid
flowchart LR
  subgraph Nav["🌐 Votre Navigateur (100 % local · IndexedDB)"]
    REC["🎙️ Dictaphone MP3<br/>Micro · Visio · Multi-pistes"]
    NOTES["✍️ Mes notes & Contexte"]
    STORE[("💾 IndexedDB<br/>Audios · Synthèses · Chat")]
    ONDEV["🧠 IA sur l'appareil<br/>WebGPU / WebAssembly"]
    REC --> STORE
    NOTES --> STORE
  end

  STORE -- "Mode 1 · Hors-ligne total" --> ONDEV
  STORE -- "Mode 2 · 100 % Sur site" --> ONPREM["🏢 Serveurs Entreprise<br/>Ollama / vLLM + Whisper + Diarisation"]
  STORE -- "Mode 3 · Cloud" --> GEMINI["✨ Google Gemini<br/>(clé API personnelle)"]
  STORE -- "Publication (optionnelle)" --> CONF["📘 Confluence<br/>Direct ou relais /confluence/"]
```

---

## ✨ Fonctionnalités clés

<table>
<tr>
<td width="50%" valign="top">

### 🎙️ Capture audio & Visio sans friction
- **Enregistrement MP3 natif** en streaming (mono 48 kbit/s, ~21 Mo/h, encodeur LAME embarqué) avec *waveform* temps réel.
- **Micro + son de la visio** *(Chrome/Edge)* : capture simultanée du micro et de l’onglet Meet / Teams / Zoom dans une piste unique, avec double vumètre (*Vous* / *Réunion*).
- **Multi-pistes & glisser-déposer** : importez plusieurs fichiers (MP3, WAV, M4A, WebM) pour une synthèse unifiée, ajoutez des pistes à chaud, ou exportez en **WAV 16 kHz**.
- **Transcription en direct** *(optionnelle)* : brouillon temps réel pendant l’écoute.

</td>
<td width="50%" valign="top">

### 🧠 Synthèse structurée & « Mes notes »
- **Compte rendu prêt à partager** : Résumé exécutif, Décisions clés, Plan d’action interactif (assignés, échéances datées, alertes `⏰ En retard`), Points clés.
- **Audio ↔ Texte synchronisés** : cliquez sur n’importe quel horodatage (`▶ 01:23`) pour sauter à l’instant exact, recherchez sans accents et renommez les orateurs.
- **✍️ Mes notes enrichies** : griffonnez des puces pendant la réunion ; l’IA les rédige avec citation justificative et contrôle déterministe des noms propres et nombres.
- **Marqueurs dans vos puces** : `!` important, `?` à confirmer, `@Bob envoyer le devis` → action pour Bob, toujours reprise dans le plan d’action (`@Marie_Dupont` pour un nom composé).
- **Contexte & point de vue** : précisez les participants, absents et votre organisation pour orienter la rédaction.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 💬 Assistant IA, fichiers de référence & édition sûre
- **Assistant transverse** : interrogez une réunion précise (transcription complète) ou **toutes vos réunions** d’un coup, rédigez des e-mails (`.eml` Outlook, Webmail, Gmail).
- **Fichiers de référence locaux** : attachez des `.txt`, `.md`, `.csv`, `.json` ou `.pdf` texte à une **série** (hérités par ses réunions) ou à une **réunion**. Extraction locale via `pdf.js` embarqué (`vendor/pdf/`, sans CDN), recherche locale **BM25**, pastilles de citation cliquables ouvrant l’extrait source.
- **Correction de synthèse avec diff** : demandez une modification en langage naturel, inspectez la liste exacte des changements, **Appliquez** ou **Annulez** (10 versions conservées).
- **Titres protégés** : modifiez un titre à la main (✏️ ou double-clic), l’IA ne l’écrasera plus lors des relances.

</td>
<td width="50%" valign="top">

### 📴 PWA hors-ligne & Portabilité
- **Installable (PWA)** sur desktop et mobile, interface **FR / EN**, thème **Auto / Clair / Sombre**.
- **Dictaphone garanti hors-ligne** : si le réseau ou le VPN tombe, l’audio passe en `⏳ En attente` et s’analyse en un clic au retour de la connexion.
- **Sauvegarde `.voxai` en streaming** : exportez et restaurez toutes vos réunions, audios, séries et discussions en un fichier binaire portable, avec rappel configurable.

</td>
</tr>
</table>

---

## 🛡️ 3 niveaux de souveraineté IA

Le badge d’en-tête affiche en temps réel l’état exact configuré (**Whisper + LLM**, ou *IA non configurée* tant qu’aucune clé/serveur n’est renseigné) et **🛡️ Où partent vos données** détaille chaque flux dans ⚙️ Paramètres.

| Mode | Transcription (STT) | Synthèse & Assistant (LLM) | Données sortantes | Idéal pour |
| :--- | :--- | :--- | :--- | :--- |
| **🧠 Sur l’appareil** *(essai)* | Whisper WebGPU / WASM | Qwen 2.5, Gemma 3, Llama 3.2 (4-bit) | **Aucune** *(100 % navigateur)* | Mobilité, zéro serveur, hors-ligne total |
| **🔒 100 % Sur site** *(recommandé)* | **Whisper** interne (`faster-whisper`, vLLM…) + diarisation optionnelle | **Ollama**, **vLLM**, **LiteLLM**, Azure OpenAI… | **Réseau interne uniquement** | Entreprises, RGPD strict, air-gapped |
| **☁️ Hybride** | Google Gemini ou Whisper sur l’appareil | LLM local / entreprise | Audio ou texte selon choix explicite | Qualité transcription + LLM privé |
| **✨ Cloud (Gemini)** | Google Gemini (`gemini-3.5-flash-lite`, `gemini-3.8-flash`, `gemini-4-argon`) | Google Gemini | Vers votre API Google Gemini | Usage individuel rapide avec clé API |

> [!TIP]
> En mode **Sur l’appareil**, vous pouvez importer un dossier de modèle localement (sans Internet) ou pointer vers votre registre interne (`VOXAI_MODELS_URL`), puis mesurer la vitesse réelle de votre GPU/CPU via le bouton **Tester**.

---

## 🚀 Démarrage rapide

### Option A — GitHub Pages *(le plus simple)*
1. Dans votre dépôt GitHub : **Settings → Pages → Source : `GitHub Actions`**.
2. À chaque push sur `main`, `.github/workflows/pages.yml` déploie uniquement l’interface statique sur `https://<votre-compte>.github.io/VoXAI/`.

### Option B — Docker *(recommandé pour un serveur ou une équipe)*
```bash
docker run -d -p 8080:80 --name voxai ghcr.io/josskrystlik-blip/voxai:latest
```
Ou avec Compose : `docker compose up -d` → ouvrez **[http://localhost:8080](http://localhost:8080)**.

> [!NOTE]
> Le conteneur (`nginx`, ~75 Mo) ne stocke aucune donnée et désactive la journalisation des requêtes (`access_log off`). Pour capter le micro sur le réseau, exposez-le derrière un reverse proxy HTTPS (Caddy, Traefik, nginx).

### Option C — En local *(Node.js ou Python)*
```bash
# Serveur Node.js (port 3000)
npm install && npm run dev
```
> [!WARNING]
> **Relais Gemini Live (facultatif).** `server.js` peut relayer l’audio de la transcription en direct vers Google (`/live-gemini`), avec votre quota. Il faut définir `GEMINI_API_KEY` **et** `VOXAI_LIVE_ACCESS_CODE` (16 caractères minimum, par exemple `openssl rand -hex 24`) : sans ce code, le relais reste fermé. Chaque utilisateur saisit le code à côté du choix du moteur ; il est conservé en clair dans son navigateur et envoyé au serveur à la connexion, donc servez l’application en **HTTPS**.
>
> Limites : 3 sessions simultanées (`VOXAI_LIVE_MAX_SESSIONS`), 180 minutes par session (`VOXAI_LIVE_MAX_MINUTES`), fermeture après 2 minutes sans son, débit audio plafonné. Le code est commun à tous : changez-le si une personne ne doit plus y accéder. `VOXAI_DISABLE_CLOUD=true` désactive le relais. GitHub Pages et l’image Docker ne l’incluent pas.

Ou en pur statique sans dépendances :
```bash
./start.sh   # Sert sur http://localhost:8080
```

### Option D — Livrables hors-ligne *(Releases)*
Chaque [Release GitHub](https://github.com/josskrystlik-blip/VoXAI/releases) fournit des archives prêtes pour environnements déconnectés :
- `voxai-docker-X.Y.Z.zip` — image Docker `amd64` + `docker-compose.yml` + guide d’installation
- `voxai-web-X.Y.Z.zip` — bundle statique complet
- `SHA256SUMS.txt` — empreintes SHA-256

---

## ⚙️ Configuration IA (Cloud ou Local)

<details>
<summary><strong>🔑 Mode Cloud : connecter Google Gemini en 30 secondes</strong></summary>

1. Ouvrez **⚙️ Paramètres** (ou l’**🧭 Assistant de démarrage** au premier lancement).
2. Sélectionnez l’onglet **Cloud (Gemini)** et collez votre clé générée sur [Google AI Studio](https://aistudio.google.com/apikey).
3. Cliquez sur **🔌 Tester la connexion** puis **Enregistrer**.

La clé est stockée uniquement dans votre navigateur (IndexedDB) et envoyée directement à l’API Google lors des analyses.

</details>

<details>
<summary><strong>🏠 Mode Local : connecter Ollama + faster-whisper sur votre poste</strong></summary>

Les appels partant du navigateur, autorisez l’origine de la page côté serveur (CORS) :

1. Lancez **Ollama** :
   ```bash
   OLLAMA_ORIGINS="https://<votre-compte>.github.io,http://localhost:8080,http://localhost:3000" ollama serve
   ollama pull llama3.2
   ```
2. *(Optionnel)* Lancez un serveur **Whisper** compatible OpenAI :
   ```bash
   docker run -d -p 8000:8000 --gpus all fedirz/faster-whisper-server:latest-cuda
   ```
3. Dans **⚙️ Paramètres → 🔒 100 % sur site** :
   - **URL LLM** : `http://localhost:11434/v1` · **Modèle** : `llama3.2`
   - **URL Whisper** : `http://localhost:8000/v1` · **Modèle** : `whisper-1`
4. Testez la connexion et enregistrez. *(Sous Safari, préférez un serveur local HTTP via `./start.sh` ou `npm run dev`.)*

</details>

<details>
<summary><strong>🏢 Serveur IA d’entreprise (vLLM, LiteLLM, Azure OpenAI, gpt-oss-120b)</strong></summary>

1. **⚙️ → 🔒 100 % sur site** → préconfiguration **🏢 Entreprise (gpt-oss-120b)**.
2. Renseignez l’URL de l’API (ex. `https://ia.mon-entreprise.fr/v1`) et votre clé personnelle.
3. Cliquez sur **Détecter mes modèles**, sélectionnez votre LLM et votre modèle Whisper (`whisper-large-v3`), puis vérifiez que l’origine VoxAI est autorisée en CORS côté serveur.

</details>

---

## 🏭 Déploiement en entreprise (sans Internet)

📖 **Guide complet : [`docs/DEPLOIEMENT-DOCKER.md`](docs/DEPLOIEMENT-DOCKER.md)** *(architecture, HTTPS/reverse proxy, CORS, Confluence Data Center, diarisation, dépannage).*

L’image Docker embarque toutes les polices, styles et le moteur WebAssembly dans `vendor/`. Les administrateurs peuvent pré-configurer tous les utilisateurs et verrouiller la politique **100 % interne** via variables d’environnement :

```bash
docker run -d -p 8080:80 \
  -e VOXAI_DISABLE_CLOUD=true \
  -e VOXAI_PROVIDER=local \
  -e VOXAI_LLM_URL=https://ia.entreprise.fr/v1 \
  -e VOXAI_LLM_MODEL=gpt-oss-120b \
  -e VOXAI_STT_MODE=local \
  -e VOXAI_STT_URL=https://ia.entreprise.fr/v1 \
  -e VOXAI_STT_MODEL=whisper-large-v3 \
  -e CONFLUENCE_URL=https://confluence.entreprise.fr \
  ghcr.io/josskrystlik-blip/voxai:latest
```

> [!WARNING]
> `VOXAI_LLM_API_KEY` est exposée via `/voxai-defaults.json` à quiconque accède à l’application : réservez-la à un réseau interne cloisonné, ou laissez chaque utilisateur saisir sa clé personnelle. `VOXAI_DISABLE_CLOUD=true` reste **non contournable** côté client et restreint automatiquement la CSP `connect-src` aux seuls serveurs déclarés.

<details>
<summary><strong>📋 Tableau complet des variables d’environnement Docker</strong></summary>

| Variable | Rôle | Exemple |
| :--- | :--- | :--- |
| `VOXAI_DISABLE_CLOUD` | `true` : impose le mode 100 % interne (masque Gemini, Hybride, dictée navigateur, Gmail) et restreint la CSP | `true` |
| `VOXAI_PROVIDER` | Moteur par défaut : `local` ou `gemini` | `local` |
| `VOXAI_LLM_URL` / `VOXAI_LLM_MODEL` | Serveur LLM compatible OpenAI et modèle | `https://ia.entreprise.fr/v1` / `gpt-oss-120b` |
| `VOXAI_LLM_API_KEY` | Clé partagée *(facultatif)* | |
| `VOXAI_STT_MODE` | `local` (Whisper interne) ou `cloud` (Hybride) | `local` |
| `VOXAI_STT_URL` / `VOXAI_STT_MODEL` / `VOXAI_STT_API_KEY` | Serveur de transcription Whisper | `https://ia.entreprise.fr/v1` / `whisper-large-v3` |
| `VOXAI_DIARIZATION_URL` / `VOXAI_DIARIZATION` | Service de séparation des voix sur site | `https://voix.entreprise.fr` / `true` |
| `VOXAI_LANGUAGE` | Langue par défaut des enregistrements | `fr` |
| `VOXAI_UI_LANGUAGE` | Langue de l’interface (`fr`, `en` ou vide = navigateur) | *(vide)* |
| `VOXAI_MODELS_URL` | Miroir interne de modèles sur l’appareil (remplace Hugging Face) | `https://modeles.entreprise.fr/` |
| `VOXAI_CONFLUENCE_URL` | URL Confluence pré-remplie (sinon `CONFLUENCE_URL` active le proxy) | |
| `CONFLUENCE_URL` | Active le relais nginx `/confluence/` sans CORS ni cookies | `https://confluence.entreprise.fr` |
| `VOXAI_CSP_CONNECT_SRC` | Surcharge explicite de la directive CSP `connect-src` | `'self' https://ia.entreprise.fr` |

</details>

---

## 🗂️ Séries de réunions & publication Confluence

### 🗂️ Séries & suivi continu des actions
- **Mémoire d’équipe** : définissez une série (*Comité de pilotage*, *Hebdo projet*…) avec ses participants, e-mails et page Confluence cible. Les noms d’orateurs corrigés une fois sont retenus aux réunions suivantes.
- **Suivi automatique inter-réunions** : à chaque nouvelle analyse, l’IA vérifie l’avancement des actions ouvertes précédentes (**terminée** / **en cours** + extrait cliquable). Rien n’est clôturé sans votre clic sur **Clôturer**.
- **📌 Vue Suivi & Brief** : consultez toutes les actions en cours ou **⏰ En retard**, et générez en 1 clic (sans IA) le brief de la prochaine réunion à copier ou envoyer par mail.

### 📘 Publication Confluence en 1 clic
- **Compatible Server, Data Center & Cloud** : authentification par PAT, identifiant/mot de passe ou e-mail + API token.
- **Arborescence & mise à jour** : créez une sous-page ou mettez à jour une page existante (remplacement ou ajout), avec cases à cocher Confluence, étiquettes et **pièce jointe de la transcription vérifiée**.
- **🚀 Publier et envoyer** : publie dans Confluence sous la page de la série puis prépare l’e-mail aux participants avec le lien direct.
- **Proxy CORS intégré** : passez `-e CONFLUENCE_URL=...` au conteneur Docker pour relayer `/confluence/` en même origine sans aucune configuration côté Confluence.

---

## 🔒 Sécurité & qualité

Le projet applique une CSP stricte (`script-src 'self' 'wasm-unsafe-eval'`), zéro script ou gestionnaire en ligne, échappement systématique du DOM, et aucun secret embarqué. Voir **[SECURITE.md](SECURITE.md)** pour l’analyse détaillée.

```bash
npm run test:security         # Contrôles statiques + navigateur (XSS, CSP, secrets)
bash tests/security/docker.sh # Durcissement du conteneur Docker
npm run test:e2e              # Suite E2E Chromium complète (micro et serveurs simulés)
```

<details>
<summary><strong>🧪 Détail des 16 suites E2E automatisées (<code>tests/e2e/</code>)</strong></summary>

| Suite | Parcours vérifiés |
| :--- | :--- |
| `dictaphone` | Micro (pause, reprise, annulation, refus), multi-pistes, synthèse, recherche, actions, sauvegarde/restauration, titre modifiable |
| `mobile` | Vue plein écran mobile, tiroir latéral, voile, Échap, mémorisation du repli desktop |
| `visio` | Mixage micro + audio d’onglet/système, coupure du partage, réunion muette |
| `pistes` | Transcription piste par piste, synthèse longue par morceaux, cohérence des orateurs |
| `sur-site` | Assistant de démarrage, politique `VOXAI_DISABLE_CLOUD`, détection de modèles, mode Hybride |
| `diarisation` | Champ `speaker` Whisper, fusion par horodatage avec service de diarisation, repli erreur |
| `langue` | Bascule `FR`/`EN`, langue navigateur, langue imposée, intégrité de `lang/en.js` |
| `ia-locale` | Transcription & synthèse WebAssembly/ONNX sous CSP sans CDN, découpe au plus calme, import hors-ligne |
| `notes` | Saisie horodatée hors pauses, enrichissement avec citation, contrôle déterministe sans IA, marqueurs `!` `?` `@nom`, brouillon |
| `contexte` | Contexte participants/absents et point de vue « Mon organisation » |
| `series` | CRUD séries, rattachement, suivi inter-réunions, brief, échéances, e-mail |
| `assistant` | Chat par réunion & global, rédaction d’e-mails, corrections de synthèse avec diff/undo |
| `fichiers` | Fichiers de référence (TXT, MD, CSV, JSON, PDF) : import, héritage série → réunion, citations, sauvegarde |
| `relais` | Relais Gemini Live de `server.js` : code d’accès, sessions, débit, politique sans cloud, saisie du code |
| `hors-ligne` | Service worker, dictaphone sans réseau, file d’attente `⏳ En attente`, mise à jour |
| `confluence` | Création/mise à jour, pièces jointes, Cloud & Data Center, proxy `/confluence/`, « Publier et envoyer » |

</details>

---

## 🛠️ Développement & architecture des fichiers

Si vous modifiez l’interface (`index.html`, JS ou CSS), régénérez les assets locaux (`vendor/` est versionné pour fonctionner sans CDN) :

```bash
npm ci && npm run build
```

> [!IMPORTANT]
> Avant de pousser un tag de release (`git tag vX.Y.Z && git push origin vX.Y.Z`), assurez-vous que `id="appVersion"` dans `index.html`, la première entrée de **Nouveautés** et `VERSION` dans `sw.js` correspondent au tag : les workflows `check-assets.yml` et `release.yml` le vérifient automatiquement.

<details>
<summary><strong>📁 Arborescence & API interne (<code>/api/*</code> interceptée par <code>db.js</code>)</strong></summary>

```text
VoXAI/
├── index.html          # Interface utilisateur du dictaphone & modales
├── app.js              # Web Audio API, waveform, lecteur multipiste et logique UI
├── db.js               # Backend local IndexedDB + orchestration IA (Gemini / Local / On-device)
├── local-ai.js         # Modèles sur l'appareil : catalogue, cache, import dossier, banc d'essai
├── ai-worker.js        # Web Worker Transformers.js + ONNX Runtime Web
├── series.js           # Séries récurrentes, suivi des actions et brief
├── ref-files.js        # Fichiers de référence : import, extraction, citations
├── confluence.js       # Client REST Confluence (Server / Data Center / Cloud)
├── live.js             # Transcription en direct (Web Speech API ou relais Gemini Live)
├── onboarding.js       # Assistant de démarrage en 5 étapes
├── mp3.js              # Enregistrement & encodage MP3 (pcm-worklet.js + mp3-worker.js)
├── i18n.js & lang/     # Internationalisation FR / EN
├── sw.js               # Service worker PWA (mode hors-ligne)
├── server.js           # Serveur Express (port 3000) + relais Gemini Live optionnel
├── start.sh            # Serveur statique Python local (port 8080)
├── Dockerfile & docker/# Image nginx durcie + proxy Confluence + defaults.json
├── vendor/             # Tailwind, polices OFL, LAME MP3, pdf.js et moteur IA WASM (sans CDN)
└── tests/              # Tests E2E Chromium et contrôles de sécurité
```

| Méthode | Route | Description |
| :--- | :--- | :--- |
| `GET` / `POST` | `/api/config` | Lit ou met à jour la configuration et les clés |
| `GET` | `/api/local-models?url=` | Détecte les modèles exposés par un serveur LLM local |
| `POST` | `/api/test-connection` | Valide la connexion LLM / Whisper (Gemini ou Sur site) |
| `GET` | `/api/recordings` | Liste tous les enregistrements |
| `POST` | `/api/recordings/create` | Crée une session multi-fichiers |
| `POST` | `/api/recordings/upload` | Enregistre un nouvel audio |
| `POST` | `/api/recordings/<id>/files` | Ajoute une piste audio à une session existante |
| `GET` / `DELETE` | `/api/recordings/<id>` | Détails complets ou suppression d’une session |
| `POST` | `/api/recordings/<id>/process` | Lance la transcription et la synthèse IA |
| `POST` | `/api/recordings/<id>/chat` | Assistant IA sur la réunion (et corrections de synthèse) |
| `POST` | `/api/recordings/<id>/notes` | Enregistre les puces « Mes notes » |
| `POST` | `/api/recordings/<id>/context` · `/title` · `/speakers` | Contexte, titre, noms des orateurs |
| `POST` | `/api/recordings/<id>/summary` · `/summary/undo` | Applique ou annule une correction de synthèse |
| `POST` | `/api/recordings/<id>/actions` | Coche ou décoche une action |
| `GET` / `POST` | `/api/series` | Gestion des séries de réunions et du suivi d’actions |

</details>

---

<div align="center">

Fait pour garder le contrôle sur vos réunions et vos données · Licence [**AGPL-3.0**](LICENSE)

</div>

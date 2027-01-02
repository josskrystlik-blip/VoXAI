# Spec — Évolutions inspirées de Google AI Edge Foresight

*Mis à jour le 1 janvier 2027 (VoxAI v1.21.1). Base : la description de Foresight et les arbitrages de périmètre validés pour VoxAI.*

## 1. Ce que décrit Foresight
1. **Être pleinement présent** : l'outil écoute en arrière-plan ; l'utilisateur griffonne quelques puces abrégées, et Foresight les **enrichit en notes rédigées à partir de la transcription**.
2. **Des réponses au bon moment** : l'outil s'appuie sur **les fichiers** de l'utilisateur pour répondre aux questions par **chat** (avec citations cliquables) pour réduire la préparation et les « on en reparle ».

## 2. Où en est VoxAI (v1.23.0)
| Besoin | Aujourd'hui dans VoxAI | État |
|---|---|---|
| Prendre peu de notes pendant la réunion | Bloc-notes « Mes notes » sous l'enregistreur, brouillon local protégé (`v1.18.0`) | **Livré** |
| Notes rédigées à partir de la transcription | Enrichissement guidé par les puces avec contrôle déterministe des noms propres et nombres (`v1.18.0`) | **Livré** |
| Signaler ce qui compte dans ses puces | Marqueurs « ! » important, « ? » à confirmer, « @nom » action reprise dans le plan d'action (`v1.23.0`) | **Livré** |
| Répondre aux questions avec le contexte de travail | Assistant IA global et par réunion + **fichiers de référence locaux** (`.txt/.md/.csv/.json/.pdf` texte) par série et par réunion, recherche locale BM25, citations cliquables (`v1.21.0`) | **Livré** |
| Modèles sur l'appareil (hors ligne) | Transcription Whisper (`v1.19.0`) et synthèse quantifiée 4 bits (`v1.20.0`) via WebGPU/WASM | **Livré** |
| Embeddings sémantiques (`EmbeddingGemma`), `.docx/.xlsx/OCR`, injection dans la synthèse automatique, assistance en direct pendant la parole, connecteurs Drive/agenda | Non retenus dans le lot actuel | **Hors périmètre / P2** |
| Confidentialité | Données dans le navigateur (IndexedDB `v3`) ; fichiers de référence soumis au mode configuré (sur site ou Cloud), affichés dans « 🛡️ Où partent vos données » | **Livré** |

## 3. Problème
Pendant une réunion, l'utilisateur doit choisir entre suivre la discussion et noter. VoxAI produit ensuite un compte rendu complet, mais il n'est pas orienté par ce que **l'utilisateur** juge important, et il ignore les documents de travail qui permettraient de répondre ou de préciser (chiffres, noms, références).

## 4. Objectifs
1. Permettre de noter en quelques mots pendant la réunion et obtenir des notes rédigées fidèles à la transcription.
2. Que les puces de l'utilisateur orientent la synthèse (ce qu'il a marqué est présent, développé, et relié à un passage de la transcription).
3. Permettre à l'assistant de s'appuyer sur des fichiers choisis par l'utilisateur, avec la source citée.
4. Garder la confidentialité : fichiers et notes restent dans le navigateur ; aucune transmission hors des serveurs que l'utilisateur a configurés.

## 5. Non-objectifs
- **Assistance automatique en direct dans cette version** (réponses poussées pendant la réunion) : coût, latence, risque de bruit ; dépend d'une transcription en direct fiable. Repoussé en P2.
- **Intégration à Foresight lui-même** : on ne connaît pas son interface ; hors périmètre tant que la page n'est pas lue.
- **Connecteurs vers des disques réseau, e-mails ou agendas** : hors périmètre ; seulement des fichiers choisis à la main.
- **Fonctions des appels téléphoniques** : refusées auparavant, ne seront pas faites.
- **Mobile** : repoussé, comme pour le mode hors ligne.

## 6. Histoires d'utilisateurs
- En tant que **participant**, je veux écrire « budget ok ?? / devis Bob » pendant la réunion et retrouver ensuite des phrases complètes, fidèles à ce qui a été dit, pour ne pas avoir à rédiger.
- En tant que **participant**, je veux voir à côté de chaque note enrichie l'extrait de transcription qui la justifie, pour vérifier avant d'envoyer.
- En tant que **participant**, je veux que la synthèse mette en avant ce que j'ai marqué comme important, pour qu'elle reflète mes priorités.
- En tant que **responsable de série**, je veux ajouter des documents de référence (cahier des charges, budget) à une réunion ou une série, pour que l'assistant s'en serve.
- En tant qu'**utilisateur**, je veux poser une question à l'assistant et recevoir une réponse qui cite le fichier et le passage utilisé, pour pouvoir la vérifier.
- En tant qu'**administrateur**, je veux être sûr que les fichiers indexés ne quittent pas le navigateur et ne figurent pas dans les sauvegardes sans que je l'aie voulu.
- En tant que **participant** sans notes, je veux que rien ne change : la synthèse actuelle reste produite.

## 7. Exigences

### P0 — première version (« notes enrichies »)
1. **Bloc-notes pendant l'enregistrement** : zone de texte libre, une puce par ligne, enregistrée en continu dans la réunion (horodatée à la ligne). *Critère :* la saisie survit à une pause, à un rechargement de page et à une perte de réseau ; aucune frappe n'est perdue.
2. **Enrichissement après l'analyse** : chaque puce est transformée en note rédigée à partir de la transcription, rattachée à un ou plusieurs passages. *Critère :* chaque note enrichie affiche son extrait source ; une puce sans correspondance dans la transcription est conservée telle quelle et signalée « non retrouvée ».
3. **Pas d'invention** : une note enrichie ne contient aucun fait absent de la transcription. *Critère :* test avec une puce volontairement fausse (nom ou chiffre non prononcé) : la note le signale au lieu de l'affirmer.
4. **Compatibilité** : sans puces, la synthèse reste identique à l'actuelle ; avec puces, elles sont fournies à l'analyse comme priorités et la synthèse en tient compte.
5. **Sauvegarde et titre** : notes et enrichissements sont inclus dans les sauvegardes `.voxai` et respectent le verrou de titre existant.
6. **Textes en français et en anglais**, comme le reste de l'interface.

### P1 — ensuite
7. **Raccourci de saisie** : touche pour ajouter une puce horodatée ; marqueurs « ! » (important), « ? » (à vérifier), « @nom » (action), repris dans le plan d'action. *Marqueurs livrés en v1.23.0 (« ? » affiché « à confirmer », « à vérifier » désignant déjà le contrôle automatique) ; touche de raccourci non faite, l'horodatage étant déjà automatique.*
8. **Édition des notes enrichies** et régénération d'une seule note.
9. **Export** : notes enrichies dans le courriel d'équipe et la page Confluence.
10. **Fichiers de référence par réunion ou série** (texte, PDF, tableur converti en texte) stockés dans le navigateur ; l'assistant les cite. *Critère :* taille maximale affichée, suppression possible, exclus des sauvegardes sauf case cochée.

### P2 — à garder possible
11. **Recherche sémantique sur les fichiers** avec des modèles d'incorporation sur l'appareil (lié à EmbeddingGemma, spec « modèles Google »).
12. **Assistance en direct** : suggestions pendant la réunion à partir de la transcription en direct et des fichiers, jamais publiées sans action de l'utilisateur.
13. **Notes enrichies sur l'appareil** quand le lot 2 (synthèse hors ligne) sera disponible.

## 8. Métriques de succès
- **Rapides :** part des réunions avec au moins 3 puces ; part des notes enrichies conservées sans modification (cible proposée : ≥ 70 %) ; part des puces « non retrouvées » (≤ 15 %).
- **Lentes :** baisse du temps entre la fin de la réunion et l'envoi du compte rendu ; réponses de l'assistant citant un fichier de référence.
- **Qualité :** zéro fait inventé sur un jeu de 20 réunions relues à la main *(seuil proposé, à valider)*.

## 9. Questions ouvertes
1. **Page officielle de Foresight** (vous) : spécifications techniques non lues ; coller le texte ou autoriser `developers.google.com`. Peut révéler d'autres fonctions (plateformes, formats, limites).
2. **Où saisir les notes** (vous, bloquante) : dans l'écran d'enregistrement, à côté du bloc d'état, ou dans un panneau latéral ? Sur ordinateur seulement ?
3. **Garantie « pas d'invention »** (ingénierie, bloquante) : comment la vérifier de façon automatique avec Gemini ou un modèle local plus petit ?
4. **Fichiers de référence** (vous) : quels formats sont indispensables (PDF, Word, tableur) et quelle taille maximale ?
5. **Données sensibles** (juridique) : un fichier de référence doit-il pouvoir partir chez Gemini, ou rester soumis à la règle « sans cloud » de l'administrateur ?
6. **Assistance en direct** (vous) : réellement souhaitée, ou le besoin est-il couvert par les notes enrichies ?

## 10. Enchaînement proposé
1. Décisions rapides : questions 2 et 4.
2. **Lot A (P0)** : bloc-notes, enrichissement, test « pas d'invention », sauvegarde, anglais. Version mineure.
3. **Lot B (P1)** : marqueurs, export, puis fichiers de référence.
4. **P2** selon les mesures du mode hors ligne et vos retours.

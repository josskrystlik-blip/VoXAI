# Spec — Modèles Google (Gemma) sur l'appareil dans VoxAI

*Brouillon du 24 décembre 2026. Périmètre : seulement la partie « modèles Google ». L'étude du produit Foresight est à part (page inaccessible depuis la session de rédaction).*

**Sources lues :** README, wiki (pages 4 et 5) et `model_allowlist.json` du dépôt `google-ai-edge/gallery`. **Non lues :** `DEVELOPMENT.md`, le code Android, les licences des modèles. Tout ce qui est marqué *(à vérifier)* vient de ma mémoire ou n'a pas pu être confirmé.

## 1. Problème
Le lot 1 (v1.17.0) permet de télécharger, tester et mesurer de petits modèles dans le navigateur. Il reste à savoir **lesquels** proposer. Les modèles Google de la Gallery sont une piste naturelle, mais ils sont publiés dans un format (`.task`, MediaPipe/LiteRT) que le moteur actuel (Transformers.js, ONNX) ne lit pas, et Gemma impose l'acceptation de conditions d'utilisation. Sans décision, on risque d'embarquer un second moteur ou de proposer des modèles qu'on n'a pas le droit d'héberger.

## 2. Objectifs
1. Disposer, dans le catalogue, d'au moins un modèle Google de synthèse qui tourne sur un ordinateur courant (≤ 1 Go, vitesse mesurée par « Tester »).
2. Décider, sur mesures, si un modèle Google peut aussi faire la transcription (Gemma 3n) ou si Whisper reste nécessaire.
3. Éviter tout manquement de licence : aucun modèle « gated » téléchargé ou redistribué sans acceptation explicite.
4. Ne pas ajouter de second moteur d'inférence tant qu'un besoin n'est pas démontré.

## 3. Non-objectifs
- **Embarquer MediaPipe / LiteRT-LM** : second moteur de plusieurs Mo, deux chemins de code ; à reconsidérer seulement si l'ONNX ne couvre pas un besoin avéré.
- **Gemma 3n sur ordinateur courant** : 3,1 à 4,4 Go de fichier et 5,9 à 7,0 Go de mémoire estimés : hors de portée du navigateur pour ce lot.
- **Fonctions de la Gallery sans rapport** (Ask Image, Agent Skills, XR…) : hors sujet pour un dictaphone.
- **Mobile** : repoussé, comme décidé pour l'ensemble du mode hors ligne.
- **Héberger des modèles Gemma pour des tiers** : dépend de la licence, voir §7.

## 4. Ce que la Gallery apporte (faits lus)

| Modèle | Fichier | Mémoire pic estimée | Tâches déclarées |
|---|---|---|---|
| Gemma 3n E2B int4 | 3,1 Go | 5,9 Go | chat, prompt, image |
| Gemma 3n E4B int4 | 4,4 Go | 7,0 Go | chat, prompt, image |
| Gemma 3 1B q4 | 0,55 Go | 2,1 Go | chat, prompt |
| Qwen 2.5 1.5B q8 | 1,6 Go | 2,7 Go | chat, prompt |

- Format unique : `.task` (MediaPipe LLM Inference). Aucune mention d'ONNX, de WebGPU ni de WebAssembly.
- Audio Scribe : fichier `.wav` ou enregistrement de **30 secondes maximum**.
- Incohérence non résolue : le wiki dit qu'Audio Scribe utilise Gemma 3n, alors que l'allowlist décrit ce modèle comme « texte et image » sans tâche audio.
- Mesures affichées par l'application : TTFT, vitesse de préremplissage et de décodage (tokens/s).

## 5. Analyse de faisabilité dans VoxAI

| Piste | Faisabilité | Commentaire |
|---|---|---|
| **Gemma 3 1B via ONNX** (déjà au catalogue : `onnx-community/gemma-3-1b-it-ONNX`) | Bonne *(à vérifier par « Tester »)* | Même moteur, aucun code nouveau. Candidat n° 1 pour la synthèse. |
| **Qwen 2.5 0,5B / 1,5B via ONNX** | Bonne *(à vérifier)* | Déjà au catalogue. Sert de comparaison non-Google. |
| **Fichiers `.task` de la Gallery tels quels** | Impossible avec le moteur actuel | Nécessiterait un second moteur (MediaPipe web) *(à vérifier)*. |
| **Gemma 3n en ONNX** (transcription audio et synthèse) | Incertaine *(à vérifier)* | Existe en ONNX d'après mes souvenirs ; poids et mémoire élevés ; qualité de transcription française inconnue. |
| **EmbeddingGemma** | Sans intérêt immédiat | Utile seulement pour une recherche sémantique, absente de la feuille de route. |

## 6. Histoires d'utilisateurs
- En tant qu'**utilisateur sans cloud**, je veux choisir Gemma 3 1B dans « Modèles sur l'appareil » pour résumer mes réunions sans qu'aucune donnée ne quitte mon poste.
- En tant qu'**utilisateur**, je veux voir sur chaque modèle la vitesse mesurée (premier mot, tokens/s) pour décider si mon ordinateur est assez puissant.
- En tant qu'**administrateur**, je veux savoir quels modèles exigent d'accepter une licence, pour ne pas en déployer un par erreur.
- En tant qu'**administrateur**, je veux fournir ma propre liste de modèles autorisés (fichier JSON sur mon serveur) pour ne pas modifier l'application à chaque changement.
- En tant qu'**utilisateur**, je veux être prévenu quand un modèle dépasse la mémoire de mon poste avant de le télécharger.

## 7. Exigences

### P0 — indispensables
1. **Mesures complètes dans « Tester »** : temps avant le premier mot, vitesse de préremplissage et de décodage (tokens/s), mémoire. *Critère :* pour un modèle de synthèse, les trois valeurs s'affichent après un essai ; une erreur est lisible si le modèle ne charge pas.
2. **Étiquette de licence par modèle** (catalogue) : « libre » ou « conditions à accepter », avec lien. *Critère :* Gemma est marqué « conditions à accepter » ; le clic sur Télécharger affiche le lien et exige une confirmation explicite.
3. **Aucune redistribution implicite** : le catalogue ne propose en un clic que des modèles dont la licence autorise le téléchargement direct par l'utilisateur ; `VOXAI_MODELS_URL` est documenté comme relevant de la responsabilité de l'administrateur pour les modèles à conditions. *Critère :* mention dans le guide Docker ; revue de la licence Gemma avant publication *(question ouverte n° 1)*.
4. **Protocole de comparaison** sur votre machine : mêmes extraits de réunion (court, 30 min), Gemma 3 1B contre Qwen 2.5 1.5B contre Qwen 2.5 0,5B, avec les vitesses et une lecture qualité. *Critère :* tableau rempli par vous, base de la décision du lot 2.

### P1 — utiles ensuite
5. **Catalogue en fichier JSON distant** (sur le modèle de l'allowlist de la Gallery) : identifiants, tailles, licence, tâche, mémoire conseillée ; adresse configurable ; repli sur la liste embarquée. *Critère :* changer le fichier met le catalogue à jour sans nouvelle version de l'application.
6. **Avertissement mémoire** avant téléchargement, selon `navigator.deviceMemory` et la mémoire conseillée du modèle (information approximative, jamais bloquante).
7. **Jeton Hugging Face facultatif** pour les modèles « gated » (stocké dans le navigateur, jamais dans les sauvegardes, jamais transmis ailleurs que vers l'hôte du modèle).

### P2 — à garder possible
8. **Transcription par Gemma 3n** si les mesures montrent un poids acceptable et une qualité française au moins égale à Whisper small.
9. **Second moteur MediaPipe web** seulement si un modèle utile n'existe pas en ONNX.
10. **Recherche sémantique** avec EmbeddingGemma si elle est un jour demandée.

## 8. Métriques de succès
- **Indicateurs rapides :** au moins un modèle de synthèse atteint **≥ 8 tokens/s** et **≤ 5 s avant le premier mot** sur votre machine *(seuils proposés, à valider)* ; 100 % des modèles à conditions affichent l'étiquette de licence.
- **Indicateurs lents :** part des analyses faites sur l'appareil après le lot 2 ; nombre de demandes de support « le modèle est trop lent / trop gros ».
- **Décision :** à l'issue de la comparaison (P0-4), une recommandation écrite de modèle par défaut pour la synthèse et un verdict sur Gemma 3n.

## 9. Questions ouvertes
1. **Licence Gemma** (juridique, bloquante pour P0-3) : conditions exactes d'usage et de redistribution ; peut-on les héberger sur le serveur d'une entreprise ? *Non lues à ce jour.*
2. **Gemma 3n et l'audio** (ingénierie, non bloquante) : le modèle fait-il réellement de la transcription dans la Gallery ? Existe-t-il en ONNX, et sous quelle taille ?
3. **Qualité en français** (vous, bloquante pour le choix par défaut) : Gemma 3 1B résume-t-il correctement un compte rendu de réunion en français ?
4. **Version actuelle du catalogue de la Gallery** (ingénierie) : l'allowlist lue date de 2025 ; le README cite des modèles plus récents (MedGemma 2…).
5. **Seuils de vitesse acceptables** (vous) : ceux du §8 sont des hypothèses.

## 10. Calendrier et enchaînement
1. **Maintenant :** vos mesures « Tester » sur Gemma 3 1B, Qwen 2.5 0,5B/1,5B (P0-4) ; lecture de la licence Gemma (question 1).
2. **Petit lot sans nouvelle architecture :** P0-1 à P0-3, puis P1-5 à P1-7.
3. **Lot 2 (intégration dans l'analyse) :** après la décision du protocole.
4. **P2 :** seulement si les mesures le justifient.

## Annexe — Protocole de comparaison (P0-4)
À faire sur votre machine, dans **Paramètres › Modèles sur l'appareil**, pour Gemma 3 1B, Qwen 2.5 0,5B et Qwen 2.5 1,5B :

1. Télécharger le modèle (accepter les conditions Gemma si demandé), puis cliquer sur **🧪 Tester**.
2. Noter : calcul utilisé (carte graphique ou processeur), temps de chargement, temps avant le premier mot, préremplissage (jetons/s), décodage (jetons/s), mémoire.
3. Lire le texte produit : le résumé en une phrase est-il fidèle, en bon français ?
4. Recommencer une seconde fois (modèle déjà en cache) pour distinguer chargement et calcul.

| Modèle | Calcul | Chargement | 1er mot | Préremplissage | Décodage | Qualité (1-5) |
|---|---|---|---|---|---|---|
| Gemma 3 1B | | | | | | |
| Qwen 2.5 0,5B | | | | | | |
| Qwen 2.5 1,5B | | | | | | |

Seuil proposé (§8) : ≥ 8 jetons/s en décodage et ≤ 5 s avant le premier mot.

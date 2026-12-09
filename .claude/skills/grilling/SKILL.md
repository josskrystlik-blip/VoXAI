---
name: grilling
description: Cuisiner l'utilisateur sur un plan, une idée de fonctionnalité ou une conception avant d'écrire du code — questions une par une jusqu'à une compréhension partagée. À utiliser quand l'utilisateur dit « grille-moi », « cuisine-moi », « grilling », « challenge mon plan », ou demande de vérifier qu'une idée tient la route avant de l'implémenter.
---

# Grilling — interroger le plan jusqu'au bout

But : arriver à une compréhension partagée et sans zone d'ombre d'un plan **avant** toute implémentation.
On ne code rien pendant le grilling.

## Déroulé

1. **Reformuler** le plan en 3 à 5 lignes et demander confirmation.
2. **Construire l'arbre des décisions** (pour soi) : chaque choix ouvert, et de quels autres choix il dépend.
3. **Poser UNE question à la fois**, en commençant par les décisions dont les autres dépendent.
   - Pour chaque question, donner **sa recommandation** et pourquoi, pour que l'utilisateur puisse simplement répondre « ok ».
   - Si la réponse se trouve dans le code (dépôt VoxAI : `app.js`, `db.js`, `index.html`, `sw.js`, `docker/`, `tests/`), **aller la chercher au lieu de la demander**.
4. **Descendre chaque branche** jusqu'à ce qu'elle soit tranchée, puis passer à la suivante. Revenir sur une décision si une réponse ultérieure la contredit.
5. **Ne pas lâcher** sur les réponses floues (« on verra », « comme d'habitude ») : reposer la question avec des options concrètes.

## Angles à couvrir pour VoxAI

- **Utilisateur et cas d'usage** : qui, sur quel appareil (PC, mobile, PWA installée), en ligne ou hors ligne.
- **Fournisseurs IA** : Gemini, LLM local compatible OpenAI, Whisper, mode hybride — comportement pour chacun.
- **Données** : ce qui est stocké dans IndexedDB, migration des enregistrements existants, export.
- **Sécurité et confidentialité** : CSP (`script-src 'self'`, `connect-src`), Permissions-Policy Docker, clés API, données envoyées à des tiers.
- **Déploiement** : GitHub Pages et image Docker (listes de fichiers dans `Dockerfile`, `.dockerignore`, `pages.yml`, `release.yml`, `sw.js`).
- **Erreurs et cas limites** : réseau coupé, serveur qui refuse le format, très long enregistrement, plusieurs pistes.
- **Tests** : quel test E2E (`tests/e2e/`) prouve que ça marche, quels mocks sont nécessaires.
- **Hors périmètre** : ce qu'on ne fait volontairement pas.

## Fin du grilling

Quand plus aucune branche n'est ouverte, produire un **récapitulatif des décisions** :
une liste « Décision → choix retenu → raison », plus les points explicitement hors périmètre et
les tests prévus. Demander enfin si on passe à l'implémentation.

Répondre en français.

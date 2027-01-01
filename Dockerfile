# VoxAI — image Docker : serveur web statique (nginx), aucune donnée stockée côté serveur.
# Toutes les données restent dans la base locale (IndexedDB) du navigateur de l'utilisateur.
FROM nginx:1.27-alpine

LABEL org.opencontainers.image.title="VoxAI" \
      org.opencontainers.image.description="Dictaphone intelligent 100 % local (IndexedDB) avec IA Gemini ou LLM local" \
      org.opencontainers.image.licenses="AGPL-3.0" \
      org.opencontainers.image.source="https://github.com/josskrystlik-blip/VoXAI"

# Correctifs de sécurité des paquets Alpine appliqués à chaque construction
# (l'image de base peut contenir des versions vulnérables : openssl, brotli…)
RUN apk upgrade --no-cache

COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY docker/20-voxai-security.sh /docker-entrypoint.d/20-voxai-security.sh
COPY docker/30-voxai-defaults.sh /docker-entrypoint.d/30-voxai-defaults.sh
COPY docker/40-voxai-confluence.sh /docker-entrypoint.d/40-voxai-confluence.sh
COPY index.html theme-init.js i18n.js local-ai.js ai-worker.js app.js series.js ref-files.js onboarding.js db.js confluence.js live.js mp3.js mp3-worker.js pcm-worklet.js style.css sw.js manifest.webmanifest /usr/share/nginx/html/
COPY vendor /usr/share/nginx/html/vendor
COPY lang /usr/share/nginx/html/lang
COPY icons /usr/share/nginx/html/icons

# Facultatif : URL de Confluence à relayer sur /confluence/ (évite les blocages CORS)
ENV CONFLUENCE_URL=""
# Facultatif : réglages par défaut des utilisateurs (voir README, « Déploiement en entreprise »)
ENV VOXAI_PROVIDER="" VOXAI_LLM_URL="" VOXAI_LLM_MODEL="" VOXAI_LLM_API_KEY="" \
    VOXAI_STT_MODE="" VOXAI_STT_URL="" VOXAI_STT_MODEL="" VOXAI_STT_API_KEY="" \
    VOXAI_LANGUAGE="" VOXAI_UI_LANGUAGE="" VOXAI_MODELS_URL="" VOXAI_CONFLUENCE_URL="" VOXAI_DISABLE_CLOUD="false"
# Facultatif : serveurs joignables par le navigateur (CSP connect-src). Vide : tous en http(s),
# sauf avec VOXAI_DISABLE_CLOUD=true où seuls l'application et les serveurs VOXAI_* sont autorisés
ENV VOXAI_CSP_CONNECT_SRC=""

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
  CMD wget -qO- http://127.0.0.1/healthz >/dev/null || exit 1

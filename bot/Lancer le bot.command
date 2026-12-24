#!/bin/bash
# Double-clique sur ce fichier pour lancer le bot (Mac).
cd "$(dirname "$0")" || exit 1

finish() {
  echo
  read -n 1 -s -r -p "Appuie sur une touche pour fermer."
  exit 1
}

if ! command -v node >/dev/null; then
  echo "Node.js n'est pas installé. Télécharge la version LTS sur https://nodejs.org, puis relance."
  finish
fi
if ! node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 12) ? 0 : 1)'; then
  echo "Ta version de Node.js ($(node -v)) est trop ancienne. Installe la version LTS depuis https://nodejs.org, puis relance."
  finish
fi

# Installe les composants la première fois, et après une mise à jour.
if ! cmp -s package-lock.json node_modules/.bard-lock; then
  echo "Installation en cours, une minute..."
  npm ci --omit=dev --no-audit --no-fund || finish
  cp package-lock.json node_modules/.bard-lock
fi

# caffeinate empêche le Mac de se mettre en veille pendant la partie.
if command -v caffeinate >/dev/null; then
  caffeinate -i node src/index.js || finish
else
  node src/index.js || finish
fi

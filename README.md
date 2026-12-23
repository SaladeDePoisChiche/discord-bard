# Bard

Musique d'ambiance pour parties de jeu de rôle : une carte par ambiance, une playlist de mp3 derrière chacune.

- **V1** : lecture sur le téléphone (faite), puis sur Discord avec un bot (à venir).
- **V2** : créer ses propres boutons, gérer les playlists, YouTube.
- **V3** : bot hébergé en permanence sur un VPS.

## Mise en ligne sur Cloudflare

1. **R2** : créer un bucket privé nommé `bard-music`.
2. **Workers & Pages** > Create application > GitHub > `discord-bard`. Garder le nom `discord-bard` et la commande `npx wrangler deploy`, sans commande de build.
3. **Code d'accès** : dans le Worker, Settings > Variables and Secrets, ajouter `ACCESS_CODE` avec le type **Secret**. Choisir une phrase longue. Sans ce code, l'appli reste fermée.

Chaque modification de `main` est ensuite mise en ligne automatiquement.

## Ajouter de la musique

Dans le bucket, un dossier par ambiance : `taverne`, `ville`, `exploration`, `situations`, `combat`. Le nom du fichier sert de titre. Un sous-dossier crée un sous-genre dans la liste, par exemple `ville/Intérieur/Bibliothèque.mp3`. Formats : mp3, m4a, aac, wav, flac.

## Développer

```sh
npm install
cp .dev.vars.example .dev.vars
npx wrangler r2 object put "bard-music/taverne/Essai.mp3" --file essai.mp3 --local
npm run dev
```

`npm run check` vérifie les types.

Le serveur est dans `src/index.ts`, l'interface dans `public/`. Les polices Fraunces et Instrument Sans sont sous licence OFL.

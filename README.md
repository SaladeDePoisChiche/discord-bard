# Bard

Musique d'ambiance pour parties de jeu de rôle : une carte par ambiance, une playlist de mp3 derrière chacune.

- **V1** (codée, à essayer en vraie partie) : lecture sur le téléphone, ou sur Discord avec un bot, volume Discord réglable dans l'appli.
- **V2** : bruitages par-dessus la musique, par exemple vagues ou tempête, changés à la volée.
- **V3** : bot hébergé en permanence sur un VPS, sans ordinateur allumé.

Abandonné :

- **Cartes personnalisées** : les cinq cartes suffisent, un sous-dossier dans le bucket crée déjà un sous-groupe.
- **Gestion des mp3 dans l'appli** : ils sont versés en une fois dans le bucket.
- **YouTube** : la vidéo devrait rester affichée sur le téléphone, et rien d'officiel n'existe pour un bot Discord.

## Mise en ligne sur Cloudflare

1. **R2** : créer un bucket privé nommé `bard-music`.
2. **Workers & Pages** > Create application > GitHub > `discord-bard`. Garder le nom `discord-bard` et la commande `npx wrangler deploy`, sans commande de build.
3. **Code d'accès** : dans le Worker, Settings > Variables and Secrets, ajouter `ACCESS_CODE` avec le type **Secret**. Choisir une phrase longue. Sans ce code, l'appli reste fermée.

Chaque modification de `main` est ensuite mise en ligne automatiquement.

## Ajouter de la musique

Dans le bucket, un dossier par ambiance : `taverne`, `ville`, `exploration`, `situations`, `combat`. Le nom du fichier sert de titre. Un sous-dossier crée un sous-genre dans la liste, par exemple `ville/Intérieur/Bibliothèque.mp3`. Formats : mp3, m4a, aac, wav, flac.

## Bot Discord

Le bot tourne sur un Mac, rejoint le salon vocal où il y a du monde et joue la musique du bucket. L'appli le commande avec le bouton « Discord ».

1. Installer [Node.js](https://nodejs.org) (version LTS).
2. Créer un bot sur le [portail Discord](https://discord.com/developers/applications) et copier son jeton (page Bot, Reset Token).
3. Double-cliquer sur `bot/Lancer le bot.command`.

L'adresse de l'appli, le code d'accès et le jeton sont demandés au premier lancement et gardés dans `bot/.env`, jamais dans le dépôt. Pour les changer, supprimer ce fichier.

Le téléphone et le bot se parlent par un relais Cloudflare (`src/room.ts`). Le son va directement du bucket au bot, sans passer par le téléphone.

`npm test`, dans `bot/`, vérifie la boucle, la reprise et le mélange des pistes.

## Développer

```sh
npm install
cp .dev.vars.example .dev.vars
npx wrangler r2 object put "bard-music/taverne/Essai.mp3" --file essai.mp3 --local
npm run dev
```

`npm run check` vérifie les types.

Le serveur est dans `src/index.ts`, l'interface dans `public/`. Les polices Fraunces et Instrument Sans sont sous licence OFL.

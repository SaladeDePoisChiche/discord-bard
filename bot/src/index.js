import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { Client, Events, GatewayIntentBits, OAuth2Scopes, PermissionFlagsBits } from "discord.js";
import { Mixer } from "./mixer.js";
import { askToken, readToken, saveToken } from "./token.js";
import { Voice } from "./voice.js";

const MUSIC = fileURLToPath(new URL("../musique", import.meta.url));

function stop(message) {
  console.error(`\n${message}`);
  process.exit(1);
}

const file = (await readdir(MUSIC)).filter((name) => /^[^.].*\.(mp3|m4a|aac|wav|flac)$/i.test(name)).sort()[0];
if (!file) stop("Mets un fichier mp3 dans le dossier « bot/musique », puis relance.");

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
client.on(Events.Error, (error) => console.error("Erreur Discord :", error.message));

const ready = new Promise((resolve) => client.once(Events.ClientReady, resolve));
let token = await readToken();
const isNew = !token;
if (isNew) token = await askToken();
try {
  await client.login(token);
} catch (error) {
  if (error.code !== "TokenInvalid") stop(`Discord est injoignable : ${error.message}`);
  if (!isNew) await saveToken("");
  stop("Ce jeton n'est pas valide. Relance le bot et colle-le à nouveau.");
}
if (isNew) await saveToken(token);
await ready;
console.log(`\n${client.user.username} est en ligne.`);

if (!client.guilds.cache.size) {
  console.log("Il n'est encore sur aucun serveur. Ouvre ce lien pour l'inviter :");
  console.log(client.generateInvite({
    scopes: [OAuth2Scopes.Bot],
    permissions: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak],
  }));
}

const mixer = new Mixer(ffmpeg.path);
mixer.play("musique", join(MUSIC, file), {
  onError: (message) => console.error(`Impossible de lire « ${file} » : ${message}`),
});
console.log(`Morceau : ${file}`);
console.log("Va dans un salon vocal, je t'y rejoins. Pour arrêter : Ctrl + C, ou ferme cette fenêtre.\n");

const voice = new Voice(client, mixer);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.once(signal, async () => {
    voice.close();
    await client.destroy();
    process.exit(0);
  });
}

await voice.follow();

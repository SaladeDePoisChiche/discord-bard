import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { Client, Events, GatewayIntentBits, OAuth2Scopes, PermissionFlagsBits } from "discord.js";
import { App, LoginError } from "./app.js";
import { ask, cleanUrl, readConfig, saveConfig } from "./config.js";
import { Mixer } from "./mixer.js";
import { Player } from "./player.js";
import { Voice } from "./voice.js";

function stop(message) {
  console.error(`\n${message}`);
  process.exit(1);
}

const config = await readConfig();

// 1. L'appli en ligne.
config.APP_URL = cleanUrl(config.APP_URL || await ask("Adresse de ton appli (celle que tu ouvres sur ton téléphone) :"));
if (!config.APP_URL) stop("Cette adresse n'est pas valide. Exemple : https://discord-bard.ton-compte.workers.dev");
config.ACCESS_CODE ||= await ask("Code d'accès de l'appli :", { secret: true });
const app = new App(config.APP_URL, config.ACCESS_CODE);
try {
  await app.login();
} catch (error) {
  if (error instanceof LoginError) {
    await saveConfig({ ...config, ACCESS_CODE: "" });
    stop(`${error.message} Relance le bot et écris-le à nouveau.`);
  }
  await saveConfig({ ...config, APP_URL: "" });
  stop(`Appli injoignable à ${config.APP_URL} (${error.message}). Relance le bot et vérifie l'adresse.`);
}
await saveConfig(config);

// 2. Discord.
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
client.on(Events.Error, (error) => console.error("Erreur Discord :", error.message));
const ready = new Promise((resolve) => client.once(Events.ClientReady, resolve));
config.DISCORD_TOKEN ||= await ask("Jeton du bot Discord (portail Discord, page Bot, Reset Token) :", { secret: true });
try {
  await client.login(config.DISCORD_TOKEN);
} catch (error) {
  if (error.code !== "TokenInvalid") stop(`Discord est injoignable : ${error.message}`);
  await saveConfig({ ...config, DISCORD_TOKEN: "" });
  stop("Ce jeton n'est pas valide. Relance le bot et colle-le à nouveau.");
}
await saveConfig(config);
await ready;
console.log(`\n${client.user.username} est en ligne.`);
if (!client.guilds.cache.size) {
  console.log("Il n'est encore sur aucun serveur. Ouvre ce lien pour l'inviter :");
  console.log(client.generateInvite({
    scopes: [OAuth2Scopes.Bot],
    permissions: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak],
  }));
}

// 3. Le son, commandé par l'appli.
await app.serveMusic();
const mixer = new Mixer(ffmpeg.path);
const voice = new Voice(client, mixer, () => player.report());
const player = new Player({
  mixer,
  musicUrl: (path) => app.musicUrl(path),
  channel: () => voice.channel,
  send: (message) => app.send(message),
});

async function quit(code = 0) {
  app.close();
  voice.close();
  await client.destroy();
  process.exit(code);
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(signal, () => quit());

app.listen({
  onOpen: () => {
    console.log("Relié à l'appli. Touche « Discord » en haut de l'appli pour jouer ici.");
    player.report();
  },
  onMessage: (message) => player.handle(message),
  onReplaced: () => {
    console.error("\nLe bot a été lancé ailleurs, celui-ci s'arrête.");
    quit(1);
  },
});
console.log("Va dans un salon vocal, je t'y rejoins. Pour arrêter : Ctrl + C, ou ferme cette fenêtre.\n");
await voice.follow();

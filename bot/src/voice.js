import {
  AudioPlayerStatus, NoSubscriberBehavior, StreamType, VoiceConnectionStatus,
  createAudioPlayer, createAudioResource, entersState, joinVoiceChannel,
} from "@discordjs/voice";
import { Events } from "discord.js";

const people = (channel) => channel.members.filter((member) => !member.user.bot).size;

/** Rejoint le salon vocal où il y a du monde, et y envoie le son du mélangeur. */
export class Voice {
  #client;
  #mixer;
  #player;
  #connection = null;
  #busy = false;
  #again = false;

  /** @param {() => void} onChange appelé quand le bot arrive dans un salon ou le quitte */
  constructor(client, mixer, onChange) {
    this.onChange = onChange;
    this.#client = client;
    this.#mixer = mixer;
    this.#player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause } });
    this.#player.on("error", (error) => {
      console.error("Erreur de lecture :", error.message);
    });
    this.#player.play(createAudioResource(mixer, { inputType: StreamType.Raw }));
    this.#player.on(AudioPlayerStatus.Idle, () => console.error("Le son s'est arrêté. Relance le bot."));
    client.on(Events.VoiceStateUpdate, () => this.follow());
  }

  /** Nom du salon où le son sort, ou null. */
  get channel() {
    if (this.#connection?.state.status !== VoiceConnectionStatus.Ready) return null;
    return this.#client.channels.cache.get(this.#connection.joinConfig.channelId)?.name ?? null;
  }

  #busiest() {
    const channels = this.#client.guilds.cache
      .flatMap((guild) => guild.channels.cache.filter((channel) => channel.isVoiceBased() && people(channel) > 0));
    return channels.sort((a, b) => people(b) - people(a)).first() ?? null;
  }

  /** Va où il y a du monde ; reste sur place tant que le salon n'est pas vide. */
  async follow() {
    if (this.#busy) {
      this.#again = true;
      return;
    }
    this.#busy = true;
    try {
      const current = this.#client.channels.cache.get(this.#connection?.joinConfig.channelId);
      if (current && people(current) > 0) return;
      const target = this.#busiest();
      if (target) await this.#join(target);
      else if (this.#connection) {
        this.leave();
        console.log("Plus personne dans le salon. J'attends.");
      }
    } finally {
      this.#busy = false;
      if (this.#again) {
        this.#again = false;
        this.follow();
      }
    }
  }

  async #join(channel) {
    this.leave();
    console.log(`Je rejoins « ${channel.name} » sur ${channel.guild.name}...`);
    if (!channel.joinable || !channel.speakable) {
      console.error("Il me manque le droit de me connecter ou de parler dans ce salon.");
      return;
    }
    const connection = joinVoiceChannel({
      channelId: channel.id,
      guildId: channel.guild.id,
      adapterCreator: channel.guild.voiceAdapterCreator,
      selfDeaf: true,
    });
    this.#connection = connection;
    connection.on("error", (error) => console.error("Erreur de connexion vocale :", error.message));
    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      try {
        // Déplacement de salon ou petite coupure : la connexion revient seule.
        await Promise.race([
          entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
          entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
        ]);
      } catch {
        if (this.#connection === connection) {
          this.leave();
          console.log("Déconnecté du salon. Je reviendrai au prochain mouvement dans un salon vocal.");
        }
      }
    });
    connection.on("stateChange", (before, after) => {
      if (before.status !== after.status) this.onChange();
    });
    connection.subscribe(this.#player);
    try {
      await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
      console.log("Connecté au salon.");
    } catch {
      if (this.#connection !== connection) return;
      this.leave();
      console.error("Connexion au salon impossible. Vérifie ta connexion, ou un éventuel VPN ou pare-feu.");
    }
  }

  leave() {
    const connection = this.#connection;
    this.#connection = null;
    if (connection && connection.state.status !== VoiceConnectionStatus.Destroyed) connection.destroy();
    this.onChange();
  }

  close() {
    this.leave();
    this.#player.stop(true);
    this.#mixer.destroy();
  }
}

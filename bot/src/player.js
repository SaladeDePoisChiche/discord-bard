const MUSIC = "musique";

/** L'oreille n'est pas linéaire : au carré, la moitié du curseur sonne comme la moitié du son. */
const gain = (volume) => (volume ?? 1) ** 2;

/** Exécute les commandes de l'appli et décrit ce qui joue. */
export class Player {
  #url = null;
  #playing = false;
  #error = false;
  #volume = null; // de 0 à 1, null tant que l'appli ne l'a pas réglé
  #last = null; // identifiant de la dernière commande, pour que l'appli s'y retrouve

  constructor({ mixer, musicUrl, channel, send }) {
    this.mixer = mixer;
    this.musicUrl = musicUrl;
    this.channel = channel;
    this.send = send;
  }

  report() {
    this.send({
      type: "state",
      last: this.#last,
      url: this.#url,
      playing: this.#playing,
      time: this.mixer.position(MUSIC),
      channel: this.channel(),
      volume: this.#volume,
      ...(this.#error && { error: true }),
    });
  }

  handle(command) {
    if (typeof command.id === "string") this.#last = command.id;
    if (Number.isFinite(command.volume)) {
      this.#volume = Math.min(1, Math.max(0, command.volume));
      this.mixer.setVolume(MUSIC, gain(this.#volume));
    }
    if (command.type === "play") this.#play(command);
    else if (command.type === "pause" || command.type === "resume") {
      this.#playing = command.type === "resume" && this.#url !== null;
      this.mixer.setPaused(MUSIC, !this.#playing);
    } else if (command.type === "stop") this.#stop();
    else if (command.type !== "state?" && command.type !== "volume") return;
    this.report();
  }

  #play({ url, time, paused }) {
    if (typeof url !== "string" || !url.startsWith("/api/audio/")) return;
    this.#url = url;
    this.#playing = !paused;
    this.#error = false;
    this.mixer.play(MUSIC, this.musicUrl(url), {
      time: Number.isFinite(time) && time > 0 ? time : 0,
      paused: Boolean(paused),
      volume: gain(this.#volume),
      onLoop: () => this.report(),
      onError: () => {
        console.error(`Impossible de lire « ${this.#title()} ».`);
        this.#playing = false;
        this.#error = true;
        this.report();
        this.#error = false;
        this.#stop();
      },
    });
    console.log(`♪ ${this.#title()}`);
  }

  #title() {
    return decodeURIComponent(this.#url.split("/").at(-1)).replace(/\.\w+$/, "");
  }

  #stop() {
    this.mixer.stop(MUSIC);
    this.#url = null;
    this.#playing = false;
  }
}

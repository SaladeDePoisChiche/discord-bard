const ANSWER_MS = 5000;
const PING_MS = 25_000;

/** Le bot Discord, vu du téléphone : ses commandes et ce qu'il joue. */
export class Remote {
  online = false;
  url = null;
  playing = false;
  channel = null;
  volume = 1; // de 0 à 1
  #time = 0;
  #timeAt = 0;
  #socket = null;
  #wanted = false;
  #retry = null;
  #delay = 1000;
  #waiting = null; // dernière commande sans réponse
  #waitTimer = null;
  #volumeTimer = null;

  constructor(onChange, onProblem) {
    this.onChange = onChange;
    this.onProblem = onProblem;
    setInterval(() => {
      if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send("ping");
    }, PING_MS);
  }

  /** Position estimée : le bot ne l'envoie qu'aux changements. */
  position() {
    const running = this.playing && this.channel;
    return this.#time + (running ? (performance.now() - this.#timeAt) / 1000 : 0);
  }

  #setTime(time) {
    this.#time = time;
    this.#timeAt = performance.now();
  }

  connect() {
    this.#wanted = true;
    if (this.#socket) return;
    clearTimeout(this.#retry);
    const socket = new WebSocket(`${location.origin.replace(/^http/, "ws")}/api/live?role=app`);
    this.#socket = socket;
    socket.onmessage = ({ data }) => {
      if (socket !== this.#socket || data === "pong") return;
      this.#delay = 1000;
      this.#receive(JSON.parse(data));
    };
    socket.onclose = () => {
      if (socket !== this.#socket) return;
      this.#socket = null;
      if (this.online) {
        this.online = false;
        this.onChange();
      }
      if (this.#wanted) this.#retry = setTimeout(() => this.connect(), this.#delay);
      this.#delay = Math.min(this.#delay * 2, 15_000);
    };
  }

  disconnect() {
    this.#wanted = false;
    clearTimeout(this.#retry);
    const socket = this.#socket;
    this.#socket = null;
    socket?.close();
    this.online = false;
  }

  /** Repart sur un lien neuf, sans afficher de coupure entre-temps. */
  reconnect() {
    const { online } = this;
    this.disconnect();
    this.online = online;
    this.#delay = 1000;
    this.connect();
  }

  #receive(message) {
    if (message.type === "bot") {
      this.online = message.online;
      if (!message.online) this.#answered();
    } else if (message.type === "state") {
      this.online = true;
      // État parti avant notre dernière commande : dépassé.
      if (this.#waiting && message.last !== this.#waiting) return;
      this.#answered();
      this.url = message.url;
      this.playing = message.playing;
      this.channel = message.channel;
      this.volume = message.volume ?? this.volume;
      this.#setTime(message.time);
      if (message.error) this.onProblem("Lecture impossible");
    }
    this.onChange();
  }

  #answered() {
    this.#waiting = null;
    clearTimeout(this.#waitTimer);
  }

  #send(command) {
    if (this.#socket?.readyState !== WebSocket.OPEN) {
      this.onProblem("Connexion en cours, réessaie");
      return;
    }
    const id = Math.random().toString(36).slice(2);
    this.#answered();
    this.#waiting = id;
    this.#waitTimer = setTimeout(() => {
      this.#waiting = null;
      this.online = false;
      this.onProblem("Le bot ne répond pas");
      this.reconnect();
    }, ANSWER_MS);
    this.#socket.send(JSON.stringify({ ...command, id }));
  }

  // L'appli réagit tout de suite ; la réponse du bot confirme ensuite.
  play(url, time, paused = false) {
    this.url = url;
    this.playing = !paused;
    this.#setTime(time);
    this.#send({ type: "play", url, time, paused, volume: this.volume });
  }

  setVolume(volume) {
    this.volume = volume;
    // Le doigt envoie des dizaines de valeurs par seconde : on en transmet dix au plus.
    this.#volumeTimer ??= setTimeout(() => {
      this.#volumeTimer = null;
      if (this.online) this.#send({ type: "volume", volume: this.volume });
    }, 100);
  }

  pause() {
    this.#setTime(this.position());
    this.playing = false;
    this.#send({ type: "pause" });
  }

  resume() {
    this.#setTime(this.position());
    this.playing = true;
    this.#send({ type: "resume" });
  }

  stop() {
    this.url = null;
    this.playing = false;
    this.#send({ type: "stop" });
  }
}

import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as wait } from "node:timers/promises";
import { WebSocket } from "ws";

const CHUNK = 1024 * 1024; // environ 40 secondes de musique
const PING_MS = 20_000;
const SILENCE_MS = 50_000;

export class LoginError extends Error {}

/** L'appli en ligne, vue du bot : le lien en direct et la musique du R2. */
export class App {
  #url;
  #code;
  #cookie = "";
  #socket = null;
  #closed = false;
  #server = null;
  #secret = randomBytes(16).toString("hex");

  constructor(url, code) {
    this.#url = url;
    this.#code = code;
  }

  async login() {
    const response = await fetch(`${this.#url}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: this.#code }),
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 401) throw new LoginError("Ce n'est pas le bon code d'accès.");
    const cookie = response.headers.getSetCookie()[0]?.split(";")[0];
    if (!response.ok || !cookie) throw new Error(`réponse ${response.status} de l'appli`);
    this.#cookie = cookie;
  }

  /** Garde le lien ouvert, et le rétablit après une coupure. */
  async listen({ onOpen, onMessage, onReplaced }) {
    let delay = 1000;
    while (!this.#closed) {
      const socket = new WebSocket(`${this.#url.replace(/^http/, "ws")}/api/live?role=bot`, {
        headers: { Cookie: this.#cookie },
        handshakeTimeout: 15_000,
      });
      this.#socket = socket;
      let heard = Date.now();
      const ping = setInterval(() => {
        if (Date.now() - heard > SILENCE_MS) socket.terminate();
        else if (socket.readyState === WebSocket.OPEN) socket.send("ping");
      }, PING_MS);
      socket.on("open", () => {
        delay = 1000;
        onOpen();
      });
      socket.on("message", (data) => {
        heard = Date.now();
        const text = data.toString();
        if (text === "pong") return;
        try {
          onMessage(JSON.parse(text));
        } catch (error) {
          console.error("Message ignoré :", error.message);
        }
      });
      let refused = false;
      socket.on("unexpected-response", (request, response) => {
        refused = response.statusCode === 401;
        request.destroy();
        socket.terminate();
      });
      socket.on("error", () => {}); // "close" suit toujours
      const [code] = await new Promise((resolve) => socket.once("close", (...args) => resolve(args)));
      clearInterval(ping);
      if (this.#closed) return;
      if (code === 4000) {
        onReplaced();
        return;
      }
      if (refused) await this.login().catch((error) => console.error("Connexion à l'appli :", error.message));
      console.log("Lien avec l'appli coupé, je réessaie...");
      await wait(delay);
      delay = Math.min(delay * 2, 15_000);
    }
  }

  send(message) {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(message));
  }

  /** Un bout de fichier. Insiste tant que le réseau est coupé. */
  async #chunk(path, start, signal) {
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await fetch(this.#url + path, {
          headers: { Cookie: this.#cookie, Range: `bytes=${start}-${start + CHUNK - 1}` },
          signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
        });
        if (response.status === 401) await this.login();
        else if (response.status === 206) {
          const size = Number(response.headers.get("Content-Range").split("/")[1]);
          return { data: Buffer.from(await response.arrayBuffer()), size, type: response.headers.get("Content-Type") };
        } else {
          await response.body?.cancel();
          if (response.status < 500) return { status: response.status };
        }
      } catch (error) {
        if (signal.aborted) throw error;
        if (attempt === 2) console.log("Réseau difficile, je continue d'essayer...");
      }
      await wait(Math.min(500 * 2 ** attempt, 5000), undefined, { signal });
    }
  }

  /**
   * Petit serveur, joignable de cet ordinateur seulement, qui donne la musique à ffmpeg.
   * Il découpe les longs fichiers et garde un morceau d'avance contre les coupures.
   */
  async serveMusic() {
    this.#server = createServer((request, response) => {
      const abort = new AbortController();
      response.on("close", () => abort.abort());
      this.#relay(request, response, abort.signal).catch(() => response.destroy());
    });
    this.#server.listen(0, "127.0.0.1");
    await once(this.#server, "listening");
  }

  musicUrl(path) {
    return `http://127.0.0.1:${this.#server.address().port}/${this.#secret}${path}`;
  }

  async #relay(request, response, signal) {
    const prefix = `/${this.#secret}`;
    if (!request.url.startsWith(`${prefix}/api/audio/`)) return void response.writeHead(404).end();
    const path = request.url.slice(prefix.length);
    let start = Number(/^bytes=(\d+)-/.exec(request.headers.range ?? "")?.[1] ?? 0);
    let current = await this.#chunk(path, start, signal);
    if (current.status) return void response.writeHead(current.status).end();
    const { size, type } = current;
    response.writeHead(request.headers.range ? 206 : 200, {
      "Content-Type": type,
      "Content-Length": size - start,
      "Accept-Ranges": "bytes",
      ...(request.headers.range && { "Content-Range": `bytes ${start}-${size - 1}/${size}` }),
    });
    while (true) {
      start += current.data.length;
      const upcoming = start < size ? this.#chunk(path, start, signal) : null;
      upcoming?.catch(() => {}); // l'erreur est traitée au tour suivant
      if (!response.write(current.data)) await once(response, "drain", { signal });
      if (!upcoming) break;
      current = await upcoming;
      if (current.status) throw new Error(`réponse ${current.status}`);
    }
    response.end();
  }

  close() {
    this.#closed = true;
    this.#socket?.close();
    this.#server?.closeAllConnections();
    this.#server?.close();
  }
}

import { spawn } from "node:child_process";
import { Readable } from "node:stream";

// Format attendu par Discord : 48 kHz, stéréo, 16 bits, par tranches de 20 ms.
export const FRAME_BYTES = 48_000 * 2 * 2 * 0.02;
const SECOND = FRAME_BYTES * 50;
const BUFFER_HIGH = SECOND * 3;
const BUFFER_LOW = SECOND * 2;
const MAX_FAILURES = 5;

/** Un morceau joué en boucle. ffmpeg le décode, avec environ 3 secondes d'avance. */
class Track {
  #chunks = [];
  #size = 0;
  #process = null;
  #retry = null;
  #failures = 0;
  #closed = false;

  constructor({ ffmpeg, input, volume = 1, onError }) {
    this.ffmpeg = ffmpeg;
    this.input = input;
    this.volume = volume;
    this.onError = onError;
    this.#decode();
  }

  #decode() {
    const child = spawn(this.ffmpeg, [
      "-loglevel", "error", "-nostdin",
      "-i", this.input,
      "-vn", "-f", "s16le", "-ar", "48000", "-ac", "2", "pipe:1",
    ], { stdio: ["ignore", "pipe", "pipe"] });
    this.#process = child;
    let received = false;
    let message = "";
    child.stderr.on("data", (data) => { message = (message + data).slice(-500); });
    child.stdout.on("data", (data) => {
      received = true;
      this.#chunks.push(data);
      this.#size += data.length;
      if (this.#size > BUFFER_HIGH) child.stdout.pause();
    });
    child.on("error", (error) => { message = error.message; });
    child.on("close", () => {
      if (this.#closed) return;
      this.#process = null;
      this.#failures = received ? 0 : this.#failures + 1;
      if (this.#failures >= MAX_FAILURES) {
        this.onError?.(message.trim() || "fichier illisible");
        return;
      }
      // Fin du fichier : on le redécode aussitôt, l'avance masque la reprise.
      if (received) this.#decode();
      else this.#retry = setTimeout(() => this.#decode(), 300 * this.#failures);
    });
  }

  /** Les 20 prochaines millisecondes, ou null si rien n'est encore prêt. */
  read() {
    if (this.#size < FRAME_BYTES) return null;
    const frame = Buffer.allocUnsafe(FRAME_BYTES);
    let filled = 0;
    while (filled < FRAME_BYTES) {
      const chunk = this.#chunks[0];
      const copied = chunk.copy(frame, filled);
      filled += copied;
      if (copied === chunk.length) this.#chunks.shift();
      else this.#chunks[0] = chunk.subarray(copied);
    }
    this.#size -= FRAME_BYTES;
    if (this.#size < BUFFER_LOW) this.#process?.stdout.resume();
    return frame;
  }

  close() {
    this.#closed = true;
    clearTimeout(this.#retry);
    this.#process?.kill("SIGKILL");
    this.#chunks = [];
    this.#size = 0;
  }
}

/**
 * Additionne plusieurs pistes en un seul flux continu.
 * Remplacer une piste ne touche pas aux autres ; sans piste, le flux est silencieux.
 */
export class Mixer extends Readable {
  #tracks = new Map();

  constructor(ffmpeg) {
    // Peu d'avance ici, pour qu'un changement s'entende vite.
    super({ highWaterMark: FRAME_BYTES * 2 });
    this.ffmpeg = ffmpeg;
  }

  /** @param {string} name nom de la piste, par exemple « musique » ou « bruitage » */
  play(name, input, { volume, onError } = {}) {
    this.stop(name);
    this.#tracks.set(name, new Track({ ffmpeg: this.ffmpeg, input, volume, onError }));
  }

  stop(name) {
    this.#tracks.get(name)?.close();
    this.#tracks.delete(name);
  }

  _read() {
    const output = Buffer.alloc(FRAME_BYTES);
    for (const track of this.#tracks.values()) {
      const frame = track.read();
      if (!frame) continue;
      for (let i = 0; i < FRAME_BYTES; i += 2) {
        const sum = output.readInt16LE(i) + Math.round(frame.readInt16LE(i) * track.volume);
        output.writeInt16LE(Math.max(-32768, Math.min(32767, sum)), i);
      }
    }
    this.push(output);
  }

  _destroy(error, callback) {
    for (const name of [...this.#tracks.keys()]) this.stop(name);
    callback(error);
  }
}

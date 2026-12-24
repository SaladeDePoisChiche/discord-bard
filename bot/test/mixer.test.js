import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { FRAME_BYTES, Mixer } from "../src/mixer.js";

const folder = mkdtempSync(join(tmpdir(), "bard-"));
after(() => rmSync(folder, { recursive: true }));

function tone(name, frequency, seconds) {
  const path = join(folder, name);
  execFileSync(ffmpeg.path, ["-loglevel", "error", "-f", "lavfi", "-i", `sine=frequency=${frequency}:duration=${seconds}`, path]);
  return path;
}

const low = tone("low.mp3", 300, 2);
const high = tone("high.mp3", 1500, 2);

/** Lit comme Discord : une tranche toutes les 20 ms (ici plus vite, à `speed` fois le réel). */
async function listen(mixer, seconds, speed = 4) {
  const frames = [];
  const start = performance.now();
  while (frames.length < seconds * 50) {
    const due = ((performance.now() - start) / 20) * speed;
    while (frames.length < due) {
      const frame = mixer.read(FRAME_BYTES);
      if (!frame) break;
      frames.push(frame);
    }
    await wait(2);
  }
  return Buffer.concat(frames);
}

/** Force d'une fréquence dans le son (algorithme de Goertzel). */
function strength(pcm, frequency) {
  const k = 2 * Math.cos((2 * Math.PI * frequency) / 48_000);
  const count = pcm.length / 4;
  let a = 0;
  let b = 0;
  for (let i = 0; i < count; i++) [a, b] = [pcm.readInt16LE(i * 4) + k * a - b, a];
  return Math.sqrt(a * a + b * b - k * a * b) / count;
}

const isSilent = (frame) => frame.every((byte) => byte === 0);

test("le morceau tourne en boucle sans trou", async () => {
  const mixer = new Mixer(ffmpeg.path);
  mixer.play("musique", low);
  await wait(500);
  const pcm = (await listen(mixer, 7)).subarray(FRAME_BYTES * 5);
  let silent = 0;
  for (let i = 0; i < pcm.length; i += FRAME_BYTES) silent += isSilent(pcm.subarray(i, i + FRAME_BYTES));
  // Trois boucles : seul le petit blanc propre au format mp3 est toléré.
  assert.ok(silent <= 9, `${silent} tranches silencieuses`);
  mixer.destroy();
});

test("changer le bruitage laisse la musique continuer", async () => {
  const mixer = new Mixer(ffmpeg.path);
  mixer.play("musique", low);
  mixer.play("bruitage", high, { volume: 0.5 });
  await wait(500);
  await listen(mixer, 0.2);
  const both = await listen(mixer, 1);
  assert.ok(strength(both, 300) > 500 && strength(both, 1500) > 250);
  assert.ok(strength(both, 300) > strength(both, 1500) * 1.7, "le volume du bruitage est appliqué");
  mixer.stop("bruitage");
  await listen(mixer, 0.2);
  const alone = await listen(mixer, 1);
  assert.ok(strength(alone, 300) > 500);
  assert.ok(strength(alone, 1500) < 5);
  mixer.destroy();
});

test("un fichier abîmé est signalé, le flux reste silencieux", async () => {
  const bad = join(folder, "bad.mp3");
  writeFileSync(bad, "pas un mp3");
  const mixer = new Mixer(ffmpeg.path);
  const error = new Promise((resolve) => mixer.play("musique", bad, { onError: resolve }));
  assert.match(await error, /Invalid|invalid|illisible/);
  assert.ok(isSilent(await listen(mixer, 0.2)));
  mixer.destroy();
});

test("reprend à la position demandée, puis repart de zéro à chaque boucle", async () => {
  const mixer = new Mixer(ffmpeg.path);
  let loops = 0;
  mixer.play("musique", low, { time: 1.5, onLoop: () => loops++ });
  await wait(500);
  await listen(mixer, 0.2);
  assert.ok(Math.abs(mixer.position("musique") - 1.7) < 0.1, `position ${mixer.position("musique")}`);
  await listen(mixer, 1);
  assert.equal(loops, 1);
  assert.ok(Math.abs(mixer.position("musique") - 0.7) < 0.15, `position ${mixer.position("musique")}`);
  mixer.setPaused("musique", true);
  const before = mixer.position("musique");
  await listen(mixer, 0.2);
  assert.ok(isSilent((await listen(mixer, 0.2)).subarray(-FRAME_BYTES)));
  assert.ok(mixer.position("musique") - before < 0.05);
  mixer.destroy();
});

test("une position au-delà de la fin reprend au début", async () => {
  const mixer = new Mixer(ffmpeg.path);
  mixer.play("musique", low, { time: 60 });
  await wait(1200);
  await listen(mixer, 0.4);
  assert.ok(mixer.position("musique") < 1, `position ${mixer.position("musique")}`);
  mixer.destroy();
});

import { chmod, readFile, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";

const FILE = fileURLToPath(new URL("../.env", import.meta.url));
const NAMES = ["APP_URL", "ACCESS_CODE", "DISCORD_TOKEN"];

/** Réglages gardés dans bot/.env, sur cet ordinateur uniquement. */
export async function readConfig() {
  const saved = await readFile(FILE, "utf8").catch(() => "");
  return Object.fromEntries(NAMES.map((name) => {
    const line = new RegExp(`^${name}=(.*)$`, "m").exec(saved)?.[1];
    return [name, (process.env[name] ?? line ?? "").trim()];
  }));
}

export async function saveConfig(config) {
  await writeFile(FILE, NAMES.map((name) => `${name}=${config[name]}\n`).join(""), { mode: 0o600 });
  await chmod(FILE, 0o600);
}

export async function ask(question, { secret = false } = {}) {
  console.log(`\n${question}`);
  if (secret) console.log("Rien ne s'affiche quand tu écris ou colles, c'est normal. Appuie sur Entrée à la fin.");
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const prompt = createInterface({
    input: process.stdin,
    output: secret ? silent : process.stdout,
    terminal: process.stdin.isTTY,
  });
  prompt.on("SIGINT", () => process.exit(0));
  const answer = (await prompt.question(secret ? "" : "> ")).trim();
  prompt.close();
  return answer;
}

/** « monappli.workers.dev/ » devient « https://monappli.workers.dev ». Null si ce n'est pas une adresse. */
export function cleanUrl(text) {
  const url = URL.parse(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  if (!url?.hostname) return null;
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (!local && (url.protocol !== "https:" || !url.hostname.includes("."))) return null;
  return url.origin;
}

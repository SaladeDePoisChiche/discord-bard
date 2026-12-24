import { chmod, readFile, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";

const FILE = fileURLToPath(new URL("../.env", import.meta.url));

/** Le jeton reste dans bot/.env, sur cet ordinateur, et n'est jamais affiché. */
export async function readToken() {
  if (process.env.DISCORD_TOKEN) return process.env.DISCORD_TOKEN.trim();
  const saved = await readFile(FILE, "utf8").catch(() => "");
  return /^DISCORD_TOKEN=(.+)$/m.exec(saved)?.[1].trim() ?? "";
}

export async function askToken() {
  console.log("\nColle le jeton du bot Discord, puis appuie sur Entrée.");
  console.log("Il reste sur cet ordinateur. Rien ne s'affiche quand tu colles, c'est normal.");
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const prompt = createInterface({ input: process.stdin, output: silent, terminal: process.stdin.isTTY });
  prompt.on("SIGINT", () => process.exit(0));
  const token = (await prompt.question("")).trim();
  prompt.close();
  return token;
}

export async function saveToken(token) {
  await writeFile(FILE, `DISCORD_TOKEN=${token}\n`, { mode: 0o600 });
  await chmod(FILE, 0o600);
}

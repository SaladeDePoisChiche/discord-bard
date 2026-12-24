export { Room } from "./room";

/** ACCESS_CODE est un secret Cloudflare : absent de wrangler.jsonc, il peut ne pas être défini. */
type AppEnv = Env & { ACCESS_CODE?: string };

/** group : sous-dossier éventuel, par exemple « Intérieur » dans ville/Intérieur/. */
type Track = { source: "local"; title: string; group: string; url: string };

const COOKIE = "bard_session";
const ONE_YEAR = 60 * 60 * 24 * 365;

const AUDIO_TYPES: Record<string, string> = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  wav: "audio/wav",
  flac: "audio/flac",
};

const encoder = new TextEncoder();

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

/** Le jeton dépend du code : changer le code déconnecte tous les appareils. */
async function sessionToken(code: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(code), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode("bard-session-v1")));
  return Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sameSecret(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([a, b].map((v) => crypto.subtle.digest("SHA-256", encoder.encode(v))));
  return crypto.subtle.timingSafeEqual(x, y);
}

function readCookie(request: Request): string {
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const [name, value] = part.trim().split("=");
    if (name === COOKIE) return value ?? "";
  }
  return "";
}

async function login(request: Request, env: AppEnv, code: string): Promise<Response> {
  const ip = request.headers.get("CF-Connecting-IP") ?? "inconnue";
  const { success } = await env.LOGIN_LIMITER.limit({ key: ip });
  if (!success) return json({ error: "too_many" }, 429);

  if (Number(request.headers.get("Content-Length") ?? 0) > 1000) return json({ error: "bad_request" }, 413);
  const body: unknown = await request.json().catch(() => null);
  const given = body && typeof body === "object" && "code" in body ? body.code : null;
  if (typeof given !== "string" || !(await sameSecret(given.trim(), code))) return json({ error: "wrong_code" }, 401);

  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return json({ ok: true }, 200, {
    "Set-Cookie": `${COOKIE}=${await sessionToken(code)}; Path=/; Max-Age=${ONE_YEAR}; HttpOnly; SameSite=Strict${secure}`,
  });
}

const extension = (key: string) => key.slice(key.lastIndexOf(".") + 1).toLowerCase();

/** « Forêt » et « foret » désignent la même ambiance. */
const normalize = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();

/** Anciens noms de dossiers, toujours acceptés. */
const MERGED: Record<string, string> = { foret: "exploration", grotte: "exploration", nuit: "situations" };

async function library(env: AppEnv): Promise<Response> {
  const moods: Record<string, Track[]> = {};
  let cursor: string | undefined;
  do {
    const page: R2Objects = await env.MUSIC.list({ cursor });
    for (const { key } of page.objects) {
      const slash = key.indexOf("/");
      const file = key.slice(key.lastIndexOf("/") + 1);
      if (slash < 1 || file.startsWith(".") || !(extension(key) in AUDIO_TYPES)) continue;
      const folder = normalize(key.slice(0, slash));
      (moods[MERGED[folder] ?? folder] ??= []).push({
        source: "local",
        title: file.slice(0, file.lastIndexOf(".")),
        group: key.split("/").slice(1, -1)[0]?.trim() ?? "",
        url: "/api/audio/" + key.split("/").map(encodeURIComponent).join("/"),
      });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return json({ moods });
}

/** Renvoie null si l'en-tête est absent ou illisible, "invalid" s'il est hors du fichier. */
function parseRange(header: string | null, size: number): { offset: number; length: number } | null | "invalid" {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start >= size || end < start) return "invalid";
  return { offset: start, length: end - start + 1 };
}

/** Safari exige les réponses partielles (206) pour lire de l'audio. */
async function audio(request: Request, env: AppEnv, path: string): Promise<Response> {
  let key: string;
  try {
    key = path.split("/").map(decodeURIComponent).join("/");
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  const type = AUDIO_TYPES[extension(key)];
  const info = type ? await env.MUSIC.head(key) : null;
  if (!type || !info) return json({ error: "not_found" }, 404);

  const headers = new Headers({
    "Content-Type": type,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=86400",
    ETag: info.httpEtag,
  });
  const range = parseRange(request.headers.get("Range"), info.size);
  if (range === "invalid") {
    headers.set("Content-Range", `bytes */${info.size}`);
    return new Response(null, { status: 416, headers });
  }
  headers.set("Content-Length", String(range?.length ?? info.size));
  if (range) headers.set("Content-Range", `bytes ${range.offset}-${range.offset + range.length - 1}/${info.size}`);
  const status = range ? 206 : 200;
  if (request.method === "HEAD") return new Response(null, { status, headers });

  const object = await env.MUSIC.get(key, range ? { range } : undefined);
  if (!object) return json({ error: "not_found" }, 404);
  return new Response(object.body, { status, headers });
}

/** Lien en direct entre les téléphones et le bot. */
function live(request: Request, env: AppEnv): Promise<Response> | Response {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return json({ error: "bad_request" }, 426);
  // Un navigateur envoie toujours Origin : on refuse les autres sites.
  const origin = request.headers.get("Origin");
  if (origin && URL.parse(origin)?.host !== new URL(request.url).host) return json({ error: "origin" }, 403);
  return env.ROOM.getByName("bard").fetch(request);
}

export default {
  async fetch(request, env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith("/api/")) return new Response("Page introuvable", { status: 404 });

    // Sans code configuré, tout reste fermé.
    const code = env.ACCESS_CODE?.trim();
    if (!code) return json({ error: "no_code" }, 503);

    if (pathname === "/api/login" && request.method === "POST") return login(request, env, code);
    if (!(await sameSecret(readCookie(request), await sessionToken(code)))) return json({ error: "login" }, 401);

    if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "method" }, 405);
    try {
      if (pathname === "/api/live") return await live(request, env);
      if (pathname === "/api/library") return await library(env);
      if (pathname.startsWith("/api/audio/")) return await audio(request, env, pathname.slice("/api/audio/".length));
    } catch (error) {
      console.error(JSON.stringify({ message: "music storage error", path: pathname, error: String(error) }));
      return json({ error: "storage" }, 502);
    }
    return json({ error: "not_found" }, 404);
  },
} satisfies ExportedHandler<AppEnv>;

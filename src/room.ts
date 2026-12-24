import { DurableObject } from "cloudflare:workers";

const MAX_MESSAGE = 4000;
const BOT_SILENCE_MS = 60_000;

/**
 * Relie en direct les téléphones (« app ») et le bot Discord (« bot »).
 * Ne garde rien : le bot connaît l'état de la lecture, ce relais fait suivre.
 */
export class Room extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Réponse automatique, sans réveiller ni facturer l'objet.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  override async fetch(request: Request): Promise<Response> {
    const role = new URL(request.url).searchParams.get("role") === "bot" ? "bot" : "app";
    const { 0: client, 1: server } = new WebSocketPair();
    if (role === "bot") for (const old of this.ctx.getWebSockets("bot")) old.close(4000, "remplacé");
    this.ctx.acceptWebSocket(server, [role]);
    server.serializeAttachment({ since: Date.now() });

    if (role === "bot") this.toApps({ type: "bot", online: true });
    else {
      const bot = this.bot();
      server.send(JSON.stringify({ type: "bot", online: Boolean(bot) }));
      bot?.send(JSON.stringify({ type: "state?" }));
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Le bot connecté, s'il donne encore signe de vie (Mac en veille, réseau coupé...). */
  private bot(except?: WebSocket): WebSocket | undefined {
    return this.ctx.getWebSockets("bot").find((socket) => {
      if (socket === except || socket.readyState !== WebSocket.OPEN) return false;
      const { since } = socket.deserializeAttachment() as { since: number };
      const lastPing = this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? 0;
      return Date.now() - Math.max(since, lastPing) < BOT_SILENCE_MS;
    });
  }

  private toApps(message: string | object): void {
    const text = typeof message === "string" ? message : JSON.stringify(message);
    for (const app of this.ctx.getWebSockets("app")) {
      try {
        app.send(text);
      } catch {
        // Téléphone parti : sa fermeture arrive.
      }
    }
  }

  override webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): void {
    if (typeof message !== "string" || message.length > MAX_MESSAGE) return;
    if (this.ctx.getTags(socket).includes("bot")) {
      this.toApps(message);
      return;
    }
    const bot = this.bot();
    if (bot) bot.send(message);
    else socket.send(JSON.stringify({ type: "bot", online: false }));
  }

  override webSocketClose(socket: WebSocket, code: number): void {
    if (this.ctx.getTags(socket).includes("bot") && !this.bot(socket)) this.toApps({ type: "bot", online: false });
    if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) socket.close(code);
    else socket.close();
  }
}

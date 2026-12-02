import type { Server } from "node:http";
import type { WebSocketServer } from "ws";

export async function closeTestServer(server: Server, sockets: WebSocketServer): Promise<void> {
  for (const client of sockets.clients) client.terminate();

  await new Promise<void>(resolve => sockets.close(() => resolve()));
  server.closeAllConnections();

  if (server.listening) {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

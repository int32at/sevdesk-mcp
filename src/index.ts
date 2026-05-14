#!/usr/bin/env node

import { loadConfig } from "./config.js";
import { createServer } from "./server.js";
import { startHttp } from "./transports/http.js";
import { startStdio } from "./transports/stdio.js";

async function main(): Promise<void> {
  const config = loadConfig();

  if (config.transport === "http") {
    await startHttp({
      port: config.port,
      host: config.host,
      corsOrigin: config.corsOrigin,
      authToken: config.mcpAuthToken,
      createServer,
    });
    return;
  }

  const server = createServer();
  await startStdio(server);
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
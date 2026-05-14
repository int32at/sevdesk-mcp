import type { Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express from "express";

export interface HttpTransportOptions {
  port: number;
  host: string;
  corsOrigin: string;
  authToken?: string;
  createServer: () => McpServer;
}

export interface HttpServerHandle {
  server: HttpServer;
  url: string;
  close: () => Promise<void>;
}

export function createHttpApp(
  options: Omit<HttpTransportOptions, "port" | "host">,
): express.Express {
  const app = express();
  app.use(express.json());

  app.use((_req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", options.corsOrigin);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Accept, Authorization, Mcp-Session-Id, Mcp-Protocol-Version",
    );
    res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");
    next();
  });

  app.options("/mcp", (_req, res) => {
    res.status(204).end();
  });

  app.use("/mcp", (req, res, next) => {
    if (!options.authToken) {
      next();
      return;
    }

    if (req.headers.authorization !== `Bearer ${options.authToken}`) {
      res.setHeader("WWW-Authenticate", "Bearer");
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    next();
  });

  app.all("/mcp", async (req, res) => {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    try {
      const accept = req.headers.accept ?? "";
      if (
        !accept.includes("application/json") ||
        !accept.includes("text/event-stream")
      ) {
        req.headers.accept = "application/json, text/event-stream";
      }

      const server = options.createServer();
      res.on("close", () => {
        void transport.close();
      });

      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error("sevdesk-mcp: HTTP transport error:", error);
      void transport.close();
      if (!res.headersSent) {
        res.status(500).json({ error: "Internal server error" });
      }
    }
  });

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", server: "sevdesk-mcp" });
  });

  return app;
}

export async function startHttp(
  options: HttpTransportOptions,
): Promise<HttpServerHandle> {
  const app = createHttpApp(options);

  return new Promise((resolve, reject) => {
    const httpServer = app.listen(options.port, options.host, () => {
      const address = httpServer.address() as AddressInfo;
      const hostForUrl = options.host === "0.0.0.0" ? "127.0.0.1" : options.host;

      console.error(
        `sevdesk-mcp: HTTP transport listening on ${options.host}:${address.port}`,
      );

      const shutdown = (): void => {
        console.error("sevdesk-mcp: shutting down HTTP server");
        httpServer.close(() => process.exit(0));
      };

      process.once("SIGTERM", shutdown);
      process.once("SIGINT", shutdown);

      resolve({
        server: httpServer,
        url: `http://${hostForUrl}:${address.port}`,
        close: () =>
          new Promise<void>((closeResolve, closeReject) => {
            process.removeListener("SIGTERM", shutdown);
            process.removeListener("SIGINT", shutdown);
            httpServer.close((error) => {
              if (error) {
                closeReject(error);
                return;
              }
              closeResolve();
            });
          }),
      });
    });

    httpServer.once("error", reject);
  });
}
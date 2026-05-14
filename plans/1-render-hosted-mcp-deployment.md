# Plan: Render-Hosted sevDesk MCP Deployment

**Plan ID:** 1
**Filename:** 1-render-hosted-mcp-deployment.md
**Generated:** 2026-05-14T00:00:00Z
**Confidence:** High - the repo already has a working Streamable HTTP transport, health endpoint, npm build, and env-based configuration; the main work is Render productionization and verification.
**Estimated Complexity:** 3 - focused transport/deployment refactor with security and tests, while preserving all sevDesk tools, resources, prompts, and client behavior.

## Executive Summary

Refactor the existing TypeScript MCP server so it is deployable as a Render web service at `/mcp` without changing the sevDesk management functionality. Keep the existing stdio path for local clients, keep the same tool/resource/prompt registration layer, and make the hosted HTTP path stateless, authenticated, health-checkable, and configured by Render environment variables.

## Codebase Context

### Relevant Architecture

- **Build System:** npm with TypeScript compiler (`tsc`), output in `dist/`
- **Framework:** official `@modelcontextprotocol/sdk` with `McpServer`, `StreamableHTTPServerTransport`, and `StdioServerTransport`
- **HTTP Framework:** Express 5.1.0
- **Runtime:** Node.js >=20, ESM via `"type": "module"`
- **Type System:** TypeScript 5.7, strict mode enabled in `tsconfig.json`
- **Test Framework:** Vitest 3 in node environment
- **Deployment Target:** Render Node web service using native runtime and `render.yaml`

### Render Guide Requirements Mapped To This Repo

| Render guide requirement | Current repo state | Plan decision |
| --- | --- | --- |
| Streamable HTTP endpoint at `/mcp` | Already present in `src/transports/http.ts` | Preserve endpoint, make request handling stateless and testable |
| Read port from `PORT` | Already parsed in `src/config.ts` | Preserve and bind explicitly to Render-compatible host |
| Bind on `0.0.0.0` | `app.listen(port)` currently leaves host implicit | Add hosted HTTP host config defaulting to `0.0.0.0` |
| Health endpoint | `GET /health` already exists | Preserve and configure Render `healthCheckPath` |
| Env-based secrets | `SEVDESK_API_TOKEN` already required | Add Render blueprint with `sync: false` for sevDesk and MCP auth secrets |
| Simple auth for templates | Not present | Add optional bearer-token gate for `/mcp`; keep disabled unless token is configured |
| OAuth 2.1 for production | Not present | Mark as future hardening; do not block first Render deployment |
| Stateless horizontal scaling | Current HTTP transport is process-level singleton | Create request-scoped server and transport for hosted HTTP requests |

### Pattern References

| Pattern | Location | Notes |
| --- | --- | --- |
| Env parsing with defaults | `src/config.ts` | Extend existing Zod schema instead of adding ad hoc env reads |
| Server composition | `src/server.ts` | Keep `createServer(config)` as the single registration path for tools, resources, and prompts |
| Transport selection | `src/index.ts` | Keep env-driven `TRANSPORT`; use `http` only on Render |
| Streamable HTTP endpoint | `src/transports/http.ts` | Preserve `/mcp`, `/health`, CORS preflight, and SDK Accept-header workaround |
| Stdio transport | `src/transports/stdio.ts` | Leave behavior unchanged for local Claude Desktop, VS Code, Cursor, and npx usage |
| Tool registration factory | `src/utils/tool-factory.ts` | No changes; hosted deployment must not rewrite sevDesk tool behavior |
| Destructive tool metadata | `src/utils/confirmation.ts` | Metadata only; deployment auth must protect remote write/delete tools |
| Existing tests | `tests/server.test.ts`, `tests/client.test.ts` | Add focused config/transport tests without broad sevDesk API rewrites |

### Affected Files (Dependency Order)

1. `src/config.ts` - add hosted HTTP config fields (`HOST`, `MCP_AUTH_TOKEN`, `MCP_CORS_ORIGIN`)
2. `src/index.ts` - avoid constructing a stdio-style singleton server before HTTP startup
3. `src/transports/http.ts` - make HTTP app testable, stateless per request, host-aware, and optionally bearer-authenticated
4. `tests/server.test.ts`, `tests/client.test.ts`, `tests/tools-contacts.test.ts`, `tests/tools-invoices.test.ts` - update config fixtures if strict compile/test setup requires new config fields
5. `tests/config.test.ts` - create tests for Render-related env parsing
6. `tests/http-transport.test.ts` - create tests for `/health`, CORS, auth, and listener cleanup
7. `render.yaml` - create Render Blueprint for a Node web service
8. `.env.example` - update with Render-specific env variables and comments
9. `README.md` - add Render deployment section and clarify remote authentication/security

## Prerequisites

- [ ] Read: Render guide, especially Streamable HTTP, `PORT`, health checks, env vars, and `render.yaml` Blueprint conventions.
- [ ] Verify: `npm test`, `npm run type-check`, and `npm run build` pass before changes.
- [ ] Confirm: The intended Render deployment is single-tenant/personal or otherwise acceptable with bearer-token auth for the first iteration.
- [ ] Confirm: `SEVDESK_API_TOKEN` and `MCP_AUTH_TOKEN` will be entered in Render as secret env vars, not committed.
- [ ] Keep scope: Do not rewrite `src/tools/**`, `src/client/**`, `src/resources/**`, or `src/prompts/**` unless a compile error is directly caused by the config or transport changes.

## Execution Log

- [ ] Step 1: Extend configuration for hosted HTTP
- [ ] Step 2: Refactor entrypoint startup flow
- [ ] Step 3: Refactor HTTP transport for Render
- [ ] Step 4: Add config and transport tests
- [ ] Step 5: Add Render Blueprint
- [ ] Step 6: Update environment example and README
- [ ] Step 7: Run verification and smoke checks

## Implementation Steps

### Step 1: Extend Configuration For Hosted HTTP

**Files:** `src/config.ts`
**Action:** modify
**Dependencies:** None

**Context (existing code):**

```typescript
const configSchema = z.object({
  apiToken: z.string().min(1, "SEVDESK_API_TOKEN is required"),
  transport: z.enum(["stdio", "http"]).default("stdio"),
  port: z.coerce.number().int().min(1).max(65535).default(3000),
  autoConfirm: z
    .enum(["true", "false", "1", "0", ""])
    .default("false")
    .transform((v) => v === "true" || v === "1"),
  baseUrl: z.string().default("https://my.sevdesk.de/api/v1"),
});
```

**Required Changes:**

```typescript
const configSchema = z.object({
  apiToken: z.string().min(1, "SEVDESK_API_TOKEN is required"),
  transport: z.enum(["stdio", "http"]).default("stdio"),
  port: z.coerce.number().int().min(1).max(65535).default(3000),
  host: z.string().min(1).default("0.0.0.0"),
  autoConfirm: z
    .enum(["true", "false", "1", "0", ""])
    .default("false")
    .transform((v) => v === "true" || v === "1"),
  baseUrl: z.string().default("https://my.sevdesk.de/api/v1"),
  mcpAuthToken: z.string().min(1).optional(),
  corsOrigin: z.string().default("*"),
});
```

Update `loadConfig()` to map env vars through the schema:

```typescript
return configSchema.safeParse({
  apiToken: process.env.SEVDESK_API_TOKEN,
  transport: process.env.TRANSPORT || "stdio",
  port: process.env.PORT || "3000",
  host: process.env.HOST || "0.0.0.0",
  autoConfirm: process.env.AUTO_CONFIRM || "false",
  baseUrl: process.env.SEVDESK_BASE_URL || "https://my.sevdesk.de/api/v1",
  mcpAuthToken: process.env.MCP_AUTH_TOKEN || undefined,
  corsOrigin: process.env.MCP_CORS_ORIGIN || "*",
});
```

**Verification:**

```bash
npm run type-check
```

**Pitfalls:**

- Do not set a `PORT` value in `render.yaml`; Render injects it dynamically.
- Keep `TRANSPORT` default as `stdio` so local MCP clients keep working without extra env vars.
- Keep `MCP_AUTH_TOKEN` optional in code so local HTTP development remains possible, but set it in Render.

---

### Step 2: Refactor Entrypoint Startup Flow

**Files:** `src/index.ts`
**Action:** modify
**Dependencies:** Step 1

**Context (existing code):**

```typescript
async function main(): Promise<void> {
  const config = loadConfig();
  const { server } = createServer(config);

  if (config.transport === "http") {
    await startHttp(server, config.port);
  } else {
    await startStdio(server);
  }
}
```

**Required Changes:**

```typescript
async function main(): Promise<void> {
  const config = loadConfig();

  if (config.transport === "http") {
    await startHttp({
      port: config.port,
      host: config.host,
      corsOrigin: config.corsOrigin,
      authToken: config.mcpAuthToken,
      createServer: () => createServer(config).server,
    });
    return;
  }

  const { server } = createServer(config);
  await startStdio(server);
}
```

This keeps stdio as a single long-lived local process while allowing HTTP to create a fresh MCP server and transport per request.

**Verification:**

```bash
npm run type-check
```

**Pitfalls:**

- Do not remove stdio support or change the default transport.
- Do not instantiate `SevDeskClient` directly in the transport. Keep `createServer(config)` as the only composition point.

---

### Step 3: Refactor HTTP Transport For Render

**Files:** `src/transports/http.ts`
**Action:** modify
**Dependencies:** Step 2

**Context (existing code):**

```typescript
export async function startHttp(
  server: McpServer,
  port: number,
): Promise<void> {
  const app = express();
  app.use(express.json());

  // CORS - allow any origin (required for hosted MCP clients like Perplexity)
  app.use((_req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    // ...
  });

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  await server.connect(transport);

  app.all("/mcp", async (req, res) => {
    // ...
    await transport.handleRequest(req, res, req.body);
  });
```

**Required Changes:**

Introduce testable options and a returned handle:

```typescript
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
```

Create the Express app separately so it can be tested without binding a port:

```typescript
export function createHttpApp(options: Omit<HttpTransportOptions, "port" | "host">) {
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
      const accept = req.headers["accept"] ?? "";
      if (
        !accept.includes("application/json") ||
        !accept.includes("text/event-stream")
      ) {
        req.headers["accept"] = "application/json, text/event-stream";
      }

      const server = options.createServer();
      res.on("close", () => {
        void transport.close();
      });

      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error("sevdesk-mcp: HTTP transport error:", err);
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
```

Update startup to bind explicitly to Render-compatible host and return a closable handle:

```typescript
export async function startHttp(options: HttpTransportOptions): Promise<HttpServerHandle> {
  const app = createHttpApp(options);

  return new Promise((resolve) => {
    const httpServer = app.listen(options.port, options.host, () => {
      const address = httpServer.address() as AddressInfo;
      const hostForUrl = options.host === "0.0.0.0" ? "127.0.0.1" : options.host;
      console.error(
        `sevdesk-mcp: HTTP transport listening on ${options.host}:${address.port}`,
      );

      resolve({
        server: httpServer,
        url: `http://${hostForUrl}:${address.port}`,
        close: () =>
          new Promise<void>((closeResolve, closeReject) => {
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

    const shutdown = () => {
      console.error("sevdesk-mcp: shutting down HTTP server");
      httpServer.close(() => process.exit(0));
    };

    process.once("SIGTERM", shutdown);
    process.once("SIGINT", shutdown);
  });
}
```

**Verification:**

```bash
npm run type-check
```

**Pitfalls:**

- Keep `sessionIdGenerator: undefined` to preserve stateless Streamable HTTP behavior for Render scaling.
- Keep `/health` outside auth so Render health checks work.
- Apply bearer auth only to `/mcp`, after `OPTIONS /mcp`, so browser preflight still succeeds.
- The current `AUTO_CONFIRM` field is metadata-adjacent but not enforced at runtime. Do not rely on it as remote access control.

---

### Step 4: Add Config And Transport Tests

**Files:** `tests/config.test.ts`, `tests/http-transport.test.ts`, existing test config fixtures if needed
**Action:** create/modify
**Dependencies:** Steps 1-3

**Required Changes:**

Create `tests/config.test.ts` covering:

- `TRANSPORT=http` is parsed correctly.
- Render-style `PORT` is coerced to a number.
- `HOST` defaults to `0.0.0.0`.
- `MCP_AUTH_TOKEN` is `undefined` when unset and populated when set.
- Invalid `PORT` still fails fast.

Test shape:

```typescript
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("parses Render HTTP configuration", () => {
    vi.stubEnv("SEVDESK_API_TOKEN", "test-token");
    vi.stubEnv("TRANSPORT", "http");
    vi.stubEnv("PORT", "10000");
    vi.stubEnv("MCP_AUTH_TOKEN", "mcp-secret");

    expect(loadConfig()).toMatchObject({
      apiToken: "test-token",
      transport: "http",
      port: 10000,
      host: "0.0.0.0",
      mcpAuthToken: "mcp-secret",
      corsOrigin: "*",
    });
  });
});
```

Create `tests/http-transport.test.ts` covering:

- `GET /health` returns `{ status: "ok", server: "sevdesk-mcp" }` without auth.
- `OPTIONS /mcp` returns `204` and CORS headers.
- `POST /mcp` returns `401` when `authToken` is configured and `Authorization` is missing.
- `POST /mcp` returns `401` when `Authorization` has the wrong bearer token.
- `startHttp({ port: 0, host: "127.0.0.1", ... })` returns a handle whose `close()` releases the test server.

Use a lazy server factory in tests:

```typescript
const createServer = () => ({
  connect: vi.fn(),
}) as unknown as McpServer;
```

Only test full SDK request handling if it can be done cleanly with a valid JSON-RPC initialize request. Do not add brittle assertions against SDK internals.

Update existing config fixtures if tests construct full `Config` objects:

```typescript
const config = {
  apiToken: "test-token",
  transport: "stdio" as const,
  port: 3000,
  host: "0.0.0.0",
  autoConfirm: false,
  baseUrl: "https://my.sevdesk.de/api/v1",
  mcpAuthToken: undefined,
  corsOrigin: "*",
};
```

**Verification:**

```bash
npm test
npm run type-check
```

**Pitfalls:**

- Avoid tests that depend on a real sevDesk token.
- Use `port: 0` for transport tests to avoid local port collisions.
- Always close the HTTP server handle in `afterEach` or `finally`.

---

### Step 5: Add Render Blueprint

**Files:** `render.yaml`
**Action:** create
**Dependencies:** Steps 1-3

**Required Changes:**

Create a native Node Render web service Blueprint:

```yaml
services:
  - type: web
    name: sevdesk-mcp
    runtime: node
    plan: free
    buildCommand: npm ci && npm run build
    startCommand: npm start
    healthCheckPath: /health
    autoDeploy: true
    envVars:
      - key: NODE_ENV
        value: production
      - key: TRANSPORT
        value: http
      - key: AUTO_CONFIRM
        value: "false"
      - key: MCP_CORS_ORIGIN
        value: "*"
      - key: SEVDESK_API_TOKEN
        sync: false
      - key: MCP_AUTH_TOKEN
        sync: false
```

**Verification:**

```bash
npm run build
TRANSPORT=http PORT=3000 SEVDESK_API_TOKEN=test-token MCP_AUTH_TOKEN=test-mcp-token npm start
```

Then in another terminal or using a smoke-test command:

```bash
curl -fsS http://127.0.0.1:3000/health
curl -i -X POST http://127.0.0.1:3000/mcp
curl -i -H 'Authorization: Bearer test-mcp-token' \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"smoke","version":"0.0.0"}}}' \
  http://127.0.0.1:3000/mcp
```

**Pitfalls:**

- Do not include the sevDesk token or MCP bearer token as literal values.
- Do not set `PORT` in `render.yaml`; Render supplies it.
- Native Node runtime is enough for this repo. Do not add Docker unless Render native deployment fails or a separate container requirement appears.

---

### Step 6: Update Environment Example And README

**Files:** `.env.example`, `README.md`
**Action:** modify
**Dependencies:** Steps 1-5

**Required Changes For `.env.example`:**

Add hosted HTTP variables without changing local defaults:

```dotenv
# Optional: HTTP bind host (default: 0.0.0.0 for Render/container compatibility)
HOST=0.0.0.0

# Optional but strongly recommended for hosted HTTP deployments.
# When set, clients must call /mcp with: Authorization: Bearer <token>
MCP_AUTH_TOKEN=change-me-for-hosted-http

# Optional: CORS origin for hosted clients (default: *)
MCP_CORS_ORIGIN=*
```

Keep `TRANSPORT=stdio` as the local default in `.env.example`, but add a commented Render example:

```dotenv
# Render example:
# TRANSPORT=http
# Do not set PORT manually on Render; Render injects it.
```

**Required Changes For `README.md`:**

Add a `Deploy To Render` section after HTTP Mode:

```markdown
### Deploy To Render

This project can run as a Render Node web service using Streamable HTTP.

1. Push the repository to GitHub, GitLab, or Bitbucket.
2. In Render, create a new Blueprint or Web Service from the repo.
3. Use `render.yaml`, or configure manually:
   - Build command: `npm ci && npm run build`
   - Start command: `npm start`
   - Health check path: `/health`
4. Set environment variables:
   - `SEVDESK_API_TOKEN`: your sevDesk API token
   - `TRANSPORT`: `http`
   - `MCP_AUTH_TOKEN`: a strong random token for MCP clients
   - `AUTO_CONFIRM`: `false`
5. Configure your MCP client with `https://<service-name>.onrender.com/mcp` and send `Authorization: Bearer <MCP_AUTH_TOKEN>` if configured.
```

Clarify remote security:

```markdown
Remote deployments expose sevDesk read and write tools over the network. `MCP_AUTH_TOKEN` protects the MCP endpoint when set. For multi-user or production deployments, use a proper OAuth 2.1 resource-server setup as described by the MCP specification and Render guide.
```

Clarify current destructive-operation behavior:

```markdown
Tool annotations mark destructive operations for MCP clients, but access control for hosted deployments is enforced at the HTTP endpoint. Do not deploy the HTTP endpoint publicly without authentication.
```

**Verification:**

```bash
npm run build
npm test
```

**Pitfalls:**

- Do not promise that `AUTO_CONFIRM` enforces runtime confirmations unless the implementation is separately changed to do so.
- Keep local stdio setup docs intact.
- Do not tell users to commit real tokens.

---

### Step 7: Run Verification And Smoke Checks

**Files:** all changed files
**Action:** verify
**Dependencies:** Steps 1-6

**Required Checks:**

```bash
npm run type-check
npm test
npm run build
```

Local hosted-mode smoke test:

```bash
TRANSPORT=http \
PORT=3000 \
HOST=127.0.0.1 \
SEVDESK_API_TOKEN=test-token \
MCP_AUTH_TOKEN=test-mcp-token \
npm start
```

Expected health response:

```json
{"status":"ok","server":"sevdesk-mcp"}
```

Expected unauthenticated MCP response:

```http
HTTP/1.1 401 Unauthorized
```

Expected authenticated MCP initialize response should be a valid MCP JSON-RPC response or SDK-level protocol response, not an Express 401/500 caused by the wrapper.

**Pitfalls:**

- `npm start` requires a prior `npm run build` because it runs `node dist/index.js`.
- A fake `SEVDESK_API_TOKEN` is enough for startup and MCP capability discovery, but real sevDesk tool calls require a real token.
- If the smoke initialize request fails due to MCP protocol-version mismatch, adjust only the smoke request version to the SDK-supported version; do not change tool behavior.

## Verification Checklist

### Type Safety

- [ ] `npm run type-check` - zero errors
- [ ] No `any` types introduced in source code
- [ ] Config fixture objects updated for new `Config` fields

### Tests

- [ ] `npm test` - all existing tests pass
- [ ] New config tests cover Render env parsing
- [ ] New HTTP tests cover health, CORS preflight, auth failures, and listener cleanup
- [ ] No tests require a real sevDesk API token

### Build

- [ ] `npm run build` - successful
- [ ] `dist/index.js` remains the package entrypoint
- [ ] `npm start` starts the built server when `TRANSPORT=http`

### Render Deployment

- [ ] `render.yaml` uses native Node runtime
- [ ] `buildCommand` is `npm ci && npm run build`
- [ ] `startCommand` is `npm start`
- [ ] `healthCheckPath` is `/health`
- [ ] `TRANSPORT=http` is configured in Render
- [ ] `SEVDESK_API_TOKEN` uses `sync: false`
- [ ] `MCP_AUTH_TOKEN` uses `sync: false`
- [ ] `PORT` is not set manually

### Manual Verification

- [ ] `GET /health` works locally
- [ ] `POST /mcp` without bearer token returns 401 when `MCP_AUTH_TOKEN` is set
- [ ] `POST /mcp` with bearer token reaches the MCP SDK
- [ ] Stdio mode still starts with `SEVDESK_API_TOKEN=test-token npm run dev`
- [ ] A client can be configured with `https://<render-service>.onrender.com/mcp`

## Edge Cases And Considerations

| Case | Handling | Test Coverage |
| --- | --- | --- |
| Render injects arbitrary `PORT` | `loadConfig()` coerces `process.env.PORT`; `startHttp()` binds that port | `tests/config.test.ts` |
| Render/container needs external bind | `HOST` defaults to `0.0.0.0` | `tests/config.test.ts`; local smoke with `HOST=127.0.0.1` |
| Public unauthenticated endpoint | `MCP_AUTH_TOKEN` gates `/mcp` when configured; Render blueprint prompts for it | `tests/http-transport.test.ts` |
| Render health checks lack auth | `/health` remains outside auth middleware | `tests/http-transport.test.ts` |
| Browser/client CORS preflight | `OPTIONS /mcp` returns 204 before auth | `tests/http-transport.test.ts` |
| Horizontal scaling or concurrency | New MCP server and transport are created per request with `sessionIdGenerator: undefined` | Transport test plus code review |
| Existing stdio clients | `TRANSPORT` default remains `stdio`; stdio path still creates one server and connects once | Existing startup behavior plus manual check |
| Destructive sevDesk tools | Existing annotations remain; endpoint auth protects remote access | Documentation update |
| Real sevDesk API outage/token failure | Existing `SevDeskClient` error mapping remains unchanged | Existing client/tool tests |

## Rollback Plan

If implementation fails:

1. Revert source changes in `src/config.ts`, `src/index.ts`, and `src/transports/http.ts`.
2. Remove new tests `tests/config.test.ts` and `tests/http-transport.test.ts`.
3. Remove `render.yaml`.
4. Revert `.env.example` and `README.md` documentation updates.
5. Run `npm run type-check`, `npm test`, and `npm run build` to confirm the original local server behavior is restored.

## Open Questions

- [ ] Should the hosted Render deployment be used by only one trusted operator, or by multiple users/clients? Recommendation: use `MCP_AUTH_TOKEN` for personal/internal hosting now; plan OAuth 2.1 separately before multi-user production use.
- [ ] Should destructive sevDesk tools require an additional server-side allowlist or runtime confirmation in hosted mode? Recommendation: do not add it in this Render deployment refactor because it would change tool behavior; create a separate security hardening plan if needed.
- [ ] Should a Dockerfile be added in addition to native Render runtime? Recommendation: skip Docker for this iteration because the Render guide supports Node web services directly and this repo already builds cleanly with npm.

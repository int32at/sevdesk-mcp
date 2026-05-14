# sevdesk-mcp

An MCP server for sevDesk. It exposes sevDesk contacts, invoices, vouchers, orders, credit notes, parts, tags, accounts, addresses, communication ways, and export tools to MCP clients.

The server supports two transports:

- `stdio` for local desktop clients such as Claude Desktop, VS Code, Cursor, and direct `npx` usage.
- `http` for hosted Streamable HTTP deployments such as Render.

## Requirements

- Node.js 20 or newer
- npm 10 or newer
- A sevDesk API token

## Local Setup

```bash
npm install
cp .env.example .env
npm run build
```

Set `SEVDESK_API_TOKEN` in your local environment or `.env` file. The default transport is `stdio`.

## Stdio Mode

Run the built stdio server:

```bash
SEVDESK_API_TOKEN=your-token npm start
```

For local development without a build step:

```bash
SEVDESK_API_TOKEN=your-token npm run dev
```

## HTTP Mode

Hosted mode exposes:

- `GET /health`
- `POST /mcp`
- `OPTIONS /mcp`

Start HTTP mode locally:

```bash
TRANSPORT=http \
PORT=3000 \
HOST=127.0.0.1 \
SEVDESK_API_TOKEN=test-token \
MCP_AUTH_TOKEN=test-mcp-token \
npm start
```

Check the health endpoint:

```bash
curl -fsS http://127.0.0.1:3000/health
```

Call `/mcp` with bearer auth when `MCP_AUTH_TOKEN` is set:

```bash
curl -i \
  -H 'Authorization: Bearer test-mcp-token' \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"smoke","version":"0.0.0"}}}' \
  http://127.0.0.1:3000/mcp
```

## Deploy To Render

This project is ready for Render's native Node web service runtime using Streamable HTTP.

1. Push this repository to GitHub, GitLab, or Bitbucket.
2. In Render, create a new Blueprint from the repo.
3. Render will read `render.yaml` and use:
   - Build command: `npm ci && npm run build`
   - Start command: `npm start`
   - Health check path: `/health`
   - Auto deploy: enabled
4. Set the secret environment variables when Render prompts for them:
   - `SEVDESK_API_TOKEN`: your sevDesk API token
   - `MCP_AUTH_TOKEN`: a strong random token for MCP clients
5. Configure your MCP client with `https://<service-name>.onrender.com/mcp` and send `Authorization: Bearer <MCP_AUTH_TOKEN>`.

Do not set `PORT` manually on Render. Render injects it automatically and the server reads it from the environment.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `SEVDESK_API_TOKEN` | none | Required sevDesk API token. |
| `TRANSPORT` | `stdio` | `stdio` for local clients or `http` for hosted mode. |
| `PORT` | `3000` | HTTP port for local hosted mode. Render injects this. |
| `HOST` | `0.0.0.0` | HTTP bind host. Use `127.0.0.1` for local-only testing. |
| `SEVDESK_BASE_URL` | `https://my.sevdesk.de/api/v1` | sevDesk API base URL. |
| `SEVDESK_API_VERSION` | unset | Optional sevDesk `X-Version` header. |
| `MCP_AUTH_TOKEN` | unset | Optional bearer token required by `/mcp` when configured. |
| `MCP_CORS_ORIGIN` | `*` | CORS origin returned by the HTTP transport. |
| `AUTO_CONFIRM` | `false` | Parsed for compatibility. It is not hosted access control. |

## Security Notes

Remote deployments expose sevDesk read and write tools over the network. `MCP_AUTH_TOKEN` protects the MCP endpoint when set. Do not deploy the HTTP endpoint publicly without authentication.

Tool annotations and names identify destructive operations for MCP clients, but access control for hosted deployments is enforced at the HTTP endpoint. For multi-user or production deployments, use a proper OAuth 2.1 resource-server setup as described by the MCP specification and Render guide.

## Scripts

```bash
npm run type-check
npm test
npm run build
npm start
```

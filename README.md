# sevdesk-mcp

A container-ready MCP server for sevDesk. It exposes sevDesk contacts, invoices, vouchers, orders, credit notes, parts, tags, accounts, addresses, communication ways, and export tools to MCP clients.

The server supports two runtime modes:

- `stdio` for local desktop clients such as Claude Desktop, VS Code, Cursor, and direct `npx` usage.
- `http` for cloud deployments using MCP Streamable HTTP at `/mcp`.

## Container Contract

The Docker image is designed for Cloud Run and other managed container platforms:

- Runs as a non-root `node` user.
- Listens on `0.0.0.0:${PORT}` with `PORT=8080` as the image default.
- Defaults to `TRANSPORT=http` inside the container.
- Exposes unauthenticated `GET /health` for platform probes.
- Exposes MCP Streamable HTTP at `/mcp`.
- Protects `/mcp` with bearer auth when `MCP_AUTH_TOKEN` is set.

## Requirements

- Node.js 20 or newer for local development
- npm 10 or newer
- Docker for container builds
- A sevDesk API token

## Local Setup

```bash
npm install
cp .env.example .env
npm run build
```

Set `SEVDESK_API_TOKEN` in your local environment or `.env` file. The default local transport is `stdio`.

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

## Docker

Build the image:

```bash
npm run docker:build
```

Run the container locally:

```bash
docker run --rm \
   -p 8080:8080 \
   -e SEVDESK_API_TOKEN=your-token \
   -e MCP_AUTH_TOKEN=test-mcp-token \
   sevdesk-mcp:local
```

Then check:

```bash
curl -fsS http://127.0.0.1:8080/health
```

## Deploy To Google Cloud Run

This repository includes [cloudrun.service.yaml](cloudrun.service.yaml) as a Cloud Run service template. It expects the image to be stored in Artifact Registry and reads secrets from Secret Manager.

Set deployment variables:

```bash
export PROJECT_ID=sevdesk-496310
export REGION=europe-west3
export REPOSITORY=sevdesk-containers
export SERVICE=sevdesk-mcp
export IMAGE="$REGION-docker.pkg.dev/$PROJECT_ID/$REPOSITORY/$SERVICE:latest"
gcloud config set project "$PROJECT_ID"
```

Enable required APIs and create an Artifact Registry repository:

```bash
gcloud services enable \
   artifactregistry.googleapis.com \
   cloudbuild.googleapis.com \
   run.googleapis.com \
   secretmanager.googleapis.com

gcloud artifacts repositories create "$REPOSITORY" \
   --repository-format=docker \
   --location="$REGION"
```

Create secrets:

```bash
printf '%s' 'your-sevdesk-token' | gcloud secrets create sevdesk-api-token --data-file=-
printf '%s' 'your-mcp-bearer-token' | gcloud secrets create sevdesk-mcp-auth-token --data-file=-
# Optional, required only for upload_voucher_file_from_gmail:
gcloud secrets create gmail-service-account-key --data-file=/path/to/google-service-account-key.json
```

Build and push the image:

```bash
gcloud builds submit --tag "$IMAGE"
```

Deploy directly with flags:

```bash
gcloud run deploy "$SERVICE" \
   --image "$IMAGE" \
   --region "$REGION" \
   --allow-unauthenticated \
   --set-env-vars TRANSPORT=http,HOST=0.0.0.0,MCP_CORS_ORIGIN='*',GOOGLE_WORKSPACE_SUBJECT=admin@andreas-scharf.at,GOOGLE_GMAIL_SCOPES=https://www.googleapis.com/auth/gmail.readonly \
   --set-secrets SEVDESK_API_TOKEN=sevdesk-api-token:latest,MCP_AUTH_TOKEN=sevdesk-mcp-auth-token:latest,GOOGLE_SERVICE_ACCOUNT_KEY_JSON=gmail-service-account-key:latest
```

Or deploy the checked-in Cloud Run service template:

```bash
gcloud run services replace cloudrun.service.yaml --region "$REGION"
```

After deployment, configure MCP clients with `https://<cloud-run-url>/mcp` and send `Authorization: Bearer <MCP_AUTH_TOKEN>`.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `SEVDESK_API_TOKEN` | none | Required sevDesk API token. |
| `TRANSPORT` | `stdio` locally, `http` in Docker | `stdio` for local clients or `http` for hosted mode. |
| `PORT` | `3000` locally, `8080` in Docker | HTTP port. Cloud Run injects this automatically. |
| `HOST` | `0.0.0.0` | HTTP bind host. Use `127.0.0.1` for local-only testing. |
| `SEVDESK_BASE_URL` | `https://my.sevdesk.de/api/v1` | sevDesk API base URL. |
| `SEVDESK_API_VERSION` | unset | Optional sevDesk `X-Version` header. |
| `MCP_AUTH_TOKEN` | unset | Optional bearer token required by `/mcp` when configured. Set this for cloud deployments. |
| `MCP_CORS_ORIGIN` | `*` | CORS origin returned by the HTTP transport. |
| `VOUCHER_ATTACHMENT_MAX_BYTES` | `10485760` | Maximum accepted voucher attachment size for base64, URL, and Gmail uploads. |
| `GOOGLE_WORKSPACE_SUBJECT` | unset | Google Workspace mailbox to impersonate for Gmail attachment uploads, for example `admin@andreas-scharf.at`. |
| `GOOGLE_SERVICE_ACCOUNT_KEY_JSON` | unset | Service account key JSON for Google Workspace domain-wide delegation. Required for `upload_voucher_file_from_gmail` unless email/private-key variables are used. |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | unset | Alternative service account client email when not using `GOOGLE_SERVICE_ACCOUNT_KEY_JSON`. |
| `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` | unset | Alternative service account private key when not using `GOOGLE_SERVICE_ACCOUNT_KEY_JSON`. Supports escaped `\n`. |
| `GOOGLE_GMAIL_SCOPES` | `https://www.googleapis.com/auth/gmail.readonly` | OAuth scopes used for Gmail attachment downloads. |
| `AUTO_CONFIRM` | `false` | Parsed for compatibility. It is not hosted access control. |

## Voucher Attachments

Voucher source documents can be attached in three ways:

- `upload_voucher_file` uploads caller-provided base64 PDF/JPG/PNG bytes and returns a sevDesk `filename` token for `create_voucher`.
- `upload_voucher_file_from_url` fetches a PDF/JPG/PNG from a public or signed HTTPS URL, validates it, uploads it to sevDesk, and returns the same `filename` token.
- `upload_voucher_file_from_gmail` downloads a Gmail attachment by `messageId` and `attachmentId` using Google Workspace domain-wide delegation, then uploads it to sevDesk.

`create_voucher_with_attachments` combines upload and voucher creation in one call. It currently accepts exactly one attachment because the verified sevDesk factory flow accepts a single `filename` token.

URL uploads allow HTTPS only, reject private/internal resolved addresses, follow up to three redirects, and enforce the attachment size and MIME allowlist. Gmail uploads require the service account OAuth client to be authorized in Google Workspace Admin with the `https://www.googleapis.com/auth/gmail.readonly` scope.

## Security Notes

Remote deployments expose sevDesk read and write tools over the network. Set `MCP_AUTH_TOKEN` for every public deployment and keep it in your cloud secret manager.

`--allow-unauthenticated` makes Cloud Run reachable by external MCP clients; the MCP endpoint is still protected by the bearer token. For organization-internal deployments, place the service behind your preferred identity-aware proxy or API gateway and keep `/mcp` private.

Tool annotations and names identify destructive operations for MCP clients, but access control for hosted deployments is enforced at the HTTP endpoint. For multi-user production deployments, use a proper OAuth 2.1 resource-server setup as described by the MCP specification.

## Scripts

```bash
npm run type-check
npm test
npm run build
npm start
npm run start:http
npm run docker:build
```

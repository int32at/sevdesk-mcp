# Plan: Clean Rewrite And Render Deployment

**Plan ID:** 2
**Filename:** 2-clean-rewrite-render-deployment.md
**Generated:** 2026-05-14T00:00:00Z
**Status:** Verified
**Completed:** 2026-05-14T09:41:00Z
**Verified:** 2026-05-14T09:47:27Z
**Basis Repository:** <https://github.com/int32at/sevdesk-mcp>

## Executive Summary

Rewrite this repository into a clean sevDesk MCP server based on the behavior and source structure of `int32at/sevdesk-mcp`, while keeping this repository's own empty git history. Do not import upstream commits, upstream `.git` metadata, generated build output, package-manager artifacts that are not used here, or Docker deployment artifacts. After the rewrite, configure the server for Render native Node deployment with Streamable HTTP at `/mcp`, unauthenticated `/health`, optional bearer-token protection, npm-based automation, tests, and deployment documentation.

## Clean Rewrite Policy

This workspace is the target repository. The upstream repository is only source material.

- Keep this repository's `.git` directory and current branch.
- Do not add the upstream remote.
- Do not copy the upstream `.git` directory, commit history, tags, or refs.
- Do not copy generated artifacts such as `build/`, `dist/`, coverage output, or `node_modules/`.
- Do not copy unused upstream deployment artifacts (`Dockerfile`, `docker-compose.yml`, `entrypoint.sh`) because Render native Node deployment is the target.
- Replace the placeholder package metadata and README with this rewrite's npm/Render-focused versions.
- Use npm automation and generate a local `package-lock.json` for Render's `npm ci` flow.

## Implementation Steps

### Step 1: Import Upstream Working Tree As Clean Rewrite Basis

**Files:** `src/**`, `tsconfig.json`, `vitest.config.ts`
**Action:** create

Copy only source and test files from a temporary clone of `https://github.com/int32at/sevdesk-mcp` into this repository. Preserve this repo's `.git` directory and `plans/` directory. Exclude upstream `.git`, Docker files, pnpm lockfile, generated artifacts, and upstream README/package metadata.

**Verification:** source files exist locally and git status shows only this repository's uncommitted working tree.

### Step 2: Replace Package Metadata For The Rewrite

**Files:** `package.json`, `.gitignore`
**Action:** modify

Replace the placeholder package with a TypeScript ESM MCP server package using npm scripts for build, start, type-check, tests, and coverage. Add Node 20+ engine metadata. Add runtime dependencies for MCP SDK, Express, and Zod. Add test/build dependencies for TypeScript, Vitest, MSW, and Node/Express types.

**Verification:** `npm install` creates `package-lock.json` without installing upstream pnpm artifacts.

### Step 3: Add Config And Transport Layer

**Files:** `src/config.ts`, `src/server.ts`, `src/transports/http.ts`, `src/transports/stdio.ts`, `src/api.ts`, `src/index.ts`
**Action:** create/modify

Add typed environment parsing for `SEVDESK_API_TOKEN`, `TRANSPORT`, `PORT`, `HOST`, `AUTO_CONFIRM`, `SEVDESK_BASE_URL`, `MCP_AUTH_TOKEN`, and `MCP_CORS_ORIGIN`. Refactor MCP startup so stdio uses one long-lived server and HTTP creates a fresh server plus Streamable HTTP transport per request. Keep the sevDesk tools and behavior from the upstream basis.

**Verification:** `npm run type-check` succeeds.

### Step 4: Add Render Deployment Automation

**Files:** `render.yaml`, `.env.example`, `README.md`
**Action:** create/modify

Add a Render Blueprint for native Node deployment using `npm ci && npm run build`, `npm start`, `/health`, `TRANSPORT=http`, and secret env vars for `SEVDESK_API_TOKEN` and `MCP_AUTH_TOKEN`. Document local stdio usage, local HTTP usage, Render deployment, bearer authentication, and security notes.

**Verification:** Render configuration does not set `PORT` manually and no real secrets are committed.

### Step 5: Add Config And HTTP Transport Tests

**Files:** `src/tests/config.test.ts`, `src/tests/http-transport.test.ts`, existing tests if needed
**Action:** create/modify

Add tests for Render env parsing, invalid ports, health checks, CORS preflight, bearer-auth failures, and listener cleanup. Keep tests independent of real sevDesk credentials.

**Verification:** `npm test` succeeds.

### Step 6: Final Verification And Smoke Checks

**Files:** all changed files
**Action:** verify

Run `npm run type-check`, `npm test`, and `npm run build`. Start the built HTTP server locally with fake tokens and verify `/health`, unauthenticated `/mcp` 401, and authenticated MCP initialize behavior reaches the SDK instead of the auth wrapper.

## Execution Log

- [x] Step 1: Import upstream working tree as clean rewrite basis
- [x] Step 2: Replace package metadata for the rewrite
- [x] Step 3: Add config and transport layer
- [x] Step 4: Add Render deployment automation
- [x] Step 5: Add config and HTTP transport tests
- [x] Step 6: Final verification and smoke checks

## Verification Report

**Verified At:** 2026-05-14T09:47:27Z
**Overall Result:** Verified with one repository hygiene warning

### Verified Outcomes

- Clean rewrite source files, TypeScript config, and test config are present.
- Package metadata is npm-based with Node 20+ engines, build, start, type-check, test, and coverage scripts.
- `package-lock.json` exists for Render's `npm ci` deployment flow.
- Config parsing covers `SEVDESK_API_TOKEN`, `TRANSPORT`, `PORT`, `HOST`, `AUTO_CONFIRM`, `SEVDESK_BASE_URL`, `MCP_AUTH_TOKEN`, and `MCP_CORS_ORIGIN`.
- HTTP transport exposes unauthenticated `/health`, CORS preflight for `/mcp`, optional bearer auth for `/mcp`, and request-scoped Streamable HTTP transports with `sessionIdGenerator: undefined`.
- Stdio mode remains the default local transport.
- Render Blueprint uses native Node runtime, `npm ci && npm run build`, `npm start`, `/health`, `TRANSPORT=http`, and `sync: false` secrets for `SEVDESK_API_TOKEN` and `MCP_AUTH_TOKEN`.
- Render configuration does not set `PORT` manually and contains no literal sevDesk or MCP secret values.
- No upstream `pnpm-lock.yaml`, `Dockerfile`, `docker-compose.yml`, `entrypoint.sh`, `dist/`, upstream `.git`, tags, refs, or remote configuration were copied into the working tree.
- Verification commands completed successfully during implementation: `npm run type-check`, `npm test`, and `npm run build`.
- HTTP smoke checks passed during implementation: `/health` returned OK, unauthenticated `/mcp` returned `401 Unauthorized`, and authenticated initialize reached the MCP SDK.
- Stdio startup smoke passed during implementation.
- VS Code diagnostics reported no errors at verification time.

### Warning

- `.gitignore` still includes `plans`, so plan files may be ignored by normal git staging. This does not affect Render deployment or runtime behavior, but remove that ignore entry if plans should be committed without `git add -f`.

### Verdict

The implementation satisfies the clean rewrite and Render deployment plan. Deployment is ready after the Render account is connected and `SEVDESK_API_TOKEN` plus `MCP_AUTH_TOKEN` are entered as secret environment variables.

## Completion Criteria

- This repository has no upstream git history or upstream remote metadata.
- No upstream generated artifacts or unused Docker/pnpm deployment artifacts are present.
- Render can deploy through `render.yaml` after the user sets Render account secrets.
- `npm run type-check`, `npm test`, and `npm run build` pass.
- HTTP mode exposes `/health` and `/mcp` with optional bearer auth.
- Stdio mode remains available for local MCP clients.

import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../config.js";

describe("loadConfig", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("parses Cloud Run HTTP configuration", () => {
    vi.stubEnv("SEVDESK_API_TOKEN", "test-token");
    vi.stubEnv("TRANSPORT", "http");
    vi.stubEnv("PORT", "8080");
    vi.stubEnv("MCP_AUTH_TOKEN", "mcp-secret");

    expect(loadConfig()).toMatchObject({
      apiToken: "test-token",
      transport: "http",
      port: 8080,
      host: "0.0.0.0",
      mcpAuthToken: "mcp-secret",
      corsOrigin: "*",
    });
  });

  it("leaves optional MCP auth undefined when unset", () => {
    vi.stubEnv("SEVDESK_API_TOKEN", "test-token");
    vi.stubEnv("MCP_AUTH_TOKEN", "");

    expect(loadConfig().mcpAuthToken).toBeUndefined();
  });

  it("parses custom hosted HTTP settings", () => {
    vi.stubEnv("SEVDESK_API_TOKEN", "test-token");
    vi.stubEnv("TRANSPORT", "http");
    vi.stubEnv("PORT", "4040");
    vi.stubEnv("HOST", "127.0.0.1");
    vi.stubEnv("MCP_CORS_ORIGIN", "https://client.example");
    vi.stubEnv("SEVDESK_BASE_URL", "https://example.test/api");

    expect(loadConfig()).toMatchObject({
      transport: "http",
      port: 4040,
      host: "127.0.0.1",
      corsOrigin: "https://client.example",
      baseUrl: "https://example.test/api",
    });
  });

  it("fails fast for invalid ports", () => {
    vi.stubEnv("SEVDESK_API_TOKEN", "test-token");
    vi.stubEnv("PORT", "not-a-port");

    expect(() => loadConfig()).toThrow(/port/i);
  });

  it("requires a sevDesk API token", () => {
    vi.stubEnv("SEVDESK_API_TOKEN", "");

    expect(() => loadConfig()).toThrow(/SEVDESK_API_TOKEN/);
  });
});

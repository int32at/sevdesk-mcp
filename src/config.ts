import { z } from "zod";

const configSchema = z.object({
  apiToken: z.string().min(1, "SEVDESK_API_TOKEN is required"),
  transport: z.enum(["stdio", "http"]).default("stdio"),
  port: z.coerce.number().int().min(1).max(65535).default(3000),
  host: z.string().min(1).default("0.0.0.0"),
  autoConfirm: z
    .enum(["true", "false", "1", "0", ""])
    .default("false")
    .transform((value) => value === "true" || value === "1"),
  baseUrl: z.string().default("https://my.sevdesk.de/api/v1"),
  mcpAuthToken: z.string().min(1).optional(),
  corsOrigin: z.string().default("*"),
});

export type Config = z.infer<typeof configSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = configSchema.safeParse({
    apiToken: env.SEVDESK_API_TOKEN,
    transport: env.TRANSPORT || "stdio",
    port: env.PORT || "3000",
    host: env.HOST || "0.0.0.0",
    autoConfirm: env.AUTO_CONFIRM || "false",
    baseUrl: env.SEVDESK_BASE_URL || "https://my.sevdesk.de/api/v1",
    mcpAuthToken: env.MCP_AUTH_TOKEN || undefined,
    corsOrigin: env.MCP_CORS_ORIGIN || "*",
  });

  if (!result.success) {
    const errors = result.error.issues
      .map((issue) => `${issue.path.join(".") || "config"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid configuration: ${errors}`);
  }

  return result.data;
}
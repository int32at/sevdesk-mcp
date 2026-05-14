import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

export async function startStdio(server: McpServer): Promise<void> {
  const transport = new StdioServerTransport();

  console.error("Starting sevdesk-mcp server v2.0.0...");
  console.error("Registered sevDesk tools across contacts, invoices, vouchers, accounting, and documents");

  await server.connect(transport);

  console.error("sevdesk-mcp server running on stdio");
}
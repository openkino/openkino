import type { Tool } from '@modelcontextprotocol/sdk/types.js';
export function buildToolCatalog(destination?: string): Promise<{ version: 1; tools: Tool[] }>;

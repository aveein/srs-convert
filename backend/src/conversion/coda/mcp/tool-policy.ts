import { CodaError } from '../errors.js';

/** The only MCP tools this application may call. All are reads. */
export const READ_ONLY_MCP_TOOLS = [
  'whoami',
  'document_outline',
  'page_describe',
  'content_read',
  'schema_explain',
  'table_columns_read',
  'table_rows_read',
  'control_read',
  'url_convert',
  'tool_guide',
  'search',
] as const;
export type ReadOnlyMcpTool = (typeof READ_ONLY_MCP_TOOLS)[number];

/** Tools extraction cannot work without, with the parameters this app sends. */
export const REQUIRED_MCP_TOOLS: Partial<Record<ReadOnlyMcpTool, readonly string[]>> = {
  whoami: [],
  document_outline: ['uri', 'pageLimit', 'pageOffset'],
  content_read: ['uri', 'contentTypesToInclude', 'markdownBlockLimit', 'markdownBlockOffset'],
  table_columns_read: ['uri'],
  table_rows_read: ['uri', 'rowLimit', 'rowOffset'],
};

export function assertAllowedTool(name: string): asserts name is ReadOnlyMcpTool {
  if (!(READ_ONLY_MCP_TOOLS as readonly string[]).includes(name)) {
    throw new CodaError('DISALLOWED_OPERATION', `MCP tool "${name}" is not on the read-only allowlist.`);
  }
}

export interface ToolDescription {
  name: string;
  inputSchema: { properties?: Record<string, unknown>; required?: string[] };
}

export function findToolIncompatibilities(tools: ToolDescription[]): string[] {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  const problems: string[] = [];
  for (const [name, sent] of Object.entries(REQUIRED_MCP_TOOLS)) {
    const tool = byName.get(name);
    if (!tool) {
      problems.push(`missing tool ${name}`);
      continue;
    }
    const properties = tool.inputSchema.properties ?? {};
    for (const parameter of sent) {
      if (!(parameter in properties)) problems.push(`${name} no longer accepts ${parameter}`);
    }
    for (const parameter of tool.inputSchema.required ?? []) {
      if (!sent.includes(parameter)) problems.push(`${name} now requires ${parameter}`);
    }
  }
  return problems;
}

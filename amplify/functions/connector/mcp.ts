import type { Config } from './http';
import { ToolError, TOOLS, type Caller } from './tools';

/** The parts of the Model Context Protocol a stateless server with only tools needs. */
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];

interface Message {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: Record<string, unknown>;
}

/** Answers one message, or returns null for a notification (which gets no answer). */
export async function handleMessage(raw: unknown, caller: Caller, config: Config): Promise<object | null> {
  const m = (raw ?? {}) as Message;
  const ok = (result: object) => ({ jsonrpc: '2.0', id: m.id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: m.id ?? null, error: { code, message } });
  if (Array.isArray(raw) || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return fail(-32600, 'Not a valid request');
  if (m.id === undefined || m.id === null) return null;

  switch (m.method) {
    case 'initialize': {
      const asked = m.params?.protocolVersion as string;
      return ok({
        protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'tandem', title: 'Tandem', version: '1.0.0' },
        instructions: "Tandem is a family's shared to-do list. Tasks belong to a family; one person can be in several.",
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: TOOLS.map(({ run: _run, ...tool }) => tool) });
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === m.params?.name);
      if (!tool) return fail(-32602, `Unknown tool: ${String(m.params?.name)}`);
      try {
        const result = await tool.run((m.params?.arguments ?? {}) as Record<string, unknown>, caller, config);
        return ok({ content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result });
      } catch (e) {
        if (!(e instanceof ToolError)) console.error(tool.name, e);
        const text = e instanceof ToolError ? e.message : 'Tandem had a problem. Try again in a moment.';
        return ok({ content: [{ type: 'text', text }], isError: true });
      }
    }
    default:
      return fail(-32601, `Unknown method: ${m.method}`);
  }
}

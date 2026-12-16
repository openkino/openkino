import { createToolSearchExtension } from "@earendil-works/pi-coding-agent";

/** Tools a free-text tool_search loads when the model names no limit. pi's own default (8) pulls in tools the turn never
 *  calls, and each one's schema then rides on every later request. */
export const PI_TOOL_SEARCH_DEFAULT_LIMIT = 3;

const SEPARATORS = /[\s,]+/;

/** The tools a query names exactly ("select:a,b", "a b", or full "mcp__server__a" names), or undefined when any word of it
 *  names no loadable tool. */
function namedTools(query: string, loadable: string[]) {
  const words = query
    .replace(/^\s*select:/i, "")
    .split(SEPARATORS)
    .filter(Boolean);
  const names = words.map(word => loadable.find(name => name === word || name.endsWith(`__${word}`)));
  return words.length > 0 && names.every(Boolean) ? [...new Set(names as string[])] : undefined;
}

/**
 * pi's tool_search, except that a query naming tools loads exactly those (as Claude Code's `select:` does) and a free-text
 * query loads PI_TOOL_SEARCH_DEFAULT_LIMIT tools unless the model asks for more. pi ranks exact names first but still fills
 * the limit with whatever else matches.
 */
export function createOpenKinoToolSearchExtension() {
  return (pi: any) =>
    createToolSearchExtension()(
      withRegisterTool(pi, (definition: any) =>
        pi.registerTool({
          ...definition,
          description: `${definition.description}\n\nTo load tools you already know by name, pass their names separated by commas (for example "select:canvas_query,edit_item"); only those load.`,
          async execute(toolCallId: string, params: { query: string; limit?: number }, ...rest: unknown[]) {
            const active = pi.getActiveTools() as string[];
            // Names already loaded still count as named, so re-asking for one does not fall back to a ranked search.
            const loadable = (pi.getAllTools() as Array<{ name: string; exposure?: string }>)
              .filter(tool => tool.exposure === "deferred" || tool.exposure === "codemode")
              .map(tool => tool.name);
            const names = namedTools(params.query, loadable);
            if (!names)
              return definition.execute(
                toolCallId,
                { ...params, limit: params.limit ?? PI_TOOL_SEARCH_DEFAULT_LIMIT },
                ...rest,
              );
            pi.setActiveTools([...new Set([...active, ...names])]);
            return {
              content: [{ type: "text", text: `Loaded ${names.join(", ")}. They are available from your next call.` }],
              details: { loaded: names },
            };
          },
        }),
      ),
    );
}

/** pi with registerTool replaced; its other methods stay bound to it. */
function withRegisterTool(pi: any, registerTool: (definition: any) => void) {
  return new Proxy(pi, {
    get: (target, key) =>
      key === "registerTool"
        ? registerTool
        : typeof target[key] === "function"
          ? target[key].bind(target)
          : target[key],
  });
}

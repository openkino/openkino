import type { Tool } from '@modelcontextprotocol/sdk/types.js';

/** Codex rejects legacy tuple `items: [...]` while converting MCP tools.
 * Advertise a homogeneous union with the same length bounds. Positional tuple
 * constraints remain authoritative in the original host Zod command parser.
 * Walk schema locations only: authored defaults/examples are ordinary data. */
export function modelTupleSchema(input: Tool['inputSchema']): Tool['inputSchema'] {
  const visit = (value: unknown): unknown => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    const source = value as Record<string, unknown>,
      result = { ...source };
    for (const key of ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas', 'dependencies']) {
      const entries = source[key];
      if (entries && typeof entries === 'object' && !Array.isArray(entries))
        result[key] = Object.fromEntries(Object.entries(entries).map(([name, schema]) => [name, visit(schema)]));
    }
    for (const key of ['oneOf', 'anyOf', 'allOf', 'prefixItems'])
      if (Array.isArray(source[key])) result[key] = (source[key] as unknown[]).map(visit);
    for (const key of [
      'additionalProperties',
      'additionalItems',
      'contains',
      'propertyNames',
      'not',
      'if',
      'then',
      'else',
      'unevaluatedItems',
      'unevaluatedProperties',
    ])
      if (source[key] !== undefined) result[key] = visit(source[key]);
    if (Array.isArray(source.items)) {
      const entries = source.items.map(visit),
        unique = new Map(entries.map(entry => [JSON.stringify(entry), entry]));
      // Open tuples permit unconstrained tail elements; never narrow those here.
      if (source.additionalItems !== false) {
        const tail = typeof source.additionalItems === 'object' ? visit(source.additionalItems) : {};
        unique.set(JSON.stringify(tail), tail);
      }
      const alternatives = [...unique.values()];
      result.items = alternatives.length === 1 ? alternatives[0] : alternatives.length ? { anyOf: alternatives } : {};
      if (source.additionalItems === false)
        result.maxItems = Math.min(
          typeof source.maxItems === 'number' ? source.maxItems : source.items.length,
          source.items.length,
        );
      delete result.additionalItems;
    } else if (source.items !== undefined) result.items = visit(source.items);
    return result;
  };
  return visit(input) as Tool['inputSchema'];
}

/** Keep model-facing MCP schemas object-rooted. Host command schemas still
 * validate complete discriminated branches, permissions and all constraints. */
export function modelObjectSchema(input: Tool['inputSchema']): Tool['inputSchema'] {
  const alternatives = input.oneOf;
  if (!Array.isArray(alternatives)) return input;
  const branches = alternatives as Array<Record<string, any>>;
  if (!branches.length || branches.some(branch => branch.type !== 'object' || !branch.properties))
    throw Error('Canvas tool has unsupported root parameter alternatives');
  const variants = new Map<string, unknown[]>();
  for (const branch of branches)
    for (const [key, value] of Object.entries(branch.properties)) {
      const values = variants.get(key) ?? [];
      if (!values.some(existing => JSON.stringify(existing) === JSON.stringify(value))) values.push(value);
      variants.set(key, values);
    }
  const { oneOf: _alternatives, ...base } = input;
  return {
    ...base,
    type: 'object',
    additionalProperties: false,
    properties: Object.fromEntries(
      [...variants].map(([key, values]) => [key, values.length === 1 ? values[0] : { anyOf: values }]),
    ),
    required: (branches[0].required ?? []).filter((key: string) =>
      branches.every(branch => branch.required?.includes(key)),
    ),
  } as Tool['inputSchema'];
}

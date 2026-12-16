// Field selection and behavioral guidance, never a second argument schema.
// Types, bounds, nested schemas and required fields come from the live catalog.
import { narrowDiscriminator, schemaSelectors } from "./canvas-schema-selectors.mjs";
const preview =
  "Use dryRun=true, review scope/preview, then call returned nextAction.arguments unchanged (add bindingId externally). Plans expire after 10 minutes or binding disposal; document edits invalidate them. Do not reconnect. Keep operationId; uncertain writes require track_progress before any retry. No generation. Locked/running/conflicting targets fail atomically.";
const guides = {
  canvas_manage_nodes: {
    organize: {
      fields: ["scope", "groupId", "nodeIds", "resultSetId", "dryRun", "expectedRevision"],
      description: `Arrange without changing content. scope=group requires groupId only, no member enumeration; scope=selection requires nodeIds OR a complete fresh resultSetId (1–200); scope=canvas has neither. Do not select containers and their members together. Local organization preserves unrelated positions and expands ancestor frames; full canvas arranges roots. ${preview}`,
    },
    rename: {
      fields: ["nodeIds", "resultSetId", "naming", "dryRun", "expectedRevision"],
      description: `Number names using naming={prefix,start?,padding?}. Select nodeIds OR a complete fresh resultSetId (1–200), in intended order. No text/media changes. ${preview}`,
    },
    duplicate: {
      fields: ["nodeIds", "resultSetId", "title", "dryRun", "expectedRevision"],
      description: `Copy nodeIds OR a complete fresh resultSetId (1–200). title is optional for exactly one root. Preserves internal hierarchy/connections and incoming references, shares assets, detaches copied roots from external parents, copies no tasks. ${preview}`,
    },
    apply_plan: {
      fields: ["planId"],
      description:
        "Commit ONLY the returned operationId and planId with action=apply_plan (plus external bindingId). Do not send nodeIds/dryRun/revision. Exact frozen plan, once; expires after 10 minutes/binding disposal; document changes require a fresh preview. Inspect committed/status/completeness and outputs; returned versions/links may be reused. For uncertain outcomes query track_progress with the original operationId; never change it to retry.",
    },
  },
  canvas_run_steps: {
    get: {
      fields: ["afterRevision", "waitMs"],
      description:
        "Read the existing runId; afterRevision plus waitMs waits for changes. Inspect status, per-item failures, outputs and revision; do not resubmit start to poll. No steps/items/concurrency. Technical completion does not establish audio quality.",
    },
    cancel: {
      fields: [],
      description:
        "Request cancellation of the exact existing runId. Running work may finish before cancellation; inspect get with the same runId and all completed outputs. No steps/items/concurrency or wait parameters.",
    },
    resume: {
      fields: [],
      description:
        "Resume the existing runId only after inspecting its state and recovery guidance. Never replace runId to retry uncertain work; completed steps are not a new plan. No steps/items/concurrency or wait parameters.",
    },
  },
};

export function actionHelp(tool, action) {
  const schema = tool.inputSchema;
  const selected = schemaSelectors(schema);
  const top = ["action", "operation", "kind"].find(key => selected[key]?.includes(action));
  const nested = selected["edit.operation"]?.includes(action)
    ? "edit.operation"
    : selected.stepOperations?.includes(action)
      ? "steps[].operation"
      : undefined;
  // Union actions (including nested unions) and step operations use the same
  // runtime discriminator as execution. Retain every outer field and rule.
  if (nested || (top && !Array.isArray(schema?.properties?.[top]?.enum))) {
    const selectorField = top ?? nested;
    const subject = top ? schema : nested === "edit.operation" ? schema.properties.edit : schema.properties.steps.items;
    const narrowed = narrowDiscriminator(subject, top ?? "operation", action);
    const inputSchema = top
      ? narrowed.schema
      : nested === "edit.operation"
        ? { ...schema, properties: { ...schema.properties, edit: narrowed.schema } }
        : {
            ...schema,
            properties: { ...schema.properties, steps: { ...schema.properties.steps, items: narrowed.schema } },
          };
    return {
      detail: narrowed.projected ? "action" : "full",
      requestedAction: action,
      selectorField,
      tools: [{ ...tool, inputSchema: narrowed.projected ? inputSchema : schema }],
      nextAction: `${nested === "steps[].operation" ? `Use action=start and steps=[{stepId,operation:'${action}',target,...}]. Keep the same runId for get/cancel/resume.` : `Use ${selectorField}=${action}.`} Retained required outer fields, grants, versions and all server validation still apply. Full tool help contains all variants for multi-step plans. This lookup did not execute the tool.`,
    };
  }
  // CLI --action is a discovery selector; some tools call it operation/kind.
  // Keep the real property name in the result so callers never rename arguments.
  const selector = ["action", "operation", "kind"].find(key => Array.isArray(schema?.properties?.[key]?.enum));
  const allowed = selector ? schema.properties[selector].enum : undefined;
  if (!Array.isArray(allowed) || !allowed.includes(action))
    return { error: "UNKNOWN_ACTION", availableActions: [...new Set(Object.values(selected).flat())] };
  const guide = guides[tool.name]?.[action];
  // operationId is optional (the host issues one) but callers may still pin it.
  const fields = new Set([
    ...(schema.required ?? []),
    "action",
    ...(Object.hasOwn(schema.properties ?? {}, "operationId") ? ["operationId"] : []),
    ...(guide?.fields ?? []),
  ]);
  // Refuse a projection when the runtime shape is unfamiliar. Keep every rule.
  const supported =
    guide &&
    Object.keys(schema).every(key =>
      ["$schema", "type", "properties", "required", "additionalProperties", "description"].includes(key),
    ) &&
    [...fields].every(field => Object.hasOwn(schema.properties, field));
  if (!supported)
    return {
      detail: "full",
      requestedAction: action,
      selectorField: selector,
      tools: [tool],
      nextAction: `Use ${selector}=${action} in tool arguments. No focused guide for this runtime/action; full schema and description retained.`,
    };
  const properties = Object.fromEntries(
    [...fields].map(field => [
      field,
      field === "action" ? { ...schema.properties[field], enum: [action] } : schema.properties[field],
    ]),
  );
  return {
    detail: "action",
    selectorField: selector,
    tools: [{ name: tool.name, description: guide.description, inputSchema: { ...schema, properties } }],
    nextAction:
      "Use this focused guide for this action; the server validates all constraints. tools --name TOOL returns the full reference. Reuse fresh returned versions; read only missing fields or verify results.",
  };
}

// Only unwrap a single unannotated JSON text block. Preserve the entire envelope
// otherwise, including images/audio/resources, unknown fields and error flags.
export function compactToolResult(result) {
  if (!result || !Array.isArray(result.content) || result.content.length !== 1 || Object.hasOwn(result, "data"))
    return result;
  const block = result.content[0];
  if (
    !block ||
    block.type !== "text" ||
    typeof block.text !== "string" ||
    Object.keys(block).some(key => !["type", "text"].includes(key))
  )
    return result;
  let data;
  try {
    data = JSON.parse(block.text);
  } catch {
    return result;
  }
  const { content, ...envelope } = result;
  return { ...envelope, data };
}

import { z } from "zod";
import { publicCompositionDocumentSchema, type CompositionDocument } from "./document";

const stableId = z
  .string()
  .min(1)
  .refine(value => !value.includes("\0"));
const collection = z.enum(["shots", "audio", "graphics"]);
const shapes = publicCompositionDocumentSchema.shape;
// Reuse the document's element schemas so new render parameters also remain
// editable without maintaining a second (and eventually stale) field list.
const actions = (["shots", "audio", "graphics"] as const).flatMap(key => {
  const item = shapes[key].element;
  const { id: _id, ...editableFields } = item.shape;
  return [
    z
      .object({
        action: z.literal("add"),
        collection: z.literal(key),
        value: item.safeExtend({ id: stableId }),
        beforeId: stableId.optional(),
      })
      .strict(),
    z
      .object({
        action: z.literal("update"),
        collection: z.literal(key),
        id: stableId,
        changes: z.object(editableFields).partial().strict(),
        unset: z.array(z.string()).optional(),
      })
      .strict(),
  ];
});
export const compositionPatchSchema = z
  .object({
    actions: z
      .array(
        z.union([
          ...actions,
          z.object({ action: z.literal("remove"), collection, id: stableId }).strict(),
          z
            .object({ action: z.literal("assign_id"), collection, index: z.number().int().nonnegative(), id: stableId })
            .strict(),
        ]),
      )
      .min(1),
  })
  .strict();
export type CompositionPatch = z.infer<typeof compositionPatchSchema>;

/** Pure planner: apply all actions to a clone, validate the final document,
 * then let the shared patch_node command persist one undoable transaction. */
export function patchComposition(source: CompositionDocument, input: unknown): CompositionDocument {
  const patch = compositionPatchSchema.parse(input),
    doc = structuredClone(source);
  const assertIds = () => {
    for (const key of ["shots", "audio", "graphics"] as const) {
      const ids = doc[key].flatMap(item => (item.id === undefined ? [] : [item.id]));
      if (new Set(ids).size !== ids.length)
        throw Error(`Duplicate stable IDs in ${key}; repair IDs with a guarded full document update`);
    }
  };
  assertIds();
  for (const action of patch.actions) {
    // Schemas above check the exact collection-specific fields before this
    // generic list editor runs. Final validation also catches removed required
    // fields, timing/order/overlap errors, and forbidden public sources.
    const items = doc[action.collection] as Array<Record<string, unknown> & { id?: string }>;
    if (action.action === "add") {
      if (items.some(item => item.id === action.value.id)) throw Error(`Stable ID already exists: ${action.value.id}`);
      const index = action.beforeId === undefined ? items.length : items.findIndex(item => item.id === action.beforeId);
      if (index < 0) throw Error(`Unknown beforeId: ${action.beforeId}`);
      items.splice(index, 0, structuredClone(action.value));
    } else if (action.action === "assign_id") {
      if (!items[action.index] || items[action.index].id !== undefined)
        throw Error("assign_id requires an existing item without an ID; existing IDs are immutable");
      if (items.some(item => item.id === action.id)) throw Error(`Stable ID already exists: ${action.id}`);
      items[action.index].id = action.id;
    } else {
      const index = items.findIndex(item => item.id === action.id);
      if (index < 0) throw Error(`Unknown ${action.collection} ID: ${action.id}`);
      if (action.action === "remove") items.splice(index, 1);
      else {
        const changes = action.changes as Record<string, unknown>;
        for (const field of action.unset ?? []) {
          if (field === "id" || !Object.hasOwn(shapes[action.collection].element.shape, field))
            throw Error(`Cannot unset field: ${field}`);
          if (Object.hasOwn(changes, field)) throw Error(`Field cannot be set and unset together: ${field}`);
          delete items[index][field];
        }
        Object.assign(items[index], structuredClone(changes));
      }
    }
  }
  assertIds();
  publicCompositionDocumentSchema.parse(doc);
  return doc;
}

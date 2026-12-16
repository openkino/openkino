// Read the actual runtime JSON Schema. Never maintain a parallel action list.
export function discriminatorValues(schema, key) {
  const field = schema?.properties?.[key];
  const direct =
    typeof field?.const === "string"
      ? [field.const]
      : Array.isArray(field?.enum)
        ? field.enum.filter(value => typeof value === "string")
        : [];
  return [
    ...new Set([
      ...direct,
      ...["oneOf", "anyOf"].flatMap(union =>
        (schema?.[union] ?? []).flatMap(branch => discriminatorValues(branch, key)),
      ),
    ]),
  ];
}
export function schemaSelectors(schema) {
  const result = {};
  for (const key of ["action", "operation", "kind"]) {
    const values = discriminatorValues(schema, key);
    if (values.length) result[key] = values;
  }
  const edit = discriminatorValues(schema?.properties?.edit, "operation");
  if (edit.length) result["edit.operation"] = edit;
  const steps = discriminatorValues(schema?.properties?.steps?.items, "operation");
  if (steps.length) result.stepOperations = steps;
  return result;
}
export function narrowDiscriminator(schema, key, value) {
  let projected = false;
  const result = { ...schema };
  const direct = schema?.properties?.[key];
  if (direct && discriminatorValues({ properties: { [key]: direct } }, key).includes(value)) {
    result.properties = { ...schema.properties, [key]: { ...direct, ...(direct.enum ? { enum: [value] } : {}) } };
    projected = true;
  }
  for (const union of ["oneOf", "anyOf"]) {
    if (!Array.isArray(schema?.[union])) continue;
    // Unknown branches may carry rules or another representation. Retain the
    // full schema rather than deleting a branch we cannot safely classify.
    if (schema[union].some(branch => !discriminatorValues(branch, key).length)) return { schema, projected: false };
    const variants = schema[union].filter(branch => discriminatorValues(branch, key).includes(value));
    if (variants.length) {
      result[union] = variants.map(branch => narrowDiscriminator(branch, key, value).schema);
      projected = true;
    }
  }
  return { schema: result, projected };
}

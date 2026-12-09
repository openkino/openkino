/** Explicit fal GPT image endpoint pairs. Checked against fal docs 2026-10-16. */
export const FAL_GPT_IMAGE_25_FLARE_MODEL = "openai/gpt-image-2.5/flare/text-to-image";
export const FAL_GPT_IMAGE_25_FLARE_EDIT_MODEL = "openai/gpt-image-2.5/flare/edit";
export const FAL_GPT_IMAGE_25_SUNBURST_MODEL = "openai/gpt-image-2.5/sunburst/text-to-image";
export const FAL_GPT_IMAGE_25_SUNBURST_EDIT_MODEL = "openai/gpt-image-2.5/sunburst/edit";

const families = [
  { text: "openai/gpt-image-2", edit: "openai/gpt-image-2/edit", label: "GPT Image 2" },
  { text: FAL_GPT_IMAGE_25_FLARE_MODEL, edit: FAL_GPT_IMAGE_25_FLARE_EDIT_MODEL, label: "GPT Image 2.5 Flare" },
  { text: FAL_GPT_IMAGE_25_SUNBURST_MODEL, edit: FAL_GPT_IMAGE_25_SUNBURST_EDIT_MODEL, label: "GPT Image 2.5 Sunburst" },
] as const;

export function falGptImageFamily(model?: string) {
  return families.find(family => family.text === model || family.edit === model);
}

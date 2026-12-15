import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { writeFile } from "node:fs/promises";

// Run against the gateway checkout; never maintain model capabilities here.
const { routerModels, mediaPriceTiers, defaultMediaPriceTier } = await import(
  pathToFileURL(resolve(process.argv[2], "src/router-catalog.ts")).href
);
const data = routerModels.map(model => {
  const common = { id: model.id, object: "model", owned_by: "openkino", name: model.name, kind: model.kind };
  if (model.kind === "chat")
    return { ...common, context_window: model.contextWindow, max_output_tokens: model.maxOutputTokens };
  const tiers = mediaPriceTiers(model);
  const credits = tiers[defaultMediaPriceTier(model)].retailMicroUsd / 100_000;
  const audioUnit =
    defaultMediaPriceTier(model) === "per_1k_chars"
      ? "credits_per_1k_chars"
      : defaultMediaPriceTier(model) === "per_second"
        ? "credits_per_second"
        : "credits_per_generation";
  return {
    ...common,
    capabilities: model.capabilities,
    ...(model.kind === "video"
      ? { credits_per_second: credits }
      : model.kind === "image"
        ? { credits_per_image: credits }
        : { [audioUnit]: credits }),
  };
});
await writeFile(
  "packages/shared/models/openkino-catalog.snapshot.json",
  JSON.stringify({ object: "list", data }, null, 2) + "\n",
);

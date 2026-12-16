import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { writeFile } from "node:fs/promises";

function microUsdToUsd(microUsd) {
  return Number((microUsd / 1_000_000).toFixed(6));
}

function microUsdToDisplayCredits(microUsd) {
  return microUsd / 100_000;
}

function officialNoteFields(note) {
  return note ? { official_note_en: note.en, official_note_zh: note.zh } : {};
}

// Run against the gateway checkout; never maintain model capabilities or pricing here.
const { routerModels, mediaPriceTiers, defaultMediaPriceTier } = await import(
  pathToFileURL(resolve(process.argv[2], "src/router-catalog.ts")).href
);
const data = routerModels.map(model => {
  const common = {
    id: model.id,
    object: "model",
    owned_by: "openkino",
    name: model.name,
    vendor: model.vendor,
    kind: model.kind,
  };
  if (model.kind === "chat") {
    return {
      ...common,
      context_window: model.contextWindow,
      max_output_tokens: model.maxOutputTokens,
      input_usd_per_million: microUsdToUsd(model.inputMicroUsdPerMillion),
      output_usd_per_million: microUsdToUsd(model.outputMicroUsdPerMillion),
      cache_read_usd_per_million: microUsdToUsd(model.cacheReadMicroUsdPerMillion),
      official_input_usd_per_million: microUsdToUsd(model.officialPricing.inputMicroUsdPerMillion),
      official_output_usd_per_million: microUsdToUsd(model.officialPricing.outputMicroUsdPerMillion),
      official_cache_read_usd_per_million: microUsdToUsd(model.officialPricing.cacheReadMicroUsdPerMillion),
      ...officialNoteFields(model.officialNote),
    };
  }
  const rates = mediaPriceTiers(model);
  const defaultTier = defaultMediaPriceTier(model);
  const defaultRetailMicroUsd = rates[defaultTier].retailMicroUsd;
  const defaultCredits = microUsdToDisplayCredits(defaultRetailMicroUsd);
  const defaultUsd = microUsdToUsd(defaultRetailMicroUsd);
  const creditsByTier = Object.fromEntries(
    Object.entries(rates)
      .filter(([tier]) => !tier.startsWith("suno@"))
      .map(([tier, rate]) => [tier, microUsdToDisplayCredits(rate.retailMicroUsd)]),
  );
  const hd = rates["1080P"];
  const hdPrice =
    model.kind === "video" && model.legacyRetailMicroUsdPerSecondHd !== undefined
      ? { credits_per_second_hd: microUsdToDisplayCredits(hd.retailMicroUsd) }
      : {};
  const audioPricing =
    model.kind !== "audio"
      ? {}
      : defaultTier === "per_second"
        ? {
            billing_unit: "second",
            credits_per_second: defaultCredits,
            list_usd_per_second: defaultUsd,
            official_usd_per_second: model.officialUsdPerUnit,
          }
        : defaultTier === "per_1k_chars"
          ? {
              billing_unit: "1k_chars",
              credits_per_1k_chars: defaultCredits,
              list_usd_per_1k_chars: defaultUsd,
              official_usd_per_1k_chars: model.officialUsdPerUnit,
            }
          : {
              billing_unit: "generation",
              credits_per_generation: defaultCredits,
              list_usd_per_generation: defaultUsd,
              official_usd_per_generation: model.officialUsdPerUnit,
            };
  return {
    ...common,
    credits_by_tier: creditsByTier,
    official_discount_ratio: model.officialDiscountRatio,
    ...officialNoteFields(model.officialNote),
    ...(model.kind === "image"
      ? {
          credits_per_image: defaultCredits,
          list_usd_per_image: defaultUsd,
          official_usd_per_image: model.officialUsdPerImage,
        }
      : model.kind === "video"
        ? {
            credits_per_second: defaultCredits,
            list_usd_per_second: defaultUsd,
            official_usd_per_second: model.officialUsdPerSecond,
            max_duration_sec: model.maxDurationSec,
            ...hdPrice,
          }
        : audioPricing),
    ...(model.capabilities ? { capabilities: { ...model.capabilities, ...hdPrice } } : {}),
  };
});
await writeFile(
  "packages/shared/models/openkino-catalog.snapshot.json",
  JSON.stringify({ object: "list", data }, null, 2) + "\n",
);

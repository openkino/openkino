import { parseByokModelId } from "../../../../packages/shared/ipc/byok";
import { FalError } from "./fal";

/** Shared wire request for generation and the gateway's free quote endpoint. */
export function buildByokGenerationRequest(
  model: string,
  input: Record<string, unknown>,
): {
  kind: "image" | "video" | "audio";
  path: string;
  body: Record<string, unknown>;
} {
  const parsed = parseByokModelId(model);
  if (!parsed) throw new FalError(`Invalid BYOK model: ${model}`, "INPUT");
  const kind =
    input._kind === "video"
      ? "video"
      : input._kind === "audio"
        ? "audio"
        : "image";
  const prompt = typeof input.prompt === "string" ? input.prompt : "";
  const count =
    typeof input.count === "number" && input.count >= 1
      ? Math.min(Math.round(input.count), 9)
      : 1;
  if (kind === "audio") {
    const body: Record<string, unknown> = {
      model: parsed.upstreamModel,
      prompt,
      ...(typeof input.custom === "boolean" ? { custom: input.custom } : {}),
      ...(typeof input.instrumental === "boolean"
        ? { instrumental: input.instrumental }
        : {}),
      ...(typeof input.custom_model_id === "string" &&
      input.custom_model_id.trim()
        ? { custom_model_id: input.custom_model_id.trim() }
        : typeof input.version === "string" && input.version.trim()
          ? { version: input.version.trim() }
          : {}),
      ...(typeof input.style === "string" && input.style.trim()
        ? { style: input.style.trim() }
        : {}),
      ...(typeof input.title === "string" && input.title.trim()
        ? { title: input.title.trim() }
        : {}),
      ...(typeof input.negative_tags === "string" && input.negative_tags.trim()
        ? { negative_tags: input.negative_tags.trim() }
        : {}),
      ...(typeof input.auto_lyrics === "boolean"
        ? { auto_lyrics: input.auto_lyrics }
        : {}),
      ...(typeof input.persona_id === "string" && input.persona_id.trim()
        ? { persona_id: input.persona_id.trim() }
        : {}),
      ...(typeof input.max_mode === "boolean"
        ? { max_mode: input.max_mode }
        : {}),
      ...(typeof input.vocal_gender === "string" && input.vocal_gender.trim()
        ? { vocal_gender: input.vocal_gender.trim() }
        : {}),
      ...(typeof input.variety === "string" && input.variety.trim()
        ? { variety: input.variety.trim() }
        : {}),
      ...(typeof input.style_weight === "number" &&
      Number.isFinite(input.style_weight)
        ? { style_weight: input.style_weight }
        : {}),
      ...(typeof input.weirdness_constraint === "number" &&
      Number.isFinite(input.weirdness_constraint)
        ? { weirdness_constraint: input.weirdness_constraint }
        : {}),
      ...(typeof input.audio_weight === "number" &&
      Number.isFinite(input.audio_weight)
        ? { audio_weight: input.audio_weight }
        : {}),
      ...(typeof input.audio_format === "string" && input.audio_format.trim()
        ? { audio_format: input.audio_format.trim() }
        : {}),
      ...(typeof input.duration === "number" && input.duration > 0
        ? { duration: input.duration }
        : {}),
      ...(typeof input.nsfw_check === "boolean"
        ? { nsfw_check: input.nsfw_check }
        : {}),
    };
    return { kind, path: "/music/generations", body };
  }
  if (kind === "video") {
    const imageUrls = Array.isArray(input.image_urls)
      ? input.image_urls.filter(
          (u): u is string => typeof u === "string" && u.length > 0,
        )
      : [];
    const imageUrl =
      typeof input.image_url === "string" && input.image_url.length > 0
        ? input.image_url
        : undefined;
    const videoUrls = Array.isArray(input.video_urls)
      ? input.video_urls.filter(
          (u): u is string => typeof u === "string" && u.length > 0,
        )
      : [];
    const audioUrls = Array.isArray(input.audio_urls)
      ? input.audio_urls.filter(
          (u): u is string => typeof u === "string" && u.length > 0,
        )
      : [];
    const rawBody: Record<string, unknown> = {
      model: parsed.upstreamModel,
      ...(typeof input.prompt === "string" ? { prompt } : {}),
      ...(typeof input.duration === "number" &&
      (input.duration > 0 || input.duration === -1)
        ? { duration: input.duration }
        : {}),
      ...(typeof input.aspect_ratio === "string" && input.aspect_ratio.trim()
        ? { aspect_ratio: input.aspect_ratio.trim() }
        : {}),
      ...(typeof input.resolution === "string" && input.resolution.trim()
        ? { resolution: input.resolution.trim() }
        : {}),
      ...(imageUrls.length > 0
        ? { image_urls: imageUrls }
        : imageUrl
          ? { image_url: imageUrl }
          : {}),
      ...(typeof input.first_frame_image === "string" &&
      input.first_frame_image.length > 0
        ? { first_frame_image: input.first_frame_image }
        : {}),
      ...(typeof input.last_frame_image === "string" &&
      input.last_frame_image.length > 0
        ? { last_frame_image: input.last_frame_image }
        : {}),
      ...(typeof input.end_image_url === "string" &&
      input.end_image_url.length > 0
        ? { end_image_url: input.end_image_url }
        : {}),
      ...(Array.isArray(input.image_with_roles) &&
      input.image_with_roles.length > 0
        ? { image_with_roles: input.image_with_roles }
        : {}),
      ...(videoUrls.length > 0
        ? { video_urls: videoUrls }
        : typeof input.video_url === "string" && input.video_url.length > 0
          ? { video_url: input.video_url }
          : {}),
      ...(audioUrls.length > 0
        ? { audio_urls: audioUrls }
        : typeof input.audio_url === "string" && input.audio_url.length > 0
          ? { audio_url: input.audio_url }
          : {}),
      ...(typeof input.omni_reference_task_type === "string"
        ? { omni_reference_task_type: input.omni_reference_task_type }
        : {}),
      ...(typeof input.generation_type === "string"
        ? { generation_type: input.generation_type }
        : {}),
      ...(typeof input.generate_audio === "boolean"
        ? { generate_audio: input.generate_audio }
        : {}),
      ...(typeof input.enhance_prompt === "boolean"
        ? { enhance_prompt: input.enhance_prompt }
        : {}),
      ...(typeof input.seed === "number" && Number.isInteger(input.seed)
        ? { seed: input.seed }
        : {}),
      ...(typeof input.output_format === "string" && input.output_format.trim()
        ? { output_format: input.output_format.trim() }
        : {}),
      ...(typeof input.return_last_frame === "boolean"
        ? { return_last_frame: input.return_last_frame }
        : {}),
      ...(typeof input.watermark === "boolean"
        ? { watermark: input.watermark }
        : {}),
      ...(typeof input.web_search === "boolean"
        ? { web_search: input.web_search }
        : {}),
      ...(Array.isArray(input.tools) && input.tools.length > 0
        ? { tools: input.tools }
        : {}),
      ...(typeof input.draft === "boolean" ? { draft: input.draft } : {}),
      ...(typeof input.draft_task_id === "string" && input.draft_task_id.trim()
        ? { draft_task_id: input.draft_task_id.trim() }
        : {}),
      ...(typeof input.audio_setting === "string" && input.audio_setting.trim()
        ? { audio_setting: input.audio_setting.trim() }
        : {}),
      ...(typeof input.nsfw_check === "boolean"
        ? { nsfw_check: input.nsfw_check }
        : {}),
    };
    return { kind, path: "/videos/generations", body: rawBody };
  }
  if (parsed.service === "openrouter") {
    const openrouterImages = Array.isArray(input.image_urls)
      ? input.image_urls.filter(
          (u): u is string => typeof u === "string" && u.length > 0,
        )
      : typeof input.image_url === "string" && input.image_url.length > 0
        ? [input.image_url]
        : [];
    const content: unknown =
      openrouterImages.length > 0
        ? [
            { type: "text", text: prompt },
            ...openrouterImages.map((url) => ({
              type: "image_url",
              image_url: { url },
            })),
          ]
        : prompt;
    return {
      kind,
      path: "/chat/completions",
      body: {
        model: parsed.upstreamModel,
        messages: [{ role: "user", content }],
        modalities: ["image", "text"],
      },
    };
  }
  const imageUrls = Array.isArray(input.image_urls)
    ? input.image_urls.filter(
        (u): u is string => typeof u === "string" && u.length > 0,
      )
    : typeof input.image_url === "string" && input.image_url.length > 0
      ? [input.image_url]
      : [];
  const imageVideoUrls = Array.isArray(input.video_urls)
    ? input.video_urls.filter(
        (u): u is string => typeof u === "string" && u.length > 0,
      )
    : [];
  const imageDocUrls = Array.isArray(input.document_urls)
    ? input.document_urls.filter(
        (u): u is string => typeof u === "string" && u.length > 0,
      )
    : [];
  const aspectRatioStr =
    typeof input.aspect_ratio === "string" &&
    input.aspect_ratio.trim() &&
    input.aspect_ratio !== "原图"
      ? input.aspect_ratio.trim()
      : undefined;
  const sizeFields: Record<string, unknown> =
    typeof input.size === "string" && input.size.trim()
      ? { size: input.size.trim() }
      : aspectRatioStr
        ? aspectRatioStr.toLowerCase() === "auto"
          ? parsed.service === "openkino" && imageUrls.length > 0
            ? {}
            : { aspect_ratio: "auto" }
          : { size: aspectRatioStr, aspect_ratio: aspectRatioStr }
        : {};
  const rawBody: Record<string, unknown> = {
    model: parsed.upstreamModel,
    prompt,
    n: count,
    ...(typeof input.resolution === "string" &&
    input.resolution.trim() &&
    input.resolution.trim().toLowerCase() !== "auto"
      ? { resolution: input.resolution.trim() }
      : {}),
    ...sizeFields,
    ...(imageUrls.length > 0 ? { image_urls: imageUrls } : {}),
    ...(imageVideoUrls.length > 0 ? { video_urls: imageVideoUrls } : {}),
    ...(typeof input.video_url === "string" && input.video_url.trim()
      ? { video_url: input.video_url.trim() }
      : Array.isArray(input.video_url) && input.video_url.length > 0
        ? { video_url: input.video_url }
        : {}),
    ...(imageDocUrls.length > 0 ? { document_urls: imageDocUrls } : {}),
    ...(typeof input.quality === "string" ? { quality: input.quality } : {}),
    ...(typeof input.output_format === "string"
      ? { output_format: input.output_format }
      : {}),
    ...(typeof input.output_compression === "number" &&
    Number.isInteger(input.output_compression)
      ? { output_compression: input.output_compression }
      : {}),
    ...(typeof input.background === "string"
      ? { background: input.background }
      : {}),
    ...(typeof input.moderation === "string"
      ? { moderation: input.moderation }
      : {}),
    ...(typeof input.thinking_level === "string"
      ? { thinking_level: input.thinking_level }
      : {}),
    ...(typeof input.media_resolution === "string"
      ? { media_resolution: input.media_resolution }
      : {}),
    ...(typeof input.task === "string" ? { task: input.task } : {}),
    ...(typeof input.generation_type === "string"
      ? { generation_type: input.generation_type }
      : {}),
    ...(typeof input.mime_type === "string"
      ? { mime_type: input.mime_type }
      : {}),
    ...(typeof input.system_instruction === "string"
      ? { system_instruction: input.system_instruction }
      : {}),
    ...(typeof input.mask_url === "string" ? { mask_url: input.mask_url } : {}),
    ...(typeof input.markup_url === "string"
      ? { markup_url: input.markup_url }
      : {}),
    ...(typeof input.markup === "string" ||
    (input.markup &&
      typeof input.markup === "object" &&
      !Array.isArray(input.markup))
      ? { markup: input.markup }
      : {}),
    ...(typeof input.frame_count === "number" &&
    Number.isInteger(input.frame_count)
      ? { frame_count: input.frame_count }
      : {}),
    ...(typeof input.frame_duration_ms === "number" &&
    Number.isInteger(input.frame_duration_ms)
      ? { frame_duration_ms: input.frame_duration_ms }
      : {}),
    ...(input.svg && typeof input.svg === "object" && !Array.isArray(input.svg)
      ? { svg: input.svg }
      : {}),
    ...(typeof input.safety_identifier === "string"
      ? { safety_identifier: input.safety_identifier }
      : {}),
    ...(typeof input.google_search === "boolean"
      ? { google_search: input.google_search }
      : {}),
    ...(typeof input.google_image_search === "boolean"
      ? { google_image_search: input.google_image_search }
      : {}),
    ...(typeof input.image_search === "boolean"
      ? { image_search: input.image_search }
      : {}),
    ...(typeof input.layer_decomposition === "boolean"
      ? { layer_decomposition: input.layer_decomposition }
      : {}),
    ...(input.layer_decomposition_options &&
    typeof input.layer_decomposition_options === "object" &&
    !Array.isArray(input.layer_decomposition_options)
      ? { layer_decomposition_options: input.layer_decomposition_options }
      : {}),
    ...(input.optimize_prompt_options &&
    typeof input.optimize_prompt_options === "object" &&
    !Array.isArray(input.optimize_prompt_options)
      ? { optimize_prompt_options: input.optimize_prompt_options }
      : {}),
    ...(typeof input.grounding === "boolean"
      ? { grounding: input.grounding }
      : {}),
    ...(typeof input.safety_tolerance === "number" &&
    Number.isFinite(input.safety_tolerance)
      ? { safety_tolerance: input.safety_tolerance }
      : {}),
    ...(typeof input.sequential_image_generation === "string"
      ? { sequential_image_generation: input.sequential_image_generation }
      : {}),
    ...(input.sequential_image_generation_options &&
    typeof input.sequential_image_generation_options === "object" &&
    !Array.isArray(input.sequential_image_generation_options)
      ? {
          sequential_image_generation_options:
            input.sequential_image_generation_options,
        }
      : {}),
    ...(typeof input.watermark === "boolean"
      ? { watermark: input.watermark }
      : {}),
    ...(typeof input.complexity === "string"
      ? { complexity: input.complexity }
      : {}),
    ...(typeof input.nsfw_check === "boolean"
      ? { nsfw_check: input.nsfw_check }
      : {}),
  };
  return { kind, path: "/images/generations", body: rawBody };
}

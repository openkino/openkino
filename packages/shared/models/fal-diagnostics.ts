/** Return fixed diagnostics, never provider text, inputs, URLs or credentials. */
export function falDiagnosticMessage(value: unknown): string | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const detail = (value as Record<string, unknown>).detail;
  if (!Array.isArray(detail) || detail.length > 20) return;
  const fields: Record<string, string> = {
    prompt: "提示词", duration: "时长", resolution: "分辨率", aspect_ratio: "画幅比例",
    image_url: "首帧图片", image_urls: "参考图片", end_image_url: "尾帧图片",
    video_urls: "参考视频", audio_urls: "参考音频", task: "任务模式", generate_audio: "音频设置",
  };
  const invalid = new Set<string>();
  for (const entry of detail) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const d = entry as Record<string, unknown>;
    if (!Array.isArray(d.loc) || d.loc[0] !== "body" || d.loc.length < 2 || d.loc.length > 4) continue;
    const field = typeof d.loc[1] === "string" ? d.loc[1] : "";
    if (!Object.hasOwn(fields, field)) continue;
    if (d.type === "content_policy_violation" && typeof d.msg === "string" && d.msg.length <= 2000 &&
      /(?:real (?:people|person|human)|human face|human portrait|likeness(?:es)? of)/i.test(d.msg))
      return "fal 提示参考内容涉及真人肖像／人脸限制；即使是 AI 图片也可能被判定。请核对供应商审核规则，不要直接重复生成。";
    if (typeof d.type === "string" && ["enum", "literal_error", "missing", "value_error", "type_error", "string_type", "list_type", "int_parsing", "greater_than_equal", "less_than_equal", "string_too_long", "too_long"].includes(d.type)) invalid.add(fields[field]);
  }
  if (invalid.size) return `fal 参数校验失败：${[...invalid].join("、")}（HTTP 422）。请检查对应设置或参考文件。`;
}

/** Preserve useful upstream diagnostics, excluding echoed inputs and credentials. */
export function falUpstreamDetails(value: unknown, secrets: readonly string[] = []): string | undefined {
  const sensitive = [...secrets];
  const privateField=/^(?:x[-_]?)?(?:input|prompt|authorization|api[-_]?key|access[-_]?token|refresh[-_]?token|token|secret|signature|private[-_]?key|credentials?|password)$/i;
  const collect = (item: unknown, depth = 0) => {
    if (!item || typeof item !== "object" || depth > 6) return;
    for (const [key, val] of Object.entries(item)) {
      if (privateField.test(key) && typeof val === "string" && val.length >= 8) sensitive.push(val);
      else if (val && typeof val === "object") collect(val, depth + 1);
    }
  };
  collect(value);
  const clean = (text: string) => {
    for (const secret of sensitive.sort((a, b) => b.length - a.length)) if (secret) text = text.split(secret).join("[已脱敏]");
    return text.replace(/https?:\/\/[^\s<>"']+/gi, "[链接已脱敏]")
      .replace(/\b(?:Bearer|Key)\s+(?=[A-Za-z0-9._:-]{16,}(?:\b|$))(?=[A-Za-z0-9._:-]*[0-9:])[A-Za-z0-9._:-]+/gi, "[凭据已脱敏]")
      .replace(/\b(?:api[_-]?key|authorization|token|secret|signature)\s*[:=]\s*[^\s,;]+/gi, "[凭据已脱敏]");
  };
  const visit = (item: unknown, depth: number): unknown => {
    if (typeof item === "string") return clean(item);
    if (typeof item === "number" || typeof item === "boolean" || item === null) return item;
    if (Array.isArray(item)) return item.map(v => visit(v, depth + 1));
    if (item && typeof item === "object") {
      const result: Record<string, unknown> = Object.create(null);
      for (const [key, val] of Object.entries(item)) if (!privateField.test(key)) result[key] = visit(val, depth + 1);
      return Object.keys(result).length ? result : undefined;
    }
  };
  const safe = visit(value, 0);
  if (safe === undefined) return;
  const text = typeof safe === "string" ? safe : JSON.stringify(safe, null, 2);
  return text;
}

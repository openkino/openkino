/** Use explicit SDR assumptions only when source metadata is absent. */
export function compositionSourceColor(
  meta: {
    color_space?: string;
    color_transfer?: string;
    color_primaries?: string;
    color_range?: string;
    height?: number;
  } = {},
) {
  // RGB sources such as PNG report the gbr matrix, which the colorspace filter misreads after its YUV auto-conversion.
  if (meta.color_space === "gbr")
    return "scale=in_range=full:out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709";
  const known = (v: string | undefined, fallback: string) =>
    v && v !== "unknown" && v !== "unspecified" && /^[a-zA-Z0-9_-]+$/.test(v)
      ? v
      : fallback;
  return `colorspace=all=bt709:iprimaries=${known(meta.color_primaries, "bt709")}:itrc=${known(meta.color_transfer, "bt709")}:ispace=${known(meta.color_space, meta.height && meta.height < 720 ? "smpte170m" : "bt709")}:irange=${meta.color_range === "pc" ? "pc" : "tv"}`;
}

import { falGptImageFamily } from "../models/gpt-image-models";

const baseSizes: Record<string, { width: number; height: number }> = {
  "1:1": { width: 1024, height: 1024 },
  "4:3": { width: 1152, height: 864 },
  "3:4": { width: 864, height: 1152 },
  "16:9": { width: 1280, height: 720 },
  "9:16": { width: 720, height: 1280 },
};
const highSizes: Record<string, { width: number; height: number }> = {
  "1:1": { width: 2880, height: 2880 },
  "4:3": { width: 3264, height: 2448 },
  "3:4": { width: 2448, height: 3264 },
  "16:9": { width: 3840, height: 2160 },
  "9:16": { width: 2160, height: 3840 },
};

export function explicitImageSize(
  config: {model:string;ratio:string;resolution:string},
) {
  const gpt = falGptImageFamily(config.model);
  const proImage = ["fal-ai/flux-2-pro", "fal-ai/flux-2-pro/edit"].includes(
    config.model,
  );
  if (!gpt && !proImage) return undefined;
  const dimensions=/^(\d+)\s*[x×]\s*(\d+)$/i.exec(config.resolution);
  if(dimensions)return {width:Number(dimensions[1]),height:Number(dimensions[2])};
  const ratio=/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(config.ratio);
  const size = baseSizes[config.ratio]??(ratio?{width:Math.round(1024*Number(ratio[1])/Number(ratio[2])),height:1024}:undefined);
  if (!size) return undefined;
  if (config.resolution === "4K"&&highSizes[config.ratio]) return { ...highSizes[config.ratio] };
  if(!/^\d+(?:\.\d+)?K$/i.test(config.resolution))return undefined;
  const scale = Number.parseFloat(config.resolution);
  return { width: size.width * scale, height: size.height * scale };
}

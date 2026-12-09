import type { GenerationConfig } from "../../../../packages/shared/ipc/types";
import { XAI_VIDEO_MODEL } from "../../../../packages/shared/media/direct-media";
import { desktopNodeComposerCopy } from "../../../../packages/shared/i18n/desktop-node-composer-copy";
import { useDesktopLanguage } from "../shared-ui/desktop-language";

export function DirectVideoFields({ config, referenceCount, disabled, onChange }: {
  config: GenerationConfig; referenceCount: number; disabled: boolean; onChange: (config: GenerationConfig) => void;
}) {
  const copy = desktopNodeComposerCopy(useDesktopLanguage()?.locale ?? "en");
  if (config.provider !== "xai") return null;
  const parameters = config.parameters ?? {};
  const frames = (parameters.keyframes ?? []) as { reference_index: number; timestamp_s: number }[];
  const voices = (parameters.reference_audios ?? []) as { voice_id: string }[];
  const change = (patch: Record<string, unknown>) => onChange({ ...config, parameters: { ...parameters, ...patch } });
  return <>
    <label><input type="checkbox" disabled={disabled} checked={parameters.generate_audio !== false} onChange={event => change({ generate_audio: event.target.checked })} />{copy.generateAudio}</label>
    {config.model === XAI_VIDEO_MODEL && <>
      <label>{copy.voicePresets}
        <input disabled={disabled} defaultValue={voices.map(v => v.voice_id).join(", ")} placeholder="eve, leo" onBlur={event => change({ reference_audios: event.target.value.split(",").map(v => v.trim()).filter(Boolean).map(voice_id => ({ voice_id })) })} />
      </label>
      {Array.from({ length: referenceCount }, (_, reference_index) => <label key={reference_index}>{copy.keyframeTime(reference_index + 1)}
        <input type="number" step="0.333333" min="0" max={config.duration} disabled={disabled} value={frames.find(f => f.reference_index === reference_index)?.timestamp_s ?? ""}
          onChange={event => change({ keyframes: [...frames.filter(f => f.reference_index !== reference_index), ...(event.target.value ? [{ reference_index, timestamp_s: Number(event.target.value) }] : [])] })} />
      </label>)}
    </>}
  </>;
}

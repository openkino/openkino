import { useEffect, useState } from "react";
import { desktopNodeComposerCopy } from "../../../../packages/shared/i18n/desktop-node-composer-copy";
import { useDesktopLanguage } from "./desktop-language";
import "../canvas/duration-input.css";

export function DurationInput({ value, allowed, onChange }: {
  value: number;
  allowed: readonly number[];
  onChange(value: number): void;
}) {
  const locale = useDesktopLanguage()?.locale ?? "en";
  const copy = desktopNodeComposerCopy(locale);
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const valid = draft.trim() !== "" && Number.isFinite(Number(draft));
  const options = [...new Set(allowed)].sort((a,b)=>a-b);
  const current = valid ? Number(draft) : value;
  const index = Math.max(0, options.indexOf(current));
  const label = current === -1 ? (locale === 'zh-CN' ? '自动时长' : 'Auto duration') : copy.durationValue(current);
  return <span className="duration-control">
    {allowed.includes(-1) && <button type="button" aria-pressed={value === -1} onClick={() => onChange(-1)}>{locale === 'zh-CN' ? '自动时长' : 'Auto duration'}</button>}
    <input className="duration-slider" type="range" aria-label={copy.durationSlider}
      min={0} max={Math.max(0, options.length-1)} step={1} value={index}
      disabled={options.length<2} aria-valuetext={label} title={label}
      style={{background:`linear-gradient(to right, #2389ce ${options.length>1?index/(options.length-1)*100:0}%, #484848 0)`}}
      onKeyDown={event=>event.stopPropagation()}
      onChange={event=>{const next=options[Number(event.target.value)];if(next!==undefined){setDraft(String(next));onChange(next);}}} />
    <input className="duration-number"
    type="number"
    aria-label={copy.durationNumber}
    aria-invalid={!valid}
    step="any"
    title={copy.durationValues(allowed)}
    value={draft}
    onChange={event => {
      const text = event.target.value;
      setDraft(text);
      if (text.trim() && Number.isFinite(Number(text))) onChange(Number(text));
    }}
    onBlur={() => { if (!valid) setDraft(String(value)); }}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); }
    }}
  /></span>;
}

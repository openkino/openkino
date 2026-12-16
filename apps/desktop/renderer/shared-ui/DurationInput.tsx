import { useEffect, useState } from "react";
import { desktopNodeComposerCopy } from "../../../../packages/shared/i18n/desktop-node-composer-copy";
import { useDesktopLanguage } from "./desktop-language";
import "../canvas/duration-input.css";

/** Duration selector with a full-width slider, numeric input, and optional Auto toggle. */
export function DurationInput({
  value,
  allowed,
  onChange,
}: {
  value: number;
  allowed: readonly number[];
  onChange(value: number): void;
}) {
  const locale = useDesktopLanguage()?.locale ?? "en";
  const copy = desktopNodeComposerCopy(locale);
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const hasAuto = allowed.includes(-1);
  const allowedSet = new Set(allowed);
  const numericOptions = [...new Set(allowed.filter(n => n > 0))].sort((a, b) => a - b);
  const options = numericOptions.length ? numericOptions : [...new Set(allowed)].sort((a, b) => a - b);
  const isAuto = value === -1 && (draft === "-1" || draft === "");
  const parsed = draft.trim() === "" ? Number.NaN : Number(draft);
  const valid = isAuto || (Number.isFinite(parsed) && (allowedSet.size === 0 || allowedSet.has(parsed)));
  const current = !isAuto && valid ? parsed : value;
  const index = isAuto || current === -1 ? 0 : Math.max(0, options.indexOf(current));
  const label =
    isAuto || current === -1 ? (locale === "zh-CN" ? "自动时长" : "Auto duration") : copy.durationValue(current);
  const percent = options.length > 1 && !isAuto && current !== -1 ? (index / (options.length - 1)) * 100 : 0;

  return (
    <div className="duration-control">
      <div className="duration-slider-row">
        <input
          className="duration-slider"
          type="range"
          aria-label={copy.durationSlider}
          min={0}
          max={Math.max(0, options.length - 1)}
          step={1}
          value={index}
          disabled={options.length < 2}
          aria-valuetext={label}
          title={label}
          style={{
            background: `linear-gradient(to right, rgba(255,255,255,0.78) ${percent}%, var(--ok-n750) ${percent}%)`,
          }}
          onKeyDown={event => event.stopPropagation()}
          onChange={event => {
            const next = options[Number(event.target.value)];
            if (next !== undefined) {
              setDraft(String(next));
              onChange(next);
            }
          }}
        />
        <input
          className="duration-number"
          type="number"
          aria-label={copy.durationNumber}
          aria-invalid={!valid}
          step="any"
          placeholder={locale === "zh-CN" ? "自动" : "Auto"}
          title={copy.durationValues(allowed)}
          value={isAuto ? "" : draft}
          onChange={event => {
            const text = event.target.value;
            setDraft(text);
            const next = text.trim() === "" ? Number.NaN : Number(text);
            if (Number.isFinite(next) && (allowedSet.size === 0 || allowedSet.has(next))) onChange(next);
          }}
          onBlur={() => {
            if (!valid) setDraft(String(value));
          }}
          onKeyDown={event => {
            event.stopPropagation();
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
        />
      </div>
      {hasAuto && (
        <div className="duration-auto-row">
          <button
            type="button"
            className={`duration-auto-pill${isAuto ? " is-active" : ""}`}
            aria-pressed={isAuto}
            onClick={() => onChange(isAuto ? (options[0] ?? 5) : -1)}
          >
            {locale === "zh-CN" ? "自动时长" : "Auto duration"}
          </button>
          {numericOptions.length > 1 && (
            <span className="duration-range-hint">{`${numericOptions[0]}s – ${numericOptions[numericOptions.length - 1]}s`}</span>
          )}
        </div>
      )}
    </div>
  );
}

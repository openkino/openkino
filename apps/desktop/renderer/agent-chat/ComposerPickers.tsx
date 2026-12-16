import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Check } from "lucide-react";
import { desktopAgentMenuCopy } from "../../../../packages/shared/i18n/desktop-agent-menu-copy";
import { useDesktopLanguage } from "../shared-ui/desktop-language";

export type PickerOption = { id: string; title: string; description: string; keywords?: string };

const MENU_WIDTH = 320;
const MENU_MAX_HEIGHT = 380;
const MARGIN = 8;

// Display-only: style skill titles carry a "风格：" label prefix that the picker already supplies.
export const displayTitle = (title: string) => title.replace(/^风格[：:]\s*/, "");

function placement(trigger: HTMLElement): CSSProperties {
  const rect = trigger.getBoundingClientRect();
  const panel = trigger.closest<HTMLElement>(".openkino-agent-chat")?.getBoundingClientRect();
  const minLeft = panel ? Math.max(MARGIN, panel.left + MARGIN) : MARGIN;
  const maxRight = panel ? Math.min(window.innerWidth - MARGIN, panel.right - MARGIN) : window.innerWidth - MARGIN;
  const availableWidth = Math.max(180, maxRight - minLeft);
  const width = Math.min(MENU_WIDTH, availableWidth);
  const left = Math.min(Math.max(rect.left, minLeft), Math.max(minLeft, maxRight - width));
  const room = rect.top - MARGIN - 6;
  return {
    position: "fixed",
    left,
    width,
    bottom: window.innerHeight - rect.top + 6,
    maxHeight: Math.min(MENU_MAX_HEIGHT, room),
  };
}

type PickerProps = {
  label: string;
  testId: string;
  badge?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  options: PickerOption[];
  selected: string[];
  onToggle: (id: string) => void;
  clearLabel?: string;
  onClear?: () => void;
  multiple: boolean;
};

export function ComposerPicker({
  label,
  testId,
  badge,
  open,
  onOpenChange,
  options,
  selected,
  onToggle,
  clearLabel,
  onClear,
  multiple,
}: PickerProps) {
  const copy = desktopAgentMenuCopy(useDesktopLanguage()?.locale ?? "en");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [style, setStyle] = useState<CSSProperties>();

  const needle = query.trim().toLowerCase();
  const rowsFor = (list: PickerOption[]): (PickerOption | null)[] => (onClear ? [null, ...list] : list);
  const isSelected = (row: PickerOption | null) => (row ? selected.includes(row.id) : !selected.length);
  const matches = options.filter(option =>
    `${option.title} ${option.id} ${option.description} ${option.keywords ?? ""}`.toLowerCase().includes(needle),
  );
  const visible = needle ? matches : rowsFor(matches);
  const activeIndex = Math.min(active, visible.length - 1);
  const pick = (row: PickerOption | null) => (row ? onToggle(row.id) : onClear!());
  const searchText = copy.searchPicker(label);

  useLayoutEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(Math.max(0, rowsFor(options).findIndex(isSelected)));
    const update = () => setStyle(placement(trigger.current!));
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    search.current!.focus();
    const close = (event: PointerEvent) => {
      if (!root.current!.contains(event.target as Node)) onOpenChange(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  useEffect(() => {
    list.current?.querySelector(`[data-index="${activeIndex}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex, open]);

  const onKeyDown = (event: ReactKeyboardEvent) => {
    // Enter/arrows that confirm or move an IME candidate belong to the search field, not the list.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      onOpenChange(false);
      trigger.current!.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive((activeIndex + (event.key === "ArrowDown" ? 1 : -1) + visible.length) % visible.length);
    } else if (event.key === "Enter" && visible.length) {
      event.preventDefault();
      pick(visible[activeIndex]);
    }
  };

  return (
    <div className="openkino-agent-tool-picker" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="openkino-agent-composer-tool openkino-agent-picker-label"
        data-testid={testId}
        data-state={open ? "open" : undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
      >
        <span>{label}</span>
        {badge && (
          <span className="openkino-agent-picker-badge" data-testid={`${testId}-badge`}>
            {badge}
          </span>
        )}
      </button>
      {open && (
        <div className="openkino-agent-picker-menu" style={style} onKeyDown={onKeyDown}>
          <input
            ref={search}
            className="openkino-agent-picker-search"
            aria-label={searchText}
            placeholder={searchText}
            value={query}
            onChange={event => {
              setQuery(event.target.value);
              setActive(0);
            }}
          />
          <div
            className="openkino-agent-picker-list"
            role="listbox"
            aria-label={label}
            aria-multiselectable={multiple}
            ref={list}
          >
            {visible.map((row, index) => {
              const checked = isSelected(row);
              const title = row ? displayTitle(row.title) : clearLabel;
              return (
                <div
                  key={row?.id ?? "__none"}
                  role="option"
                  aria-selected={checked}
                  data-index={index}
                  data-testid={row ? undefined : `${testId}-none`}
                  data-active={index === activeIndex ? "true" : undefined}
                  data-selected={checked ? "true" : undefined}
                  className="openkino-agent-picker-option"
                  title={title}
                  onPointerMove={() => setActive(index)}
                  onClick={() => pick(row)}
                >
                  <span className="openkino-agent-picker-check" aria-hidden="true">
                    {checked && <Check />}
                  </span>
                  <span className="openkino-agent-picker-text">
                    <span className="openkino-agent-picker-title">{title}</span>
                    {row?.description && <span className="openkino-agent-picker-desc">{row.description}</span>}
                  </span>
                </div>
              );
            })}
            {!visible.length && <div className="openkino-agent-picker-empty">{copy.noMatches}</div>}
          </div>
        </div>
      )}
    </div>
  );
}

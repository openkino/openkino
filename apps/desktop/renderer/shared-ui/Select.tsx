import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown } from "lucide-react";
import type { ReactNode, Ref } from "react";

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
  lang?: string;
}

export interface SelectProps {
  value: string;
  onChange: (value: string) => void;
  options: readonly SelectOption[];
  id?: string;
  className?: string;
  popoverClassName?: string;
  size?: "sm" | "md" | "lg";
  align?: "start" | "center" | "end";
  placeholder?: string;
  disabled?: boolean;
  title?: string;
  "aria-label"?: string;
  leading?: ReactNode;
  triggerRef?: Ref<HTMLButtonElement>;
  stopPropagation?: boolean;
}

/** Unified darkroom dropdown select shared across settings, canvas, dialogs, and editors. */
export function Select({
  value,
  onChange,
  options,
  id,
  className,
  popoverClassName,
  size = "md",
  align = "start",
  placeholder,
  disabled = false,
  title,
  "aria-label": ariaLabel,
  leading,
  triggerRef,
  stopPropagation = false,
}: SelectProps) {
  const selected = options.find(opt => opt.value === value);
  const displayLabel = selected?.label ?? placeholder ?? value;
  const triggerClass = ["ok-select-trigger", className].filter(Boolean).join(" ");
  const contentClass = ["ok-select-content", popoverClassName].filter(Boolean).join(" ");

  const stop = stopPropagation
    ? {
        onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
        onClick: (e: React.MouseEvent) => e.stopPropagation(),
        onDoubleClick: (e: React.MouseEvent) => e.stopPropagation(),
        onKeyDown: (e: React.KeyboardEvent) => e.stopPropagation(),
      }
    : undefined;

  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild disabled={disabled}>
        <button
          ref={triggerRef}
          id={id}
          type="button"
          className={triggerClass}
          data-size={size}
          disabled={disabled}
          title={title ?? displayLabel}
          aria-label={ariaLabel}
          {...stop}
        >
          {leading && (
            <span className="ok-select-leading" aria-hidden="true">
              {leading}
            </span>
          )}
          <span className={selected ? "ok-select-value" : "ok-select-value is-placeholder"} lang={selected?.lang}>
            {displayLabel}
          </span>
          <ChevronDown size={size === "sm" ? 12 : 14} className="ok-select-chevron" aria-hidden="true" />
        </button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          data-popover-anchor=""
          className={contentClass}
          align={align}
          sideOffset={5}
          collisionPadding={8}
          onPointerDown={stopPropagation ? e => e.stopPropagation() : undefined}
          onWheel={e => e.stopPropagation()}
        >
          {options.map(opt => {
            const active = opt.value === value;
            return (
              <DropdownMenu.Item
                key={opt.value}
                className="ok-select-item"
                disabled={opt.disabled}
                data-selected={active || undefined}
                onSelect={() => {
                  if (opt.value !== value) onChange(opt.value);
                }}
              >
                <span className="ok-select-item-text">
                  <span className="ok-select-item-label" lang={opt.lang}>
                    {opt.label}
                  </span>
                  {opt.description && <small className="ok-select-item-desc">{opt.description}</small>}
                </span>
                {active && <Check size={13} className="ok-select-check" aria-hidden="true" />}
              </DropdownMenu.Item>
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

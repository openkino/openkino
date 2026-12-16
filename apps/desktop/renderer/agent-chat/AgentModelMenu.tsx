import { useDesktopCopy } from "../shared-ui/desktop-language";
import { useState, type ReactNode } from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import type {
  AgentChatActions,
  AgentChatState,
  AgentSessionConfigOption,
  AgentSource,
} from "../../../../packages/shared/ipc/agent-chat-contract";
import openkinoMark from "../../../../assets/brand/openkino-mark.svg";
import antigravityMark from "../../../../assets/brand/antigravity-color.svg";
import { GenerationVendorIcon } from "../generation/generation-vendor-icons";
import { modelVendor } from "../../../../packages/shared/models/generation-model-groups";
import type { AgentSourceOption } from "../../../../packages/shared/ipc/agent-source-options";
import type { GenerationApprovals } from "../../../../packages/shared/models/generation-authorization";

/** The same source icon on Home, Plugins, and in the panel keeps all Agent surfaces visibly identical. */
export function AgentSourceIcon({ source, size = 16 }: { source: AgentSource; size?: number }) {
  const style = size === 16 ? undefined : { width: size, height: size };
  if (source === "cloud") return <img className="openkino-agent-source-icon" src={openkinoMark} style={style} alt="" />;
  if (source === "antigravity-local")
    return <img className="openkino-agent-source-icon" src={antigravityMark} style={style} alt="" />;
  return <GenerationVendorIcon vendor={source === "claude-local" ? "anthropic" : "openai"} size={size} />;
}

/** Vendor mark for an individual model row (falls back to the Agent source mark for "default"/"acp-auto"). */
export function AgentModelVendorIcon({
  modelId,
  modelName = "",
  source,
  size = 15,
}: {
  modelId: string;
  modelName?: string;
  source: AgentSource;
  size?: number;
}) {
  const vendor = modelVendor(modelId, modelName);
  if (vendor) return <GenerationVendorIcon vendor={vendor.key} size={size} />;
  return <AgentSourceIcon source={source} size={size} />;
}

type SettingsPage = "model" | "effort" | "speed" | "mode" | "approvals";

function SettingsEntry({
  label,
  value,
  valueIcon,
  testId,
  onOpen,
}: {
  label: string;
  value: string;
  valueIcon?: ReactNode;
  testId: string;
  onOpen: () => void;
}) {
  return (
    <Menu.Item
      className="openkino-agent-menu-item"
      data-testid={testId}
      onSelect={event => {
        event.preventDefault();
        onOpen();
      }}
      onKeyDown={event => {
        if (event.key === "ArrowRight") {
          event.preventDefault();
          onOpen();
        }
      }}
    >
      <span className="openkino-agent-menu-label-text">{label}</span>
      <span className="openkino-agent-menu-value" title={value}>
        {valueIcon}
        <span className="openkino-agent-menu-value-text">{value}</span>
      </span>
      <ChevronRight aria-hidden="true" />
    </Menu.Item>
  );
}

function SubpageHeader({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <>
      <Menu.Item
        className="openkino-agent-menu-item openkino-agent-menu-back"
        data-testid="agent-menu-back"
        onSelect={event => {
          event.preventDefault();
          onBack();
        }}
      >
        <ChevronLeft aria-hidden="true" />
        <span className="openkino-agent-menu-label-text">{title}</span>
      </Menu.Item>
      <Menu.Separator className="openkino-agent-menu-separator" />
    </>
  );
}

const keepOpen = (event: Event) => event.preventDefault();

function generationApprovalMode(approvals: GenerationApprovals, custom: boolean) {
  return custom || approvals.nonVideo !== approvals.video ? "custom" : approvals.video ? "allow" : "ask";
}

/** The Settings page's two standing generation approvals, also set from the composer: ask, allow both, or choose per class. */
function GenerationApprovalOptions({
  approvals,
  custom,
  onCustomChange,
  onChange,
}: {
  approvals: GenerationApprovals;
  custom: boolean;
  onCustomChange: (next: boolean) => void;
  onChange: (next: GenerationApprovals) => void;
}) {
  const copy = useDesktopCopy().autoAllow;
  const mode = generationApprovalMode(approvals, custom);
  const choices = [
    {
      value: "ask",
      label: copy.ask,
      hint: copy.askHint,
      select: () => {
        onCustomChange(false);
        onChange({ nonVideo: false, video: false });
      },
    },
    {
      value: "allow",
      label: copy.allow,
      hint: copy.allowHint,
      select: () => {
        onCustomChange(false);
        onChange({ nonVideo: true, video: true });
      },
    },
    { value: "custom", label: copy.custom, hint: copy.customHint, select: () => onCustomChange(true) },
  ];
  return (
    <>
      {choices.map(choice => (
        <Menu.Item
          key={choice.value}
          className="openkino-agent-menu-item openkino-agent-menu-choice"
          role="menuitemradio"
          aria-checked={mode === choice.value}
          data-approval-mode={choice.value}
          onSelect={event => {
            event.preventDefault();
            choice.select();
          }}
        >
          <span className="openkino-agent-menu-choice-text">
            <span className="openkino-agent-menu-label-text">{choice.label}</span>
            <span className="openkino-agent-menu-hint">{choice.hint}</span>
          </span>
          {mode === choice.value && <span className="openkino-agent-menu-dot" data-active="true" />}
        </Menu.Item>
      ))}
      {mode === "custom" && (
        <>
          <Menu.Separator className="openkino-agent-menu-separator" />
          {(["nonVideo", "video"] as const).map(kind => (
            <Menu.CheckboxItem
              key={kind}
              className="openkino-agent-menu-item"
              checked={approvals[kind]}
              data-approval-kind={kind}
              onSelect={keepOpen}
              onCheckedChange={checked => onChange({ ...approvals, [kind]: checked })}
            >
              <span className="openkino-agent-menu-label-text">{copy[kind]}</span>
              <span className="openkino-agent-menu-switch" data-on={approvals[kind]} aria-hidden="true">
                <span />
              </span>
            </Menu.CheckboxItem>
          ))}
        </>
      )}
    </>
  );
}

function currentOptionLabel(option: AgentSessionConfigOption | undefined): string | undefined {
  if (!option) return undefined;
  const current = option.values.find(item => item.value === option.currentValue);
  // Claude Code's "Default" names no model; the adapter puts the model it resolves to in the description.
  // It can be just the family ("Opus"), so the listed sibling's fuller name ("Opus 5.5") wins.
  const resolved =
    current?.value === "default" && current.description
      ? (current.description.match(/\(currently ([^)]+)\)/)?.[1] ??
        (current.description.length <= 40 ? current.description : undefined))
      : undefined;
  const sibling =
    resolved && option.values.find(item => item.value !== "default" && item.name.startsWith(resolved))?.name;
  return sibling ?? resolved ?? current?.name ?? option.currentValue;
}

/** Agent source, model, inference config and permission mode in one menu, which is why the composer has no other selectors. */
export function AgentModelMenu({
  state,
  actions,
  sourceOptions,
  container,
}: {
  state: AgentChatState;
  actions: AgentChatActions;
  sourceOptions: readonly AgentSourceOption[];
  container: HTMLElement | null;
}) {
  const copy = useDesktopCopy();
  const active = sourceOptions.find(option => option.source === state.source)!;
  const normalizedModel = state.source === "cloud" && state.model === "default" ? active.models[0]!.id : state.model;
  const fallbackModels = active.models.some(item => item.id === normalizedModel)
    ? active.models
    : [{ id: normalizedModel, label: normalizedModel }, ...active.models];
  const fallbackModel = fallbackModels.find(item => item.id === normalizedModel)!;

  const options = state.config?.options ?? [];
  const modelOption = options.find(item => item.category === "model" || item.id === "model");
  const effortOption = options.find(
    item =>
      item.category === "thought_level" ||
      item.id === "effort" ||
      item.id === "reasoning_effort" ||
      item.id === "thought_level",
  );
  const speedOption = options.find(
    item => item.category === "model_config" || item.id === "fast-mode" || item.id === "fast" || item.id === "speed",
  );

  // For OpenKino Cloud, always surface the latest gateway catalog (so newly added models like Claude Opus 5.5
  // appear immediately even on sessions created before a catalog update).
  const cloudValues =
    state.source === "cloud"
      ? (() => {
          const seen = new Set<string>();
          const merged: { value: string; name: string }[] = [];
          for (const item of fallbackModels) {
            if (seen.has(item.id)) continue;
            seen.add(item.id);
            merged.push({ value: item.id, name: item.label });
          }
          for (const item of modelOption?.values ?? []) {
            if (seen.has(item.value)) continue;
            seen.add(item.value);
            merged.push({ value: item.value, name: item.name });
          }
          return merged;
        })()
      : undefined;
  const effectiveModel: AgentSessionConfigOption | undefined =
    state.source === "cloud"
      ? {
          id: modelOption?.id ?? "model",
          name: modelOption?.name ?? "Model",
          category: "model",
          currentValue:
            modelOption?.currentValue && cloudValues!.some(item => item.value === modelOption.currentValue)
              ? modelOption.currentValue
              : normalizedModel,
          values: cloudValues!,
        }
      : modelOption;
  // The adapter annotates names, e.g. "Default (recommended)"; the composer only has room for the name.
  const modelLabel = (currentOptionLabel(effectiveModel) ?? fallbackModel.label)
    .replace(/\s*[(（].*[)）]$/, "")
    .replace(/^(.+) 默认模型$/, (_, name: string) =>
      copy.defaultAgentModel(name === "OpenKino 云端" ? copy.cloudName : name),
    );
  const effortLabel = currentOptionLabel(effortOption);
  const speedLabel = currentOptionLabel(speedOption);
  const mode = state.modes?.availableModes.find(item => item.id === state.modes!.currentModeId);
  const [approvals, setApprovals] = useState<GenerationApprovals>();
  const [customApprovals, setCustomApprovals] = useState(false);
  const [page, setPage] = useState<SettingsPage | null>(null);
  const handleOpenChange = (open: boolean) => {
    setPage(null);
    if (open) void window.studio.getGenerationApprovals().then(setApprovals);
  };
  const changeApprovals = async (next: GenerationApprovals) => {
    let current = approvals!;
    for (const kind of ["nonVideo", "video"] as const)
      if (next[kind] !== current[kind]) current = await window.studio.setGenerationApproval(kind, next[kind]);
    setApprovals(current);
  };
  const approvalLabel = approvals
    ? { ask: copy.autoAllow.ask, allow: copy.autoAllow.allow, custom: copy.autoAllow.custom }[
        generationApprovalMode(approvals, customApprovals)
      ]
    : undefined;

  // Reset in-place subpage if its backing option disappears (e.g. after switching Agent source).
  const activePage: SettingsPage | null =
    page === "model" && effectiveModel
      ? "model"
      : page === "effort" && effortOption && effortLabel
        ? "effort"
        : page === "speed" && speedOption && speedLabel
          ? "speed"
          : page === "mode" && state.modes && mode
            ? "mode"
            : page === "approvals" && approvals
              ? "approvals"
              : null;

  const renderSubpage = (): ReactNode => {
    if (activePage === "model" && effectiveModel) {
      return (
        <>
          <SubpageHeader title={copy.agentModel} onBack={() => setPage(null)} />
          <Menu.RadioGroup
            value={effectiveModel.currentValue}
            onValueChange={id => {
              if (id === effectiveModel.currentValue) return;
              if (modelOption && modelOption.values.some(item => item.value === id))
                void actions.setConfigOption!(modelOption.id, id);
              else void actions.selectSource(state.source, id);
            }}
          >
            {effectiveModel.values.map(item => (
              <Menu.RadioItem
                key={item.value}
                className="openkino-agent-menu-item openkino-agent-menu-wrap-item"
                value={item.value}
                onSelect={keepOpen}
                data-model-id={item.value}
              >
                <span className="openkino-agent-menu-icon-frame">
                  <AgentModelVendorIcon modelId={item.value} modelName={item.name} source={state.source} size={15} />
                </span>
                <span className="openkino-agent-menu-label-text">{item.name}</span>
                <Menu.ItemIndicator className="openkino-agent-menu-dot" />
              </Menu.RadioItem>
            ))}
          </Menu.RadioGroup>
        </>
      );
    }
    if (activePage === "effort" && effortOption) {
      return (
        <>
          <SubpageHeader title={copy.agentEffort} onBack={() => setPage(null)} />
          <Menu.RadioGroup
            value={effortOption.currentValue}
            onValueChange={value => {
              if (value !== effortOption.currentValue) void actions.setConfigOption!(effortOption.id, value);
            }}
          >
            {effortOption.values.map(item => (
              <Menu.RadioItem
                key={item.value}
                className="openkino-agent-menu-item openkino-agent-menu-wrap-item"
                value={item.value}
                onSelect={keepOpen}
                data-effort-id={item.value}
              >
                <span className="openkino-agent-menu-label-text">{item.name}</span>
                <Menu.ItemIndicator className="openkino-agent-menu-dot" />
              </Menu.RadioItem>
            ))}
          </Menu.RadioGroup>
        </>
      );
    }
    if (activePage === "speed" && speedOption) {
      return (
        <>
          <SubpageHeader title={copy.agentSpeed} onBack={() => setPage(null)} />
          <Menu.RadioGroup
            value={speedOption.currentValue}
            onValueChange={value => {
              if (value !== speedOption.currentValue) void actions.setConfigOption!(speedOption.id, value);
            }}
          >
            {speedOption.values.map(item => (
              <Menu.RadioItem
                key={item.value}
                className="openkino-agent-menu-item openkino-agent-menu-wrap-item"
                value={item.value}
                onSelect={keepOpen}
                data-speed-id={item.value}
              >
                <span className="openkino-agent-menu-label-text">{item.name}</span>
                <Menu.ItemIndicator className="openkino-agent-menu-dot" />
              </Menu.RadioItem>
            ))}
          </Menu.RadioGroup>
        </>
      );
    }
    if (activePage === "mode" && state.modes) {
      return (
        <>
          <SubpageHeader title={copy.agentMode} onBack={() => setPage(null)} />
          <Menu.RadioGroup
            value={state.modes.currentModeId}
            onValueChange={id => {
              if (id !== state.modes!.currentModeId) void actions.setMode(id);
            }}
          >
            {state.modes.availableModes.map(item => (
              <Menu.RadioItem
                key={item.id}
                className="openkino-agent-menu-item openkino-agent-menu-wrap-item"
                value={item.id}
                onSelect={keepOpen}
                data-mode-id={item.id}
              >
                <span className="openkino-agent-menu-label-text">{item.name}</span>
                <Menu.ItemIndicator className="openkino-agent-menu-dot" />
              </Menu.RadioItem>
            ))}
          </Menu.RadioGroup>
        </>
      );
    }
    if (activePage === "approvals" && approvals) {
      return (
        <>
          <SubpageHeader title={copy.autoAllow.title} onBack={() => setPage(null)} />
          <GenerationApprovalOptions
            approvals={approvals}
            custom={customApprovals}
            onCustomChange={setCustomApprovals}
            onChange={next => void changeApprovals(next)}
          />
        </>
      );
    }
    return null;
  };

  return (
    <Menu.Root modal={false} onOpenChange={handleOpenChange}>
      <Menu.Trigger asChild>
        <button
          type="button"
          className="openkino-agent-model-trigger"
          data-testid="agent-model-select"
          data-source={state.source}
          data-model={effectiveModel ? effectiveModel.currentValue : state.model}
          data-effort={effortOption?.currentValue}
          data-mode={state.modes?.currentModeId}
          aria-label={copy.agentAndModel}
          title={modelLabel}
        >
          <span className="openkino-agent-source-icon-frame">
            <AgentSourceIcon source={state.source} />
          </span>
          <span className="openkino-agent-model-name">{modelLabel}</span>
          {effortLabel && (
            <span className="openkino-agent-model-effort" data-testid="agent-model-effort">
              {effortLabel}
            </span>
          )}
          <ChevronDown aria-hidden="true" />
        </button>
      </Menu.Trigger>
      <Menu.Portal container={container}>
        {/* Keep the entire picker inside its container via in-place drill-down so it never crosses into the native editor WebContentsView or left media previews. */}
        <Menu.Content
          className="openkino-agent-menu openkino-agent-model-menu"
          data-subpage={activePage ?? undefined}
          side="top"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          collisionBoundary={container ?? undefined}
          onKeyDown={event => {
            if (activePage && (event.key === "ArrowLeft" || event.key === "Backspace")) {
              event.preventDefault();
              setPage(null);
            }
          }}
        >
          {activePage ? (
            renderSubpage()
          ) : (
            <>
              <Menu.Label className="openkino-agent-menu-label">{copy.chooseAgent}</Menu.Label>
              {sourceOptions.map(option => (
                <Menu.Item
                  key={option.source}
                  className="openkino-agent-menu-item"
                  data-source={option.source}
                  onSelect={event => {
                    event.preventDefault();
                    if (option.source !== state.source) void actions.selectSource(option.source, option.models[0]!.id);
                  }}
                >
                  <span className="openkino-agent-menu-icon-frame">
                    <AgentSourceIcon source={option.source} />
                  </span>
                  <span className="openkino-agent-menu-label-text">{copy.agentSources[option.source]}</span>
                  {option.source === state.source && <span className="openkino-agent-menu-dot" data-active="true" />}
                </Menu.Item>
              ))}
              <Menu.Separator className="openkino-agent-menu-separator" />
              <Menu.Label className="openkino-agent-menu-label">{copy.settings}</Menu.Label>
              {effectiveModel && (
                <SettingsEntry
                  label={copy.agentModel}
                  value={modelLabel}
                  valueIcon={
                    <AgentModelVendorIcon
                      modelId={effectiveModel.currentValue}
                      modelName={modelLabel}
                      source={state.source}
                      size={13}
                    />
                  }
                  testId="agent-model-submenu"
                  onOpen={() => setPage("model")}
                />
              )}
              {effortOption && effortLabel && (
                <SettingsEntry
                  label={copy.agentEffort}
                  value={effortLabel}
                  testId="agent-effort-submenu"
                  onOpen={() => setPage("effort")}
                />
              )}
              {speedOption && speedLabel && (
                <SettingsEntry
                  label={copy.agentSpeed}
                  value={speedLabel}
                  testId="agent-speed-submenu"
                  onOpen={() => setPage("speed")}
                />
              )}
              {state.modes && mode && (
                <SettingsEntry
                  label={copy.agentMode}
                  value={mode.name}
                  testId="agent-mode-select"
                  onOpen={() => setPage("mode")}
                />
              )}
              {/* The local agent runs on its CLI's own login; switching it signs every adapter of this agent in again. */}
              {state.source !== "cloud" && actions.signIn && (
                <Menu.Item
                  className="openkino-agent-menu-item"
                  data-testid="agent-menu-switch-account"
                  disabled={state.running}
                  onSelect={() => void actions.signIn!(true).catch(() => undefined)}
                >
                  <span className="openkino-agent-menu-label-text">{copy.switchAccount}</span>
                </Menu.Item>
              )}
              {approvals && approvalLabel && (
                <SettingsEntry
                  label={copy.autoAllow.title}
                  value={approvalLabel}
                  testId="agent-generation-setting"
                  onOpen={() => setPage("approvals")}
                />
              )}
            </>
          )}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

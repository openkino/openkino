// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { HostedParameterFields } from "../apps/desktop/renderer/canvas/HostedParameterFields";
import { DurationInput } from "../apps/desktop/renderer/shared-ui/DurationInput";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("HostedParameterFields", () => {
  it("disables Apply while an audio toggle save is pending and preserves unapplied advanced drafts", async () => {
    const submissions: Array<Record<string, unknown>> = [];
    let releaseFirstSave!: () => void;

    function Harness() {
      const [params, setParams] = useState<Record<string, unknown>>({ generate_audio: true });
      return (
        <HostedParameterFields
          model="openkino/seedance-2.5"
          mode="全能参考"
          fields={[
            { key: "generate_audio", label: "生成音频", type: "boolean" },
            { key: "draft_task_id", label: "草稿任务", type: "text" },
          ]}
          value={params}
          onChange={async next => {
            submissions.push(next);
            if (submissions.length === 1) {
              await new Promise<void>(resolve => {
                releaseFirstSave = resolve;
              });
            }
            setParams(next);
          }}
        />
      );
    }

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(<Harness />);
      });

      const textInput = host.querySelector<HTMLInputElement>('input[type="text"]')!;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setter.call(textInput, "draft-123");
        textInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(textInput.value).toBe("draft-123");

      const offButton = [...host.querySelectorAll<HTMLButtonElement>('button[role="radio"]')][1]!;
      const applyButton = host.querySelector<HTMLButtonElement>("details button")!;
      expect(applyButton.disabled).toBe(false);

      // Start delayed audio toggle save; Apply must immediately disable to block stale merges.
      await act(async () => {
        offButton.click();
      });
      expect(submissions).toEqual([{ generate_audio: false }]);
      expect(applyButton.disabled).toBe(true);

      await act(async () => {
        releaseFirstSave();
      });
      expect(textInput.value).toBe("draft-123");
      expect(applyButton.disabled).toBe(false);

      await act(async () => {
        applyButton.click();
      });
      expect(submissions).toEqual([{ generate_audio: false }, { generate_audio: false, draft_task_id: "draft-123" }]);
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });
});

describe("DurationInput", () => {
  it("flags unsupported numeric values as aria-invalid without calling onChange", async () => {
    const onChange = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(<DurationInput value={5} allowed={[-1, 4, 5, 6, 10]} onChange={onChange} />);
      });
      const input = host.querySelector<HTMLInputElement>("input.duration-number")!;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;

      for (const bad of ["99", "2.5", "-2"]) {
        await act(async () => {
          setter.call(input, bad);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(input.getAttribute("aria-invalid")).toBe("true");
      }
      expect(onChange).not.toHaveBeenCalled();

      await act(async () => {
        setter.call(input, "10");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(input.getAttribute("aria-invalid")).toBe("false");
      expect(onChange).toHaveBeenCalledWith(10);
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });
});

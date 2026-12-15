import { useDesktopCopy } from "../shared-ui/desktop-language";
import { useEffect, useRef, useState } from "react";
import { PlatformCreditsButton } from "./PlatformCreditsButton";
import { PlatformPanel } from "./PlatformPanel";
import { Popover } from "../canvas/ui";
import type { PlatformResult } from "../../../../packages/shared/ipc/platform";

export function PlatformAccountDropdown({
  projectId,
  onOpenCredits,
}: {
  projectId: string;
  onOpenCredits?: () => void;
}) {
  const copy = useDesktopCopy();
  const [open, setOpen] = useState(false);
  const [account, setAccount] = useState<PlatformResult>();
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => setOpen(false), [projectId]);
  useEffect(() => {
    if (!open) return;
    return window.studio.onAgentEscape?.(() => {
      setOpen(false);
    });
  }, [open]);
  return (
    <div
      ref={host}
      className="platform-credits-anchor"
      onPointerDown={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
    >
      <PlatformCreditsButton
        account={account}
        onAccount={setAccount}
        expanded={open}
        onClick={event => {
          event.currentTarget.focus();
          setOpen(value => !value);
        }}
      />
      {open && (
        <Popover
          label={copy.accountAndCredits}
          role="dialog"
          className="platform-account-dropdown"
          onClose={() => setOpen(false)}
        >
          <PlatformPanel
            projectId={projectId}
            embedded
            initialAccount={account}
            onAccount={setAccount}
            onOpenCredits={onOpenCredits}
            onClose={() => setOpen(false)}
          />
        </Popover>
      )}
    </div>
  );
}

/** Work restarts the full idle period; requests count through completion. */
export function headlessIdleDeadline(idleMs: number, startedAt = Date.now()) {
  let idleSince = startedAt;
  return (now: number, busy: boolean, lastRequestAt: number) => {
    if (busy) idleSince = now;
    idleSince = Math.max(idleSince, lastRequestAt);
    return now - idleSince >= idleMs;
  };
}

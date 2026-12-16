/**
 * Decides whether a finished Agent generation may fill its canvas node.
 * Bindings live in memory, so a session missing after a restart was not revoked:
 * only a session seen in this run can have lost its authority.
 */
export class AgentResultAuthority {
  private readonly seenThisRun = new Set<string>();

  noteSession(sessionId: string) {
    this.seenThisRun.add(sessionId);
  }

  canApply(sessionId: string, validators: Iterable<() => boolean> = []) {
    if (!this.seenThisRun.has(sessionId)) return true;
    for (const valid of validators) if (valid()) return true;
    return false;
  }
}

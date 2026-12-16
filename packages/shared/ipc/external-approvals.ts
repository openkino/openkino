/**
 * Whether Agents outside OpenKino (desktop-control MCP) may answer the approval cards a built-in Agent turn waits on.
 * All off by default; a paid card is approved only when its full quote is within `maxCreditsPerCard`.
 */
export interface ExternalApprovalPolicy {
  /** Cards that spend nothing: edit/delete permissions, connector calls, local agent tool permissions. */
  nonPaid: boolean;
  /** Cards that may spend credits (generation payment cards). */
  paid: boolean;
  /** Highest quoted credits a single paid card may cost for an outside Agent to approve it. */
  maxCreditsPerCard: number;
}

/** What the renderer may know about the turn webhook: never the URL itself, which can carry a token. */
export interface TurnWebhookStatus {
  enabled: boolean;
  configured: boolean;
}

/** `url: ""` clears the stored URL; an omitted field keeps its value. */
export interface TurnWebhookInput {
  enabled?: boolean;
  url?: string;
}

import { z } from "zod";
import { byokService } from "../../../../packages/shared/ipc/byok";
import { ByokMediaClient } from "./byok-client";
import { byokFetch, redactSecrets } from "./byok-door";

const quoteSchema = z.object({
  credits: z.number().nonnegative(),
  breakdown: z.object({
    unit_credits: z.number(),
    quantity: z.number(),
    input_seconds: z.number(),
    input_billing: z.enum(["input", "max_output_input"]),
    reference_count: z.number(),
    reference_credits: z.number(),
    markup_bps: z.number(),
    internal_units: z.number(),
  }),
});

export type OpenkinoQuote = z.infer<typeof quoteSchema>;
export type QuoteGeneration = (
  model: string,
  input: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<OpenkinoQuote>;

/** Main-process only. Binary references use the same upload stage as generation,
 * keeping quote JSON within the gateway body limit. No job or credits are reserved. */
export async function requestOpenkinoQuote(
  sessionToken: string,
  body: Record<string, unknown>,
  signal: AbortSignal,
  options: { fetchImpl?: typeof fetch; activeSecrets?: Iterable<string> } = {},
): Promise<OpenkinoQuote> {
  const fetchImpl = options.fetchImpl ?? (await electronFetch());
  const secrets = [sessionToken, ...(options.activeSecrets ?? [])];
  const client = new ByokMediaClient('openkino', sessionToken, undefined, {fetchImpl, activeSecrets:secrets});
  const payload = await client.stagePayloadMedia(body, signal);
  const response = await byokFetch({
    service: "openkino",
    url: `${byokService("openkino").defaultBaseUrl.replace(/\/$/, "")}/quotes`,
    apiKey: sessionToken,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    fetchImpl,
    activeSecrets: secrets,
  });
  const raw = await response.text();
  if (!response.ok)
    throw new Error(
      redactSecrets(`Quote HTTP ${response.status}: ${raw}`, secrets),
    );
  return quoteSchema.parse(JSON.parse(raw));
}

async function electronFetch(): Promise<typeof fetch> {
  const { net } = await import("electron");
  return (url, init) =>
    net.fetch(url as string, init as Parameters<typeof net.fetch>[1]);
}

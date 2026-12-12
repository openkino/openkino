import { z } from "zod";
import { byokService } from "../../../../packages/shared/ipc/byok";
import { byokFetch, redactSecrets } from "./byok-door";

const quoteSchema = z.object({
  credits: z.number().int().nonnegative(),
  retail_micro_usd: z.number().int().nonnegative(),
  resolved: z.record(z.string(), z.unknown()),
});

export type OpenkinoQuote = z.infer<typeof quoteSchema>;
export type QuoteGeneration = (
  model: string,
  input: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<OpenkinoQuote>;

/** Main-process only. The gateway receives the generation body, including any
 * inline references; quoting never creates a job or reserves credits. */
export async function requestOpenkinoQuote(
  sessionToken: string,
  body: Record<string, unknown>,
  signal: AbortSignal,
  options: { fetchImpl?: typeof fetch; activeSecrets?: Iterable<string> } = {},
): Promise<OpenkinoQuote> {
  const fetchImpl = options.fetchImpl ?? (await electronFetch());
  const secrets = [sessionToken, ...(options.activeSecrets ?? [])];
  const response = await byokFetch({
    service: "openkino",
    url: `${byokService("openkino").defaultBaseUrl.replace(/\/$/, "")}/quotes`,
    apiKey: sessionToken,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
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

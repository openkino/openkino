// POST /v1/quotes, router.ts quoteTotals and the /quotes response.
export const gatewayQuote = {
  credits: 12.3,
  breakdown: {
    unit_credits: 1.23,
    quantity: 10,
    input_seconds: 0,
    input_billing: "input",
    reference_count: 0,
    reference_credits: 0,
    markup_bps: 10_000,
    internal_units: 123,
  },
} as const;

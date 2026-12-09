/** Only explicit platform errors known to precede any paid provider handoff. */
export const platformNotSubmittedErrors = new Set([
  'invalid_generation', 'invalid_references', 'quote_confirmation_required',
  'generation_disabled', 'refund_balance_due', 'generation_restricted',
  'content_blocked', 'content_review_required', 'reference_missing_or_expired',
  'model_unavailable', 'account_concurrency_limit', 'account_test_budget_limit',
  'reservation_rejected', 'client_update_required', 'unauthorized',
  'parameter_pricing_pending', 'invalid_parameters', 'generation_daily_budget_limit',
  'supplier_budget_exhausted', 'insufficient_credits', 'reference_identity_mismatch',
]);

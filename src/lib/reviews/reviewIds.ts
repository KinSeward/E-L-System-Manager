// Custom IDs for the token log and build log review buttons and modals. The format is `<action>:<keyId>`, where keyId
// is the TokenLog/BuildLog row's uuid. Both the senders and the interaction handlers use these helpers, so the format
// lives in one place.

export const REVIEW_ACTIONS = [
  'tokenlog-accept',
  'tokenlog-deny',
  'tokenlog-deny-reason',
  'tokenlog-thread',
  'tokenlog-amount',
  'tokenlog-amount-set',
  'buildlog-accept',
  'buildlog-deny',
  'buildlog-deny-reason',
  'buildlog-thread',
  'buildlog-amount',
  'buildlog-amount-set',
] as const;

export type ReviewAction = (typeof REVIEW_ACTIONS)[number];

export function reviewId(action: ReviewAction, keyId: string): string {
  const customId = `${action}:${keyId}`;
  if (customId.length > 100) throw new Error(`Custom ID too long: ${customId}`);
  return customId;
}

/** Returns the keyId if customId was built by reviewId(action, …), otherwise null. */
export function parseReviewId(customId: string, action: ReviewAction): string | null {
  const prefix = `${action}:`;
  if (!customId.startsWith(prefix)) return null;
  const keyId = customId.slice(prefix.length);
  return keyId.length > 0 ? keyId : null;
}

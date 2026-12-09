// This link only activates the app. Credentials continue through device polling.
export const platformReturnLink = 'popshot://auth/complete';
export function isPlatformReturnLink(value: unknown): boolean {
  return value === 'openkino://auth/complete' || value === platformReturnLink;
}

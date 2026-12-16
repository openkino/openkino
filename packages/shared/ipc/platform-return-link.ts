// This link only activates the app. Credentials continue through device polling.
export const platformReturnLink = "openkino://auth/complete";
export function isPlatformReturnLink(value: unknown): boolean {
  return value === platformReturnLink;
}

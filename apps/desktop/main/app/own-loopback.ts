/** Origins of the app's own loopback servers. The built-in browser never reaches them (app-browser-policy `request`). */
export const ownLoopbackOrigins = new Set<string>();
export const ownLoopback = (origin: string) => {
  ownLoopbackOrigins.add(new URL(origin).origin);
};

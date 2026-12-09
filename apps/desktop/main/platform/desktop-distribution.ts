import path from "node:path";
import brand from "../../../../packages/shared/brand.json";

export function desktopDistribution(metadata: unknown) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    throw new Error("Invalid desktop package metadata");
  }
  const marker = (metadata as Record<string, unknown>).canvasStudioDistribution;
  if (marker !== undefined && marker !== "openkino" && marker !== "previs") {
    throw new Error("Unsupported OpenKino distribution");
  }
  const staging = false;
  const openkino = marker === "openkino" || marker === undefined;
  const independent = marker === "previs" || openkino;
  const acceptanceId = (metadata as Record<string, unknown>).canvasStudioAcceptanceId;
  if (
    acceptanceId !== undefined &&
    (typeof acceptanceId !== "string" ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(acceptanceId))
  ) {
    throw new Error("Invalid acceptance distribution identity");
  }
  const linkScheme = (metadata as Record<string, unknown>).canvasStudioLinkScheme;
  if (
    linkScheme !== undefined &&
    (acceptanceId === undefined ||
      typeof linkScheme !== "string" ||
      !new RegExp(`^${brand.protocolScheme}-[a-z0-9]{1,40}$`).test(linkScheme))
  ) {
    throw new Error("Invalid test link scheme");
  }
  return {
    independent,
    staging,
    openkino: openkino,
    registerProtocolClient: acceptanceId === undefined,
    linkScheme: typeof linkScheme === "string" ? linkScheme : brand.protocolScheme,
    appName: brand.displayName,
    credentialIdentity: acceptanceId ? `OpenKino Acceptance ${acceptanceId}` : "OpenKino",
    dataDirectoryName: acceptanceId ? `OpenKino Acceptance ${acceptanceId}` : "OpenKino",
  };
}

export function desktopDataRoot(
  distribution: ReturnType<typeof desktopDistribution>,
  appData: string,
  explicitDataDirectory?: string,
) {
  return explicitDataDirectory
    ? path.resolve(explicitDataDirectory)
    : path.join(appData, distribution.dataDirectoryName);
}

export function windowAppName(appName: string, execPath: string, packaged: boolean) {
  if (!packaged) return appName;
  const bundle = /([^/]+)\.app\/Contents\/MacOS\/[^/]+$/.exec(execPath)?.[1];
  return bundle && bundle !== appName && bundle.startsWith(appName) && bundle.length <= 60 ? bundle : appName;
}

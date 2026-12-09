import {
  isNativeBuildInfo,
  isTimestamp,
  type NativeBuildInfo,
  type RuntimeInfo,
} from "../../../../packages/shared/ipc/runtime-info";

// Replaced by esbuild at compilation, not read from the live checkout at launch.
declare const __STUDIO_NATIVE_BUILD__: unknown;

const embeddedBuild =
  typeof __STUDIO_NATIVE_BUILD__ === "undefined"
    ? null
    : __STUDIO_NATIVE_BUILD__;

export function createRuntimeInfo(
  options: {
    appVersion: string;
    isPackaged: boolean;
    usesCustomDataDirectory: boolean;
    usesDevServer: boolean;
    startedAt: string;
  },
  build: unknown = embeddedBuild,
): RuntimeInfo {
  if (!isTimestamp(options.startedAt))
    throw new Error("Invalid native process start timestamp");
  const safeBuild: NativeBuildInfo | null = isNativeBuildInfo(build)
    ? {
        version: build.version,
        revision: build.revision,
        dirty: build.dirty,
        builtAt: build.builtAt,
      }
    : null;
  return {
    appVersion: options.appVersion,
    build: safeBuild,
    mode: options.isPackaged ? "packaged" : "development",
    dataDirectory: options.usesCustomDataDirectory ? "custom" : "default",
    renderer: options.usesDevServer ? "development-server" : "bundled",
    startedAt: options.startedAt,
  };
}

// Keep test caches inside this checkout, including worktrees whose node_modules
// is a shared symlink. A CJS config also avoids Vite's node_modules/.vite-temp.
module.exports = {
  cacheDir: '.local-data/vitest-root',
  // Test Studio components with the same alias and React instance as its Vite build.
  resolve: {
    alias: { '@': require('node:path').resolve('packages/film/studio/ui/src') },
    dedupe: ['react', 'react-dom'],
  },
  // Third-party sources in release/ are not part of this project's test suite.
  // Process-heavy local suites need more than Vitest's default 5 seconds.
  test: {
    include: ['tests/**/*.test.{ts,tsx,js}'],
    testTimeout: 15_000,
    // Media integration files also start native hosts, ffmpeg and query workers.
    // Bound files in flight rather than extending timeouts under oversubscription.
    maxWorkers: 2,
    env: {
      OPENKINO_NATIVE_FONT_HOME: require('node:path').resolve('.local-data/pop-font-home'),
      // pnpm test runs scripts/prepare/prepare-test-media.mjs first, so local
      // runs and CI use the same pinned ffmpeg/ffprobe binaries.
      OPENKINO_MEDIA_BIN: process.env.OPENKINO_MEDIA_BIN || require('node:path').resolve('.local-data/test-media/bin'),
    },
  },
};

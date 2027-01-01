import { defineConfig } from 'vite';

// https://vitejs.dev/config
export default defineConfig({
  plugins: [
    {
      name: 'keep-electron-open-after-official-publish',
      configResolved(config) {
        // Forge enables watching in development. Standalone builds remain bounded.
        if (config.build.watch) {
          const existing = config.build.watch.exclude ?? [];
          config.build.watch.exclude = [
            ...(Array.isArray(existing) ? existing : [existing]),
            '**/officialCatalogue.json',
            '**/officialCatalogue.json.*',
          ];
        }
      },
    },
  ],
});

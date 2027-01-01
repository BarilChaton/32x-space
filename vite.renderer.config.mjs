import { defineConfig } from 'vite';

// https://vitejs.dev/config
export default defineConfig({
  plugins: [
    {
      name: 'keep-editor-open-after-official-publish',
      handleHotUpdate({ file }) {
        // Reload only when the author is ready; publishing must not discard a draft.
        if (
          file
            .replaceAll('\\', '/')
            .endsWith('/src/game/assets/officialCatalogue.json')
        )
          return [];
      },
    },
  ],
});

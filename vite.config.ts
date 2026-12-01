import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// Ship the bundled dependencies' licenses (three.js, three-mesh-bvh) next to the game as /licenses.md.
// Two pages: chapter one at / and chapter two at /chapter2/.
export default defineConfig({
  build: {
    license: { fileName: 'licenses.md' },
    rollupOptions: { input: { main: resolve(import.meta.dirname, 'index.html'), chapter2: resolve(import.meta.dirname, 'chapter2/index.html') } },
  },
});

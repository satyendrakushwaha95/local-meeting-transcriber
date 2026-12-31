import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'src',
  base: './',
  plugins: [react()],
  build: { outDir: '../dist/web', emptyOutDir: true, license: true, modulePreload: false, chunkSizeWarningLimit: 1500, rolldownOptions: { input: ['src/ui/index.html', 'src/convert/index.html'] } },
});

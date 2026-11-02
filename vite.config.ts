import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  // The desktop app loads dist/index.html straight from disk, so asset paths must be relative.
  base: mode === 'desktop' ? './' : '/',
}));

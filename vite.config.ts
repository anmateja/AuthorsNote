import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { thirdPartyLicences } from './build/licences';

export default defineConfig(({ mode }) => ({
  plugins: [react(), thirdPartyLicences({ desktop: mode === 'desktop' })],
  // The desktop app loads dist/index.html straight from disk, so asset paths must be relative.
  base: mode === 'desktop' ? './' : '/',
}));

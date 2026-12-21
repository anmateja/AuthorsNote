import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { thirdPartyLicences } from './build/licences';

export default defineConfig(({ mode }) => ({
  plugins: [react(), thirdPartyLicences({ desktop: mode === 'desktop' })],
  // The desktop app loads dist/index.html straight from disk, so asset paths must be relative.
  // The site build (see .github/workflows/pages.yml) serves the app from a sub-folder of the
  // GitHub Pages site and sets AN_BASE to say where.
  base: mode === 'desktop' ? './' : (process.env.AN_BASE ?? '/'),
}));

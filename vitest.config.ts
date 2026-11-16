import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    // Most tests need a DOM; those for the Electron file code ask for Node themselves.
    environment: 'jsdom',
    setupFiles: ['test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'test/**/*.test.{ts,mjs}', 'build/**/*.test.ts'],
    restoreMocks: true,
    // Node 25's built-in localStorage would otherwise hide the simulated browser's.
    execArgv: ['--no-experimental-webstorage'],
  },
});

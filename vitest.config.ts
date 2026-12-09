import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    // Most tests need a DOM; those for the Electron file code ask for Node themselves.
    environment: 'jsdom',
    setupFiles: ['test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'test/**/*.test.{ts,mjs}', 'build/**/*.test.ts'],
    benchmark: { include: ['test/bench/**/*.bench.ts'] },
    restoreMocks: true,
    // Only an upper limit. These tests load real editors, which is slow on a busy machine.
    testTimeout: 30_000,
    // Node's built-in localStorage would otherwise hide the simulated browser's. Still needed on Node 26.
    execArgv: ['--no-experimental-webstorage'],
  },
});

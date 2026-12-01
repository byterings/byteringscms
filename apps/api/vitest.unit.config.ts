import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['test/plugin-integrity.test.ts', 'test/plugin-runtime.test.ts'],
    environment: 'node',
    setupFiles: ['./test/setup-env.ts'],
    fileParallelism: false,
  },
});

import { defineConfig } from 'tsup';

// The extension has no runtime dependencies: teloce-py itself does the heavy
// lifting (python/check.py runs its compiler), so the bundle is just our code.
export default defineConfig({
  entry: ['src/extension.ts'],
  format: ['cjs'],
  platform: 'node',
  target: 'node18',
  external: ['vscode'],
  sourcemap: true,
  clean: true,
  minify: false,
});

import { defineConfig } from 'vite-plus';

export default defineConfig({
  test: {
    globals: true,
  },
  fmt: {
    singleQuote: true,
    ignorePatterns: ['**/*.md', '**/*.yml', '**/*.json', 'bun.lock', 'dist'],
  },
  lint: {
    jsPlugins: [{ name: 'vite-plus', specifier: 'vite-plus/oxlint-plugin' }],
    rules: { 'vite-plus/prefer-vite-plus-imports': 'error' },
    options: { typeAware: true, typeCheck: true },
  },
});

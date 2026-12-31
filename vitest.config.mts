import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { projects: [
  { test: { name: 'unit', include: ['tests/unit/**/*.test.ts'] } },
  { test: { name: 'app', include: ['tests/app/**/*.test.ts'], testTimeout: 180_000, hookTimeout: 60_000 } },
  { test: { name: 'endurance', include: ['tests/endurance/**/*.test.ts'], hookTimeout: 60_000 } },
  { test: { name: 'installer', include: ['tests/installer/**/*.test.ts'], testTimeout: 300_000, hookTimeout: 60_000 } },
] } });

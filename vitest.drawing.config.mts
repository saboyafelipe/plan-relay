// The drawing test alone (hosts/claude-mod/preview/src/drawing.test.ts): `npm run test:drawing`, a step of its own in CI,
// apart from `npm test` so the suite and the coverage run do not draw every screen again.
import { defineConfig } from 'vitest/config';
import base, { DRAWING_TEST } from './vitest.config.mts';

export default defineConfig({
  ...base,
  test: { ...base.test, include: [DRAWING_TEST], exclude: [], coverage: { enabled: false } },
});

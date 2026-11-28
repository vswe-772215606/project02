import { defineConfig } from 'vitest/config';
import { resolve } from 'path';

export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src/renderer'),
    },
  },
  test: {
    environment: 'node',
    // src/main is included so the updater's pure modules (the state machine and
    // the Uzbek prompt composition) are covered. Only modules with no electron,
    // electron-updater or Prisma imports are testable this way — everything
    // impure lives in `updater-service.ts`, which has no test file.
    // The order and mobile apps have no test runner of their own, so their pure
    // modules (bill summary, session-loss rule) are run from here.
    include: [
      'src/renderer/**/*.test.ts',
      'gallery/**/*.test.ts',
      'src/main/**/*.test.ts',
      '../order/src/renderer/lib/**/*.test.ts',
      '../mobile/src/lib/**/*.test.ts',
      '../mobile/src/api/**/*.test.ts',
    ],
    passWithNoTests: false,
  },
});

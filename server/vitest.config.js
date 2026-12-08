import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
    // Shared attendance_test database — avoid parallel reset/create races
    fileParallelism: false,
  },
});

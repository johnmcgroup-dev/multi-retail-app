import react from '@vitejs/plugin-react';
export default {
  plugins: [react()],
  test: { environment: 'node', setupFiles: ['./tests/setup.js'], include: ['tests/**/*.test.js'], testTimeout: 60000, hookTimeout: 60000 },
};

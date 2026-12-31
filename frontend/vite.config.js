import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  define: { __BUILT__: Date.now() },  // when this website was made
  plugins: [react()],
  optimizeDeps: {
    include: ['recharts'],
  },
  server: {
    port: 5173,
    open: true,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});

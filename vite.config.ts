import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({ plugins: [react()], test: { include: ['tests/**/*.test.ts'], testTimeout: 20000 } } as any);

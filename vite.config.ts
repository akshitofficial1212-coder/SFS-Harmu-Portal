import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');

  // Normalize URL to prevent "Invalid path" or double /rest/v1 errors
  const rawUrl = env.VITE_SUPABASE_URL || env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || 'https://puqzqyuftjzoxiiribxc.supabase.co';
  const cleanUrl = rawUrl.trim().replace(/^['"`]+|['"`]+$/g, '').replace(/\/rest(?:\/v1)?\/?$/i, '').replace(/\/+$/, '');
  const rawKey = env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || 'sb_publishable_-5MbTDGxappOBF8hFSrWOA_nuiYfIrlb';
  const cleanKey = rawKey.trim().replace(/^['"`]+|['"`]+$/g, '');

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(cleanUrl),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(cleanKey),
    },
    server: {
      hmr: false,
    },
  };
});

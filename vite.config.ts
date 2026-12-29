import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

function resolveBuildMetadata() {
  let appVersion = '2.2.0';
  try {
    const pkgPath = path.resolve(import.meta.dirname, './package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    if (typeof pkg.version === 'string' && pkg.version.trim().length > 0) {
      appVersion = pkg.version.trim();
    }
  } catch {
    // Keep fallback version when package.json cannot be read.
  }

  const envSha = process.env.GITHUB_SHA?.trim();
  let commitSha = envSha ? envSha.slice(0, 7) : '';
  if (!commitSha) {
    try {
      commitSha = execSync('git rev-parse --short=7 HEAD', {
        cwd: import.meta.dirname,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
        .toString()
        .trim();
    } catch {
      commitSha = 'dev';
    }
  }

  return {
    appVersion,
    commitSha: commitSha || 'dev',
    buildTime: new Date().toISOString(),
  };
}

export function normalizeBasePath(rawBasePath: string | undefined): string {
  const trimmed = rawBasePath?.trim();
  if (!trimmed || trimmed === '/') {
    return '/';
  }
  const withLeadingSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeadingSlash.endsWith('/') ? withLeadingSlash : `${withLeadingSlash}/`;
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const base = normalizeBasePath(env.VITE_BASE_PATH);
  const { appVersion, commitSha, buildTime } = resolveBuildMetadata();

  return {
    base,
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
      __APP_COMMIT_SHA__: JSON.stringify(commitSha),
      __APP_BUILD_TIME__: JSON.stringify(buildTime),
    },
    plugins: [tailwindcss(), react()],
    server: {
      host: true,
      allowedHosts: true,
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
      },
    },
    build: {
      sourcemap: false,
      target: 'es2022',
      rolldownOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) {
              return undefined;
            }
            if (id.includes('@supabase')) {
              return 'vendor-supabase';
            }
            if (id.includes('zod') || id.includes('react-hook-form') || id.includes('@hookform')) {
              return 'vendor-forms';
            }
            if (id.includes('@tanstack')) {
              return 'vendor-query';
            }
            if (id.includes('lucide-react')) {
              return 'vendor-icons';
            }
            if (id.includes('react-router') || id.includes('react-dom') || id.includes('react')) {
              return 'vendor-react';
            }
            return undefined;
          },
        },
      },
    },
  };
});

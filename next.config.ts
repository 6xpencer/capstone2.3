import type { NextConfig } from "next";

const devWatchIgnored = [
  "**/.git/**",
  "**/.next/**",
  "**/node_modules/**",
  "**/vendor/**",
  "**/mcp-servers/**",
  "**/backups/**",
  "**/uploads/**",
  "**/out/**",
  "**/HTML/**",
  "**/temp_capstone1.5/**",
];

function normalizeBackendOrigin(value: string | undefined) {
  const raw = String(value || "").trim();
  if (!raw) return "http://127.0.0.1";

  try {
    const parsed = new URL(raw);
    return parsed.origin;
  } catch {
    return "http://127.0.0.1";
  }
}

const nextConfig: NextConfig = {
  images: { unoptimized: true },
  reactCompiler: true,
  reactStrictMode: true,
  turbopack: {},
  async rewrites() {
    const backendOrigin = normalizeBackendOrigin(process.env.BACKEND_ORIGIN);

    return [
      {
        source: "/api/:path*",
        destination: `${backendOrigin}/capstone1/api/:path*`,
      },
      {
        source: "/capstone1/api/:path*",
        destination: `${backendOrigin}/capstone1/api/:path*`,
      },
      {
        source: "/capstone1/uploads/:path*",
        destination: `${backendOrigin}/capstone1/uploads/:path*`,
      },
    ];
  },
  onDemandEntries: {
    // Limit pages kept in memory to prevent "Array buffer allocation failed" errors
    // with React Compiler + StrictMode enabled.
    maxInactiveAge: 5 * 60_000,
    pagesBufferLength: 4,
  },
  webpack: (config, { dev }) => {
    if (dev) {
      config.watchOptions = {
        ...(config.watchOptions || {}),
        ignored: devWatchIgnored,
      };
      // Reduce in-memory cache size during dev to prevent memory exhaustion
      if (config.cache && typeof config.cache === 'object' && config.cache.type === 'filesystem') {
        config.cache.maxMemoryGenerations = 2;
      }
    }
    return config;
  },
};

export default nextConfig;

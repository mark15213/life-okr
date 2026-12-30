import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Limit worker memory on small self-hosted instances.
  ...(process.env.HUSTLE_LOW_MEMORY_BUILD === '1' ? { experimental: { cpus: 1 } } : {}),
};

export default nextConfig;

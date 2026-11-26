import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    // Keeps book cover thumbnails completely free without hitting Vercel image quotas
    unoptimized: true,
  },
};

export default nextConfig;
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    // Keeps book cover thumbnails completely free without hitting Vercel image quotas
    unoptimized: true,
  },
  poweredByHeader: false,
  compress: true,
  compiler: {
    // Drop console.log noise from production bundles (warnings and errors stay)
    removeConsole:
      process.env.NODE_ENV === "production"
        ? { exclude: ["error", "warn"] }
        : false,
  },
  async headers() {
    return [
      {
        // The app-cache worker must always be re-checked so updates reach everyone
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        // Proves to Android that the installed app owns this site, so it opens full screen with no address bar
        source: "/.well-known/assetlinks.json",
        headers: [
          { key: "Content-Type", value: "application/json" },
          { key: "Cache-Control", value: "public, max-age=3600" },
          { key: "Access-Control-Allow-Origin", value: "*" },
        ],
      },
      {
        // The URL carries the pdf.js version (?v=...), so this 1.2 MB file is safe to cache for a year
        source: "/pdf.:file(worker|renderer).min.mjs",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
    ];
  },
};

export default nextConfig;

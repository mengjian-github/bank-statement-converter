import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "export",
  // The platform stamps the build with SHIPSITE_VERSION_ID; expose it to the
  // client so the shipsite-version meta tag and the events kit carry the real
  // version id for attribution (never hardcoded, never inferred).
  env: {
    NEXT_PUBLIC_SHIPSITE_VERSION_ID:
      process.env.NEXT_PUBLIC_SHIPSITE_VERSION_ID ??
      process.env.SHIPSITE_VERSION_ID ??
      "",
  },
  distDir: "dist",
  // Route contracts and canonical URLs are normalized to a trailing slash by
  // the engine, so the exported file layout has to match them exactly.
  trailingSlash: true,
  turbopack: {
    root: process.cwd(),
  },
  experimental: {
    cpus: 2,
  },
  images: {
    unoptimized: true,
  },
};

export default nextConfig;

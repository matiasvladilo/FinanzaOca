import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The Next overlay otherwise covers the mobile area switcher in the staging preview.
  ...(process.env.GESTION_LOCALES_STAGING_RELAY === '1' ? { devIndicators: false } : {}),
};

export default nextConfig;

import type { NextConfig } from "next";

const emulatorPreview = process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_NEXNOTE_EMULATORS === "true";

const nextConfig: NextConfig = {
  allowedDevOrigins: process.env.REPLIT_DEV_DOMAIN ? [process.env.REPLIT_DEV_DOMAIN] : undefined,
  distDir: emulatorPreview ? ".next/nexnote-emulator" : ".next",
  devIndicators: emulatorPreview ? false : undefined,
  turbopack: { root: process.cwd() },
};

export default nextConfig;

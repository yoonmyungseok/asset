import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["better-sqlite3", "@prisma/adapter-better-sqlite3"],
  allowedDevOrigins: [
    "100.88.176.88",
    "100.107.132.35",
    "192.168.219.130",
    "192.168.0.38",
  ],
};

export default nextConfig;

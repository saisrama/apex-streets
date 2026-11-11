import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  transpilePackages: ["@apex/engine", "@apex/shared", "@apex/osm"],
  outputFileTracingRoot: path.join(import.meta.dirname, "../../"),
  turbopack: { root: path.join(import.meta.dirname, "../../") },
};

export default nextConfig;

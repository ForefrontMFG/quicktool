import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The badge would sit on top of the Fusion panel. Errors still show.
  devIndicators: false,
  // No AGENTS.md written into your copy.
  agentRules: false,
  experimental: {
    // Next 16.5 adds a block to AGENTS.md telling coding agents to follow the
    // upgrade steps its CLI prints. Off: upgrade when you choose to.
    agentUpgrade: false,
  },
};

export default nextConfig;

import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The sample fixtures are read from disk at request time; make sure serverless
  // bundles (e.g. Vercel) include them.
  outputFileTracingIncludes: { "/": ["./fixtures/supplied/**"] },
  poweredByHeader: false,
  // Don't let `next dev` write AGENTS.md into this repo: the project-level AGENTS.md is the
  // agreed entry point for agents.
  agentRules: false,
  experimental: { agentUpgrade: false },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
};

export default nextConfig;

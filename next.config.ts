import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // A stray package-lock.json higher up the disk must not become the workspace root.
  turbopack: { root: process.cwd() },
  // Never leak a referrer to other sites or let the dashboard be framed.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          // same-origin, not no-referrer: no-referrer makes browsers send "Origin: null" on form posts, which breaks
          // the OAuth Allow form's same-origin check. Other sites still get no referrer.
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
    ];
  },
};

export default nextConfig;

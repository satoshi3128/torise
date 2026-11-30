import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // cacheComponents / partialPrefetching（create-next-app の既定）は無効にする:
  // Cloudflare Workers (OpenNext) 上では "Next.js cannot guarantee that Cache Components will run as expected
  // due to the current runtime's implementation of setTimeout()" の警告が出て、リクエストがハングし 500 になるため。
  // チャット UI は動的レンダリングが中心なので影響はない。OpenNext が対応したら再度有効化を検討する。
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

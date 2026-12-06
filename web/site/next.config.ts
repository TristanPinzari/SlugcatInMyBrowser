import type { NextConfig } from "next";

// GitHub Pages serves a project site under /<repo-name>/. The deploy workflow
// sets PAGES_BASE_PATH (e.g. "/SlugcatInMyWebsite"); locally it is empty, so
// `npm run dev` keeps working at http://localhost:3000/.
const basePath = process.env.PAGES_BASE_PATH ?? "";

const nextConfig: NextConfig = {
  // Plain static files (out/) that GitHub Pages can host. The page runs
  // entirely in the browser, so nothing needs a server. (cacheComponents and
  // partialPrefetching are not supported with static export.)
  output: "export",
  basePath,
  // Exposed to client code for URLs Next.js does not rewrite itself, like
  // the .NET runtime and atlas files fetched at runtime (see slugcat/paths.ts).
  env: { NEXT_PUBLIC_BASE_PATH: basePath },
};

export default nextConfig;

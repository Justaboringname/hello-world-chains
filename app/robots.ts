import type { MetadataRoute } from "next";

// Nothing in the prompt chain tool is for search engines.
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", disallow: "/" } };
}

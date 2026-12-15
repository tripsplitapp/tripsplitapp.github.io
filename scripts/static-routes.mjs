// GitHub Pages answers unknown paths with 404.html and an HTTP 404 status, which
// search engines won't index. Give each public page its own index.html copy so
// it is served with a 200 and its own canonical URL. Keep in sync with public/sitemap.xml.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const SITE = "https://trackmybuck.com";
const routes = {
  join: "Join a Trip",
  stays: "Find Stays",
  pricing: "Plans & Pricing",
  contact: "Contact & Support",
  terms: "Terms of Service",
  privacy: "Privacy Policy",
};

const html = readFileSync("dist/index.html", "utf8");
for (const [route, title] of Object.entries(routes)) {
  const url = `${SITE}/${route}/`;
  const page = html
    .replace(/<title>[^<]*<\/title>/, `<title>${title} | Track My Buck</title>`)
    .replace(/(<link rel="canonical" href=")[^"]*"/, `$1${url}"`)
    .replace(/(<meta property="og:url" content=")[^"]*"/, `$1${url}"`);
  mkdirSync(`dist/${route}`, { recursive: true });
  writeFileSync(`dist/${route}/index.html`, page);
}
console.log(`Wrote ${Object.keys(routes).length} static route pages.`);

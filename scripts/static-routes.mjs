// GitHub Pages answers unknown paths with 404.html and an HTTP 404 status, which
// search engines won't index. Give each public page its own index.html copy so
// it is served with a 200 and its own canonical URL. Keep in sync with public/sitemap.xml.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const SITE = "https://trackmybuck.com";
// Pages that set their own title in the app (usePageMeta) get the same title and description here.
const routes = {
  "split-calculator": ["Bill Split Calculator with Tip & Tax | Track My Buck", "Free bill split calculator. Split a restaurant bill evenly or by what each person ordered, with tax and tip shared fairly. No sign-up."],
  "trip-cost-calculator": ["Group Trip Cost Calculator: Cost Per Person | Track My Buck", "Free group trip cost calculator. Add lodging, gas or flights, food and activities to see what the trip costs each person. No sign-up."],
  faq: ["FAQ: How TripSplit Works | Track My Buck", "Answers about TripSplit: is it free, how friends join, ways to split expenses, how Venmo, Cash App, PayPal and Zelle payments work, and privacy."],
  join: "Join a Trip",
  stays: "Find Stays",
  pricing: "Plans & Pricing",
  contact: "Contact & Support",
  terms: "Terms of Service",
  privacy: "Privacy Policy",
};

const html = readFileSync("dist/index.html", "utf8");
const escape = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
for (const [route, value] of Object.entries(routes)) {
  const [title, description] = Array.isArray(value) ? value : [`${value} | Track My Buck`, null];
  const url = `${SITE}/${route}/`;
  let page = html
    .replace(/<title>[^<]*<\/title>/, `<title>${escape(title)}</title>`)
    .replace(/(<link rel="canonical" href=")[^"]*"/, `$1${url}"`)
    .replace(/(<meta property="og:url" content=")[^"]*"/, `$1${url}"`);
  if (description) {
    page = page
      .replace(/(<meta name="description" content=")[^"]*"/, `$1${escape(description)}"`)
      .replace(/(<meta property="og:title" content=")[^"]*"/, `$1${escape(title)}"`)
      .replace(/(<meta property="og:description" content=")[^"]*"/, `$1${escape(description)}"`);
  }
  mkdirSync(`dist/${route}`, { recursive: true });
  writeFileSync(`dist/${route}/index.html`, page);
}
console.log(`Wrote ${Object.keys(routes).length} static route pages.`);

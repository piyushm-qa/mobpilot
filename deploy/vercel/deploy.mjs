#!/usr/bin/env node
/**
 * Deploys the website and the admin panel to the Vercel project "mobpilot-website"
 * (docs/CLOUD_SERVER.md). The API is MobPilot's Supabase Edge Function `api`; Vercel forwards
 * /api/* to it, so the website, the admin panel and the desktop app keep one address.
 *
 *   npm run deploy:vercel              a preview deployment (behind Vercel's login)
 *   npm run deploy:vercel -- --prod    production
 *   add --no-build to reuse apps/admin/dist, --dry-run to assemble without deploying
 *
 * It puts the parts together in .vercel-deploy/ (git-ignored) and runs `vercel deploy` there.
 *
 *   public/          website pages and assets, and the admin panel under public/admin (the CDN)
 *   api/waitlist.js  the macOS waitlist function, as before
 *   vercel.json      /api/* (except /api/waitlist) goes to <Supabase project>/functions/v1/api/*,
 *                    with the x-mobpilot-proxy header set from the PROXY_SECRET environment variable
 *
 * The Supabase address comes from MOBPILOT_API_ORIGIN or the linked project (supabase/.temp).
 * No secrets are copied: PROXY_SECRET lives in Vercel's environment variables. The folder is
 * scanned for secret-looking text before anything is uploaded.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = path.join(repo, ".vercel-deploy");
const website = path.join(repo, "apps", "website");
const admin = path.join(repo, "apps", "admin");

const args = new Set(process.argv.slice(2));
const prod = args.has("--prod");
const dryRun = args.has("--dry-run");

/**
 * The admin panel's Content-Security-Policy. It talks only to its own address (/api goes to
 * Supabase through Vercel) and to Vercel Blob's upload API, where Publish update puts installers
 * (apps/admin/src/lib/blobUpload.ts). Screenshots and videos of synced projects load from the
 * Supabase project's Storage through 15-minute signed links (packages/project-views), so images
 * and media may also come from that one address.
 */
export const panelCsp = (origin) => [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  `img-src 'self' data: ${origin}`,
  `media-src 'self' ${origin}`,
  "font-src 'self'",
  "connect-src 'self' https://vercel.com",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/** Headers on every page and file. */
const SITE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
};
/** Headers on the admin panel's page, on top of the site's. */
const panelHeaders = (origin) => ({ "Content-Security-Policy": panelCsp(origin), "Cache-Control": "no-store" });
const headerList = (headers) => Object.entries(headers).map(([key, value]) => ({ key, value }));

/** The Supabase project's address, e.g. https://<ref>.supabase.co. */
export const apiOrigin = () => {
  const fromEnv = (process.env.MOBPILOT_API_ORIGIN ?? "").trim().replace(/\/+$/, "");
  if (fromEnv) return fromEnv;
  const refFile = path.join(repo, "supabase", ".temp", "project-ref");
  if (!fs.existsSync(refFile)) throw new Error("No Supabase project: set MOBPILOT_API_ORIGIN or run npx supabase link.");
  const ref = fs.readFileSync(refFile, "utf8").trim();
  if (!/^[a-z0-9]{20}$/.test(ref)) throw new Error("supabase/.temp/project-ref does not hold a project ref.");
  return `https://${ref}.supabase.co`;
};

export const vercelConfig = (origin) => ({
  $schema: "https://openapi.vercel.sh/vercel.json",
  framework: null,
  outputDirectory: "public",
  cleanUrls: true,
  trailingSlash: false,
  // Mumbai, next to the Supabase project. Only the waitlist function runs on Vercel.
  regions: ["bom1"],
  functions: {
    "api/waitlist.js": { maxDuration: 10 },
  },
  routes: [
    {
      // Every API route except the website's own waitlist function. Vercel proxies the request (the
      // address in the browser stays), passes the visitor's address on, and sets the shared secret,
      // replacing any value the visitor sent; the function answers only requests that carry it.
      src: "^/api/(?!waitlist(?:/|$))(.*)$",
      dest: `${origin}/functions/v1/api/$1`,
      transforms: [
        { type: "request.headers", op: "set", target: { key: "x-mobpilot-proxy" }, args: "$PROXY_SECRET", env: ["PROXY_SECRET"] },
      ],
    },
    {
      // The admin panel's own paths (/admin/users, /admin/updates/new...) are one page. A list of
      // routes makes Vercel skip "rewrites", so the fallback lives here; paths with a dot are files.
      // The target is /admin, not /admin/index.html: with cleanUrls the page has no .html name.
      // The "headers" list below doesn't reach these answers, so the route sets them itself.
      src: "^/admin/(?!assets/)[^.]*$",
      dest: "/admin",
      headers: { ...SITE_HEADERS, ...panelHeaders(origin) },
    },
  ],
  headers: [
    { source: "/(.*)", headers: headerList(SITE_HEADERS) },
    { source: "/admin(/.*)?", headers: headerList(panelHeaders(origin)) },
    {
      // Hashed bundles never change, so they may be cached for a year.
      source: "/admin/assets/(.*)",
      headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
    },
  ],
  // The daily clean-up is Supabase Cron now (supabase/migrations, mobpilot-daily-cleanup).
});

const SKIP = new Set(["node_modules", ".vercel", ".git", "tests", "scripts", "api"]);
const isSecretFile = (name) => /^\.env/i.test(name) || /\.(pem|key|p12|pfx)$/i.test(name) || /\.sig\.json$/i.test(name);

const copyTree = (from, to, keep = () => true) => {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (SKIP.has(entry.name) || isSecretFile(entry.name) || !keep(entry)) continue;
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) copyTree(src, dest, keep);
    else if (entry.isFile()) fs.copyFileSync(src, dest);
  }
};

const run = (command, commandArgs, cwd) => {
  const result = spawnSync(command, commandArgs, { cwd, stdio: "inherit", shell: process.platform === "win32" });
  if (result.status !== 0) {
    console.error(`\n${command} ${commandArgs.join(" ")} failed (exit ${result.status}).`);
    process.exit(result.status || 1);
  }
};

/** Text that must never be uploaded. Names of settings are fine; values are not. */
const SECRET_PATTERNS = [
  // The marker followed by key data, raw or inside a JS/JSON string ("\n"). Libraries such as jose
  // carry the bare marker to check a key's format; that alone is not a key.
  /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:\\[rn]|\s)*[A-Za-z0-9+/]{40,}/,
  /vercel_blob_rw_[A-Za-z0-9]{8,}/,
  /postgres(?:ql)?:\/\/[^\s"'`:]+:[^\s"'`@]+@/,
  /\b(?:MAIL_PASSWORD|JWT_SECRET|CRON_SECRET|PERMIT_PRIVATE_KEY|BLOB_READ_WRITE_TOKEN)\s*=\s*\S{6,}/,
];

export const findSecrets = (dir) => {
  const hits = [];
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules" && entry.name !== ".vercel") walk(p);
      } else if (entry.isFile() && fs.statSync(p).size < 5_000_000) {
        const text = fs.readFileSync(p, "latin1");
        const found = SECRET_PATTERNS.find((re) => re.test(text));
        if (found) hits.push(`${path.relative(dir, p)} (${found.source.slice(0, 40)})`);
      }
    }
  };
  walk(dir);
  return hits;
};

const main = () => {
  if (!args.has("--no-build")) run("npm", ["run", "build:admin"], repo);
  if (!fs.existsSync(path.join(admin, "dist", "index.html"))) throw new Error("apps/admin/dist is missing: run npm run build:admin.");
  const link = path.join(website, ".vercel", "project.json");
  if (!fs.existsSync(link)) throw new Error("apps/website is not linked to Vercel: run `vercel link` there first.");

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });

  // The website: static pages under public/, its waitlist function under api/.
  copyTree(website, path.join(out, "public"), (e) => {
    if (e.isDirectory()) return e.name === "assets";
    // assets/downloads.json is served too: the function lists it (DOWNLOAD_LIST_URL) next to its own
    // releases, and the download page reads it when the API can't be reached.
    if (e.name === "downloads.json") return true;
    return /\.(html|txt|xml|css|js|svg|png|jpe?g|webp|ico|woff2?)$/i.test(e.name) && !/^(package|vercel)/.test(e.name);
  });
  fs.mkdirSync(path.join(out, "api"), { recursive: true });
  fs.copyFileSync(path.join(website, "api", "waitlist.js"), path.join(out, "api", "waitlist.js"));
  const sitePkg = JSON.parse(fs.readFileSync(path.join(website, "package.json"), "utf8"));
  sitePkg.engines = { node: "22.x" };
  sitePkg.description = "Generated by deploy/vercel/deploy.mjs: the MobPilot website and admin panel; /api goes to Supabase.";
  fs.writeFileSync(path.join(out, "package.json"), JSON.stringify(sitePkg, null, 2) + "\n");
  fs.copyFileSync(path.join(website, "package-lock.json"), path.join(out, "package-lock.json"));

  // The admin panel.
  copyTree(path.join(admin, "dist"), path.join(out, "public", "admin"));

  const origin = apiOrigin();
  fs.writeFileSync(path.join(out, "vercel.json"), JSON.stringify(vercelConfig(origin), null, 2) + "\n");
  fs.writeFileSync(path.join(out, ".vercelignore"), ".env*\n*.pem\n*.sig.json\nnode_modules\n");
  fs.mkdirSync(path.join(out, ".vercel"), { recursive: true });
  fs.copyFileSync(link, path.join(out, ".vercel", "project.json"));

  const secrets = findSecrets(out);
  if (secrets.length) {
    console.error("Stopped: secret-looking text in the deploy folder:\n  " + secrets.join("\n  "));
    process.exit(1);
  }
  console.log(`Assembled ${path.relative(repo, out)}${prod ? " for production" : " for a preview"}; /api goes to ${origin}.`);
  if (dryRun) return;
  run("vercel", ["deploy", "--yes", ...(prod ? ["--prod"] : [])], out);
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

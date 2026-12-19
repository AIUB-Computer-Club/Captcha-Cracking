import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const frontendDir = path.join(root, "frontend");
const backendDir = path.join(root, "backend");
const releaseDir = path.join(root, "release");
const stagingDir = path.join(releaseDir, "staging");
const publicDir = path.join(stagingDir, "public");
const privateDir = path.join(stagingDir, "private");
const bundlePath = path.join(releaseDir, "captcha-cracking.tar.gz");

if (!process.argv.includes("--skip-frontend")) {
  console.log("1. Building frontend production bundle...");
  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  execFileSync(npmCmd, ["run", "build"], {
    cwd: frontendDir,
    stdio: "inherit",
    shell: process.platform === "win32",
    env: { ...process.env, VITE_API_MODE: process.env.VITE_API_MODE || "server" },
  });
}

console.log("2. Staging release directory (public/ + private/)...");
fs.rmSync(stagingDir, { recursive: true, force: true });
fs.mkdirSync(publicDir, { recursive: true });
fs.mkdirSync(path.join(publicDir, "api"), { recursive: true });
fs.mkdirSync(privateDir, { recursive: true });

// Copy frontend dist -> staging/public/
fs.cpSync(path.join(frontendDir, "dist"), publicDir, { recursive: true });

// Copy backend/api -> staging/public/api/
fs.cpSync(path.join(backendDir, "api"), path.join(publicDir, "api"), { recursive: true });

// Copy backend/private -> staging/private/ (excluding gitignored config.php & data/)
fs.cpSync(path.join(backendDir, "private"), privateDir, {
  recursive: true,
  filter: (src) => {
    const base = path.basename(src);
    return base !== "config.php" && base !== "data";
  },
});

// Write Apache / cPanel .htaccess inside public/ for SPA routing, compression & immutable asset caching
const htaccess = `Options -Indexes
RewriteEngine On
RewriteBase /

# Compress text/JSON/SVG/JS/CSS responses to reduce lab network bandwidth
<IfModule mod_deflate.c>
  AddOutputFilterByType DEFLATE text/html text/plain text/css application/javascript application/json image/svg+xml
</IfModule>

# Cache Vite content-hashed assets aggressively; keep index.html & API uncached
<IfModule mod_headers.c>
  <FilesMatch "^index\\.html$">
    Header set Cache-Control "no-cache, no-store, must-revalidate"
  </FilesMatch>
  <If "%{REQUEST_URI} =~ m#^/assets/#">
    Header set Cache-Control "public, max-age=31536000, immutable"
  </If>
</IfModule>

# Never rewrite real files, directories, or /api requests
RewriteRule ^api/ - [L]
RewriteCond %{REQUEST_FILENAME} -f [OR]
RewriteCond %{REQUEST_FILENAME} -d
RewriteRule ^ - [L]

# SPA fallback to index.html
RewriteRule ^ index.html [L]
`;
fs.writeFileSync(path.join(publicDir, ".htaccess"), htaccess, "utf8");

console.log("3. Creating release/captcha-cracking.tar.gz...");
if (fs.existsSync(bundlePath)) fs.rmSync(bundlePath);
execFileSync("tar", ["-czf", bundlePath, "-C", stagingDir, "."], {
  cwd: root,
  stdio: "inherit",
});

fs.rmSync(stagingDir, { recursive: true, force: true });
console.log(`Bundle ready: ${bundlePath}`);

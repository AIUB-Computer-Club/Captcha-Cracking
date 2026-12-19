import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const bundlePath = path.join(root, "release", "captcha-cracking.tar.gz");
const remoteScript = path.join(root, "scripts", "remote-deploy.sh");
const skipBuild = process.argv.includes("--skip-build");

if (!skipBuild) {
  execFileSync("node", [path.join(root, "scripts", "package.mjs")], {
    cwd: root,
    stdio: "inherit",
  });
}

const deployHost = process.env.DEPLOY_HOST;
const webRoot = process.env.DEPLOY_WEB_ROOT || process.env.CPANEL_WEB_ROOT;

if (!deployHost || !webRoot) {
  console.error("Missing required env vars: DEPLOY_HOST, DEPLOY_WEB_ROOT");
  process.exit(1);
}

if (!fs.existsSync(bundlePath)) {
  console.error(`Bundle not found at ${bundlePath}. Run 'npm run build' first.`);
  process.exit(1);
}

const remoteBundle = `/tmp/captcha-cracking-${Date.now()}.tar.gz`;
const remoteSh = `/tmp/remote-deploy-${Date.now()}.sh`;

console.log(`Uploading bundle to ${deployHost}:${remoteBundle}...`);
execFileSync("scp", [bundlePath, `${deployHost}:${remoteBundle}`], { stdio: "inherit" });
execFileSync("scp", [remoteScript, `${deployHost}:${remoteSh}`], { stdio: "inherit" });

console.log("Running remote cPanel deployment script...");
execFileSync(
  "ssh",
  [
    deployHost,
    `chmod +x ${remoteSh} && bash ${remoteSh} ${remoteBundle} ${webRoot} && rm -f ${remoteBundle} ${remoteSh}`,
  ],
  { stdio: "inherit" }
);

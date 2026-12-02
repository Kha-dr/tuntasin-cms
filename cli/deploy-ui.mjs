// Deploys the full-page CMS (gscript/webapp.js) as its own web app deployment.
//
// Apps Script reads a deployment's "execute as" from the manifest of the version it
// points to, and one project has one manifest. The AI webhook must run as the owner
// (anyone may call it, the access code guards it); the CMS page must run as the person
// opening it (Google then refuses people without access to the sheet). So this script
// pushes a manifest with the page settings, freezes it in a version, points the page
// deployment at that version, then pushes the normal manifest back. Later webhook
// redeploys (update-deployment without -V) use the normal manifest again.
//
// It also writes gscript/cmsPage.js with the page link, for the sheet panel's
// "Buka layar penuh" and the menu.
//
// Usage: npm run sheet:deploy-ui
import { execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const GS = resolve(ROOT, "gscript");
const MANIFEST = resolve(GS, "appsscript.json");
const ID_FILE = resolve(ROOT, ".ui-deployment");
const PAGE_FILE = resolve(GS, "cmsPage.js");
const clasp = (args) => execSync(`npx -y @google/clasp@3.4.1 ${args}`, { cwd: GS, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const pageUrl = (id) => (id ? `https://script.google.com/macros/s/${id}/exec` : "");
const writePageFile = (id) =>
  writeFileSync(PAGE_FILE, `// Written by npm run sheet:deploy-ui: the full-page CMS link (panel "Buka layar penuh", menu).\nconst CMS_PAGE_URL = ${JSON.stringify(pageUrl(id))};\n`);

let id = existsSync(ID_FILE) ? readFileSync(ID_FILE, "utf8").trim() : "";
writePageFile(id);

const original = readFileSync(MANIFEST, "utf8");
const manifest = JSON.parse(original);
manifest.webapp = { executeAs: "USER_ACCESSING", access: "ANYONE" };

let version;
try {
  writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + "\n");
  clasp("push --force");
  const out = clasp('create-version "cms page"');
  version = (out.match(/version (\d+)/i) || [])[1];
  if (!version) throw new Error(`Could not read the version number from: ${out}`);
} finally {
  writeFileSync(MANIFEST, original);
  clasp("push --force");
}

if (id) {
  clasp(`update-deployment ${id} -V ${version} -d cms-page`);
} else {
  const out = clasp(`create-deployment -V ${version} -d cms-page`);
  id = (out.match(/(AKfy[\w-]+)/) || [])[1];
  if (!id) throw new Error(`Could not read the deployment id from: ${out}`);
  writeFileSync(ID_FILE, id + "\n");
  // First deploy: the link is known only now, so the sheet gets it on this push
  // (the page itself picks it up on the next deploy-ui).
  writePageFile(id);
  clasp("push --force");
}
// The webhook must point at a version with the normal manifest. Redeploying it here
// (from the restored HEAD) means one command updates both, and a webhook redeploy run
// at the same time as this script cannot pick up the page manifest.
const env = existsSync(resolve(ROOT, ".env")) ? readFileSync(resolve(ROOT, ".env"), "utf8") : "";
const hook = (env.match(/SHEET_WEBHOOK_URL=\S*\/s\/([\w-]+)\/exec/) || [])[1];
if (hook) {
  clasp(`update-deployment ${hook} -d sheet-webhook`);
  console.log("✓ AI webhook redeployed with the normal settings");
}
console.log(`✓ CMS page: version ${version}`);
console.log(`  ${pageUrl(id)}`);

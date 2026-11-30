import { appendFileSync, readFileSync } from "node:fs";
import { parse } from "smol-toml";

const packageJson = JSON.parse(readFileSync("package.json", "utf8"));
const versions = [
  ["package.json", packageJson.version],
  [
    "src-tauri/tauri.conf.json",
    JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")).version,
  ],
  [
    "src-tauri/Cargo.toml",
    parse(readFileSync("src-tauri/Cargo.toml", "utf8")).package.version,
  ],
  [
    "src-tauri/Cargo.lock",
    parse(readFileSync("src-tauri/Cargo.lock", "utf8")).package.find(
      (entry) => entry.name === "cc-switch",
    )?.version,
  ],
];

for (const [file, version] of versions) {
  if (version !== packageJson.version) {
    throw new Error(
      `${file}: expected version ${packageJson.version}, got ${version}`,
    );
  }
}

if (
  process.env.RELEASE_TAG &&
  process.env.RELEASE_TAG !== `v${packageJson.version}`
) {
  throw new Error(
    `Release tag ${process.env.RELEASE_TAG} does not match v${packageJson.version}`,
  );
}

console.log(`Validated CC Switch Lite v${packageJson.version}`);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `version=${packageJson.version}\n`);
}

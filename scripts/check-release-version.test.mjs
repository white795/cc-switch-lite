import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const script = fileURLToPath(
  new URL("./check-release-version.mjs", import.meta.url),
);

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "cc-switch-release-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, "src-tauri"));
  writeFileSync(join(cwd, "package.json"), '{"version":"3.21.0"}');
  writeFileSync(join(cwd, "src-tauri/tauri.conf.json"), '{"version":"3.21.0"}');
  writeFileSync(
    join(cwd, "src-tauri/Cargo.toml"),
    '[package]\nname = "cc-switch"\nversion = "3.21.0"\n',
  );
  writeFileSync(
    join(cwd, "src-tauri/Cargo.lock"),
    'version = 4\n[[package]]\nname = "dependency"\nversion = "1.0.0"\n[[package]]\nname = "cc-switch"\nversion = "3.21.0"\n',
  );
  return cwd;
}

function run(cwd, tag = "") {
  return spawnSync(process.execPath, [script], {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      RELEASE_TAG: tag,
      GITHUB_OUTPUT: join(cwd, "github-output"),
    },
  });
}

test("accepts matching versions for a manual build and exports the version", (t) => {
  const cwd = fixture(t);
  const result = run(cwd);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    readFileSync(join(cwd, "github-output"), "utf8"),
    "version=3.21.0\n",
  );
});

test("accepts the matching release tag", (t) => {
  const result = run(fixture(t), "v3.21.0");
  assert.equal(result.status, 0, result.stderr);
});

test("rejects a release tag for another version", (t) => {
  const result = run(fixture(t), "v4.0.18");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Release tag v4\.0\.18 does not match v3\.21\.0/);
});

for (const file of [
  "package.json",
  "src-tauri/tauri.conf.json",
  "src-tauri/Cargo.toml",
  "src-tauri/Cargo.lock",
]) {
  test(`rejects a version mismatch in ${file}`, (t) => {
    const cwd = fixture(t);
    const path = join(cwd, file);
    writeFileSync(path, readFileSync(path, "utf8").replace("3.21.0", "3.20.4"));
    const result = run(cwd);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /expected version/);
  });
}

test("rejects a lockfile without the application package", (t) => {
  const cwd = fixture(t);
  const path = join(cwd, "src-tauri/Cargo.lock");
  writeFileSync(
    path,
    readFileSync(path, "utf8").replace('"cc-switch"', '"unrelated"'),
  );
  const result = run(cwd);
  assert.notEqual(result.status, 0);
  assert.match(
    result.stderr,
    /Cargo\.lock: expected version 3\.21\.0, got undefined/,
  );
});

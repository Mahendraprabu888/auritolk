#!/usr/bin/env node
/**
 * Synchronizes AuriTolk's version atomically across package.json,
 * src-tauri/tauri.conf.json, src-tauri/Cargo.toml, and src/App.tsx.
 * Usage: node scripts/bump-version.mjs 1.0.0
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SEMVER_REGEX = /^\d+\.\d+\.\d+$/;

export function syncVersionFiles(nextVersion, projectRoot = process.cwd()) {
  if (!SEMVER_REGEX.test(nextVersion)) {
    throw new Error(`Invalid SemVer "${nextVersion}". Expected MAJOR.MINOR.PATCH (e.g. 1.0.0).`);
  }

  const pkgPath = resolve(projectRoot, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  pkg.version = nextVersion;
  writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');

  const tauriConfPath = resolve(projectRoot, 'src-tauri/tauri.conf.json');
  const tauriConf = JSON.parse(readFileSync(tauriConfPath, 'utf8'));
  tauriConf.version = nextVersion;
  writeFileSync(tauriConfPath, `${JSON.stringify(tauriConf, null, 2)}\n`, 'utf8');

  const cargoPath = resolve(projectRoot, 'src-tauri/Cargo.toml');
  const cargo = readFileSync(cargoPath, 'utf8').replace(
    /^version\s*=\s*"[^"]+"/m,
    `version = "${nextVersion}"`,
  );
  writeFileSync(cargoPath, cargo, 'utf8');

  const appTsxPath = resolve(projectRoot, 'src/App.tsx');
  const appTsx = readFileSync(appTsxPath, 'utf8').replace(
    /const APP_VERSION = '[^']+';/,
    `const APP_VERSION = '${nextVersion}';`,
  );
  writeFileSync(appTsxPath, appTsx, 'utf8');

  return { version: nextVersion };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const target = process.argv[2];
  if (!target) {
    console.error('Usage: node scripts/bump-version.mjs <MAJOR.MINOR.PATCH>');
    process.exit(1);
  }
  const res = syncVersionFiles(target, process.cwd());
  console.log(`Synchronized AuriTolk version -> v${res.version}`);
}

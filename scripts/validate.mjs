import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '..');
const manifestPath = path.join(root, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

// Canonical X.Y (no leading zeros, bounded digits matching Anigen's parser).
const XY_VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

function isValidIntVersion(version) {
  return typeof version === 'number' && Number.isInteger(version) && version >= 1;
}

function isValidVersionName(version) {
  return typeof version === 'string' && XY_VERSION.test(version) && version !== '0.0';
}

if (manifest.runtimeVersion !== 1) {
  throw new Error(`Unsupported runtimeVersion: ${manifest.runtimeVersion}`);
}
if (!isValidIntVersion(manifest.version)) {
  throw new Error(
    `Invalid manifest version "${manifest.version}", expected a positive integer (kept for older Anigen builds)`,
  );
}
if (!isValidVersionName(manifest.versionName)) {
  throw new Error(
    `Invalid manifest versionName "${manifest.versionName}", expected a canonical positive X.Y version (e.g. "4.1")`,
  );
}
if (!Array.isArray(manifest.scrapers) || manifest.scrapers.length === 0) {
  throw new Error('manifest.json must list at least one scraper');
}

for (const entry of manifest.scrapers) {
  for (const field of ['id', 'name', 'host', 'script']) {
    if (typeof entry[field] !== 'string' || !entry[field].trim()) {
      throw new Error(`Scraper entry missing "${field}"`);
    }
  }
  if (!isValidIntVersion(entry.version)) {
    throw new Error(
      `Invalid version "${entry.version}" for scraper "${entry.id}", expected a positive integer`,
    );
  }
  if (!isValidVersionName(entry.versionName)) {
    throw new Error(
      `Invalid versionName "${entry.versionName}" for scraper "${entry.id}", expected a canonical positive X.Y version (e.g. "4.1")`,
    );
  }
  if (entry.idPattern) {
    new RegExp(entry.idPattern);
  }

  const scriptPath = path.join(root, entry.script);
  const source = fs.readFileSync(scriptPath, 'utf8');
  const sandbox = {
    globalThis: {},
    module: { exports: {} },
    host: {},
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox, { filename: entry.script });

  const exported = sandbox.scraper || sandbox.module.exports;
  for (const fn of ['search', 'getEpisodes', 'getStreamLink']) {
    if (typeof exported?.[fn] !== 'function') {
      throw new Error(`Scraper "${entry.id}" does not export ${fn}()`);
    }
  }
  console.log(
    `OK  ${entry.id} (${entry.name} · ${entry.host} · v${entry.versionName} [compat ${entry.version}]) -> ${entry.script}`,
  );
}

console.log(
  `Manifest v${manifest.versionName} (compat ${manifest.version}) valid.`,
);

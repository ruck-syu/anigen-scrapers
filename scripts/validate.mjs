import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '..');
const manifestPath = path.join(root, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

if (manifest.runtimeVersion !== 1) {
  throw new Error(`Unsupported runtimeVersion: ${manifest.runtimeVersion}`);
}
if (typeof manifest.version !== 'number' || !Number.isInteger(manifest.version) || manifest.version < 1) {
  throw new Error(`Invalid manifest version: ${manifest.version}`);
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
  if (typeof entry.version !== 'number' || !Number.isInteger(entry.version) || entry.version < 1) {
    throw new Error(`Invalid version for scraper "${entry.id}": ${entry.version}`);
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
    `OK  ${entry.id} (${entry.name} · ${entry.host} · v${entry.version}) -> ${entry.script}`,
  );
}

console.log(`Manifest v${manifest.version} valid.`);

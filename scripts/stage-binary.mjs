import * as fs from 'fs';
import * as path from 'path';

const isRelease = process.argv.includes('--release');
const exe = process.platform === 'win32' ? 'deepgit-core.exe' : 'deepgit-core';

const preferred = path.join('rust', 'target', isRelease ? 'release' : 'debug', exe);
const fallback = path.join('rust', 'target', isRelease ? 'debug' : 'release', exe);
const source = fs.existsSync(preferred) ? preferred : fs.existsSync(fallback) ? fallback : null;

if (!source) {
  console.error(`[DeepGit] Cannot stage ${exe}: neither ${preferred} nor ${fallback} exists.`);
  process.exit(1);
}

fs.mkdirSync('bin', { recursive: true });
const dest = path.join('bin', exe);
fs.copyFileSync(source, dest);
if (process.platform !== 'win32') {
  fs.chmodSync(dest, 0o755);
}
console.log(`[DeepGit] Staged ${source} -> ${dest}`);

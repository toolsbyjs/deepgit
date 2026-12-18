import * as fs from 'fs';
import * as path from 'path';

const isRelease = process.argv.includes('--release');
const exe = process.platform === 'win32' ? 'deepgit-core.exe' : 'deepgit-core';
const targetTriple = (process.env.CARGO_BUILD_TARGET ?? '').trim();

const profileDir = isRelease ? 'release' : 'debug';
const altProfileDir = isRelease ? 'debug' : 'release';

const candidates = [];
if (targetTriple) {
  candidates.push(path.join('rust', 'target', targetTriple, profileDir, exe));
  candidates.push(path.join('rust', 'target', targetTriple, altProfileDir, exe));
}
candidates.push(path.join('rust', 'target', profileDir, exe));
candidates.push(path.join('rust', 'target', altProfileDir, exe));

const source = candidates.find((p) => fs.existsSync(p));
if (!source) {
  console.error(`[DeepGit] Cannot stage ${exe}. Searched: ${candidates.join(', ')}`);
  process.exit(1);
}

fs.mkdirSync('bin', { recursive: true });
const dest = path.join('bin', exe);
fs.copyFileSync(source, dest);
if (process.platform !== 'win32') {
  fs.chmodSync(dest, 0o755);
}
console.log(`[DeepGit] Staged ${source} -> ${dest}`);

import * as esbuild from 'esbuild';

const isWatch = process.argv.includes('--watch');

/** @type {esbuild.BuildOptions} */
const extensionConfig = {
  entryPoints: ['src/extension.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  outfile: 'dist/extension.js',
  external: ['vscode'],
  sourcemap: true,
  minify: !isWatch
};

/** @type {esbuild.BuildOptions} */
const webviewsConfig = {
  entryPoints: {
    'commit-graph': 'src/webviews/commit-graph/index.ts',
    'interactive-rebase': 'src/webviews/interactive-rebase/index.ts',
    'file-history': 'src/webviews/file-history/index.ts',
    'merge-conflict': 'src/webviews/merge-conflict/index.ts',
    'pr-reviewer': 'src/webviews/pr-reviewer/index.ts',
    'symbol-graph': 'src/webviews/symbol-graph/index.ts'
  },
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'es2022',
  outdir: 'dist/webviews',
  sourcemap: true,
  minify: !isWatch,
  loader: {
    '.css': 'text'
  }
};

async function main() {
  if (isWatch) {
    const extCtx = await esbuild.context(extensionConfig);
    const webCtx = await esbuild.context(webviewsConfig);
    await Promise.all([extCtx.watch(), webCtx.watch()]);
    console.log('[DeepGit] Watching extension host and webviews...');
  } else {
    await Promise.all([
      esbuild.build(extensionConfig),
      esbuild.build(webviewsConfig)
    ]);
    console.log('[DeepGit] Built extension host and webviews.');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

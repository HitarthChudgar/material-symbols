import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const watch = process.argv.includes('--watch');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const pluginOptions = {
  entryPoints: [path.join(root, 'src/code.ts')],
  bundle: true,
  outfile: path.join(root, 'code.js'),
  target: 'es2020',
  format: 'iife',
  logLevel: 'info',
};

async function buildUi() {
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/ui.ts')],
    bundle: true,
    write: false,
    target: 'es2020',
    format: 'iife',
    platform: 'browser',
    minify: false,
    logLevel: 'info',
  });

  const script = result.outputFiles[0].text.replace(/<\/script>/g, '<\\/script>');
  const template = fs.readFileSync(path.join(root, 'src/ui.template.html'), 'utf8');
  fs.writeFileSync(path.join(root, 'ui.html'), template.replace('/* SCRIPT */', script));
}

async function buildAll() {
  await esbuild.build(pluginOptions);
  await buildUi();
}

if (watch) {
  const pluginContext = await esbuild.context(pluginOptions);
  await pluginContext.watch();
  await buildUi();
  fs.watch(path.join(root, 'src'), { recursive: true }, () => {
    buildUi().catch((error) => {
      console.error(error);
    });
  });
} else {
  await buildAll();
}

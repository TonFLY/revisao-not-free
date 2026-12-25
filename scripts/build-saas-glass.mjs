import { readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build, transform } from 'esbuild';
import { compile } from '@tailwindcss/node';

const ui = new URL('../ui/liquid-glass/', import.meta.url);
const publicDir = new URL('../public/', import.meta.url);
const read = async name => (await readFile(new URL(name, ui), 'utf8')).replace(/\r\n/g, '\n');
const layer = await read('vendor/glass-layer.tsx');
const packages = ['@ui-sdk/core', '@ui-sdk/react', 'react', 'react-dom', 'scheduler', 'tailwindcss'];
const notices = new Map();
for (const name of packages) {
  const license = (await read('../../node_modules/' + name + '/LICENSE')).trim();
  notices.set(license, [...(notices.get(license) ?? []), name]);
}
const licenseBanner = '/*!\n' + [await read('vendor/LICENSE'),
  ...Array.from(notices, ([license, names]) => names.join(', ') + '\n' + license)
].join('\n\n') + '\n*/';
const inlineStyles = /<style href="liquid-glass" precedence="default">\s*\{GLASS_CSS\}\s*<\/style>/;
if (!inlineStyles.test(layer)) throw new Error('Revise a integração de CSP com a versão do Liquid Glass.');

function cssConstant(source, name) {
  const start = 'export const ' + name + ' = ' + String.fromCharCode(96);
  const offset = source.indexOf(start);
  const end = source.indexOf(String.fromCharCode(96), offset + start.length);
  if (offset < 0 || end < 0) throw new Error('CSS oficial ausente: ' + name);
  return source.slice(offset + start.length, end);
}

const officialCss = cssConstant(layer, 'GLASS_CSS')
  .replace('${TEMPO_CSS}', cssConstant(await read('vendor/engine.ts'), 'TEMPO_CSS'));
if (officialCss.includes('${')) throw new Error('CSS oficial contém uma interpolação desconhecida.');

const sources = ['revisao.jsx', ...((await readdir(new URL('vendor/', ui)))
  .filter(name => /\.tsx?$/.test(name)).map(name => 'vendor/' + name))];
const candidates = new Set((await Promise.all(sources.map(read))).join('\n').split(/[\s"'`]+/));
const tailwind = await compile(await read('revisao.css'), { base: fileURLToPath(ui), onDependency() {} });
const css = tailwind.build([...candidates]) +
  '\n@scope (#catalog-glass, #search-glass) {\n' + officialCss + '\n}\n';

await build({
  entryPoints: [fileURLToPath(new URL('revisao.jsx', ui))],
  outfile: fileURLToPath(new URL('saas-glass.js', publicDir)),
  bundle: true,
  format: 'esm',
  jsx: 'automatic',
  minify: true,
  legalComments: 'eof',
  banner: { js: licenseBanner },
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{
    name: 'liquid-glass-external-css',
    setup(build) {
      // The original sources stay verbatim. Styles are loaded from the same origin.
      build.onLoad({ filter: /[\\/]vendor[\\/]glass-layer\.tsx$/ }, () => ({
        contents: layer.replace(inlineStyles, 'null'),
        loader: 'tsx',
        resolveDir: fileURLToPath(new URL('vendor/', ui)),
      }));
    },
  }],
});
const { code } = await transform(css, { loader: 'css', minify: true });
await writeFile(new URL('saas-glass.css', publicDir), code);

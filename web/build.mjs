import { build } from 'esbuild';
import { copyFile, mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as sass from 'sass';

const root = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(root, 'src');
const out = path.join(root, 'dist');
const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));

// styles are added to the page when the reader is loaded
const styles = {
    name: 'styles',
    setup({ onLoad }) {
        onLoad({ filter: /\.scss$/ }, ({ path: file }) => {
            const { css } = sass.compile(file, { style: 'compressed' });
            return {
                contents: `const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s);`,
                loader: 'js'
            };
        });
    }
};

// parts of jellyfin-web that are present on every page or replaced by files in src
const replaced = {
    name: 'replaced',
    setup({ onResolve }) {
        onResolve({ filter: /^@jellyfin\/sdk\/lib\/utils\/api\/library-api$/ }, () => ({ path: path.join(src, 'shim/library-api.js') }));
        onResolve({ filter: /^material-design-icons-iconfont$|paper-icon-button-light$|emby-button\.scss$/ }, () => ({ path: 'empty', namespace: 'empty' }));
    }
};
const empty = {
    name: 'empty',
    setup({ onLoad }) {
        onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: '', loader: 'js' }));
    }
};

await rm(out, { recursive: true, force: true });
await mkdir(path.join(out, 'libraries'), { recursive: true });

const common = {
    bundle: true,
    minify: true,
    legalComments: 'eof',
    target: ['chrome94', 'firefox93', 'safari15.4'],
    define: { 'process.env.NODE_ENV': '"production"', __VERSION__: JSON.stringify(version) }
};

await build({
    ...common,
    entryPoints: { reader: path.join(src, 'index.js') },
    outdir: out,
    format: 'esm',
    splitting: true,
    chunkNames: 'chunk-[hash]',
    jsx: 'automatic',
    nodePaths: [src],
    loader: { '.html': 'text' },
    plugins: [replaced, empty, styles]
});
await build({ ...common, entryPoints: [path.join(src, 'loader.js')], outfile: path.join(out, 'loader.js'), format: 'iife' });
await copyFile(path.join(root, 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'), path.join(out, 'libraries/pdf.worker.js'));

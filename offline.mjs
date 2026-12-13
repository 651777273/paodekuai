import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'vite';

const root = process.cwd();
const outPath = resolve(root, '跑得快.html');

const result = await build({
  root,
  configFile: false,
  logLevel: 'warn',
  build: {
    write: false,
    emptyOutDir: false,
    minify: true,
    sourcemap: false,
    cssCodeSplit: false,
    assetsInlineLimit: Infinity,
    modulePreload: false,
    rollupOptions: {
      input: resolve(root, 'main.js'),
      output: {
        format: 'iife',
        name: 'PaoDeKuai',
        inlineDynamicImports: true,
      },
    },
  },
});

const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => r.output);

const js = outputs
  .filter((item) => item.type === 'chunk')
  .map((item) => item.code)
  .join('\n');

const css = outputs
  .filter((item) => item.type === 'asset' && item.fileName.endsWith('.css'))
  .map((item) => (typeof item.source === 'string' ? item.source : Buffer.from(item.source).toString('utf8')))
  .join('\n');

if (!js) {
  throw new Error('构建失败：未生成 JS 产物');
}

const safeCss = css.replace(/<\/(style)/gi, '<\\/$1');
const safeJs = js.replace(/<\/(script)/gi, '<\\/$1');

let html = readFileSync(resolve(root, 'index.html'), 'utf8')
  .replace(/<script\b[^>]*\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)[^>]*>[\s\S]*?<\/script>\s*/gi, '')
  .replace(/<link\b[^>]*>\s*/gi, '');

if (safeCss) {
  const styleTag = `<style>\n${safeCss}\n</style>`;
  html = /<\/head>/i.test(html)
    ? html.replace(/<\/head>/i, () => `${styleTag}\n</head>`)
    : `${styleTag}\n${html}`;
}

const scriptTag = `<script>\n${safeJs}\n</script>`;
html = /<\/body>/i.test(html)
  ? html.replace(/<\/body>/i, () => `${scriptTag}\n</body>`)
  : `${html}\n${scriptTag}`;

writeFileSync(outPath, html, 'utf8');
console.log(`已生成离线单文件：${outPath} (${(Buffer.byteLength(html, 'utf8') / 1024).toFixed(1)} KB)`);

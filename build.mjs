/**
 * 构建扩展的 content script：src/game-entry.ts → dist/content.js
 * （iife 单文件，素材以 dataurl 内联——与上游 dsh-niulai-pet 的
 *  demo/niulai-standalone.js 同一套构建方式，只是入口换成游戏触发版。）
 *
 * 上游源码通过相对路径引用（..\dsh-niulai-pet\src\client\*.ts），
 * 因此本目录需要能解析到那个仓库（默认放在同级目录）。
 */
import { build } from 'esbuild'

await build({
  bundle: true,
  sourcemap: false,
  minify: true,
  logLevel: 'info',
  entryPoints: ['src/game-entry.ts'],
  outfile: 'dist/content.js',
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  define: { __NIULAI_VERSION__: JSON.stringify('0.1.0') },
  loader: {
    '.png': 'dataurl',
    '.webp': 'dataurl',
    '.mp3': 'dataurl',
  },
})

console.log('build ok: dist/content.js (browser, iife, assets inlined)')
#!/usr/bin/env node
/* =========================================================
 * build.js —— 一键封装（零依赖 Node）
 * 产出两份构建物，方便手机 / 任意静态空间使用：
 *   1) dist/jd2cv.html       单文件自包含版
 *      —— CSS/JS 全部内联，图标与 manifest 以 Data URI 嵌入，
 *         一个文件即可通过浏览器打开、发给手机、或丢到任意静态托管。
 *   2) dist/  (PWA 文件夹)   标准多文件版
 *      —— 复制 css/ js/ icons/ manifest.json / sw.js，
 *         适合部署到静态托管以获得「添加到主屏幕 + 离线」的 PWA 体验。
 *
 * 用法：node tools/build.js
 * ========================================================= */
'use strict';

var fs = require('fs');
var path = require('path');

var ROOT = path.resolve(__dirname, '..');

function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }
function b64(rel) { return fs.readFileSync(path.join(ROOT, rel)).toString('base64'); }
function ensureDir(p) { if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true }); }
function copyDir(src, dest) {
  ensureDir(dest);
  fs.readdirSync(src).forEach(function (name) {
    var s = path.join(src, name), d = path.join(dest, name);
    if (fs.statSync(s).isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  });
}

var JS_ORDER = ['core', 'store', 'ai', 'mock', 'jd', 'forms', 'templates', 'preview', 'tplmgr', 'features', 'exporter', 'agent', 'app'];

/* ---------- 组装单文件 HTML ---------- */
function buildSingleFile() {
  var html = read('index.html');

  // 1) 内联 CSS
  var css = read('css/style.css');
  html = html.replace(
    /<link\s+rel="stylesheet"\s+href="css\/style\.css"\s*>/,
    function () { return '<style>\n' + css + '\n</style>'; }
  );

  // 2) 内联 JS（顺序与 index.html 一致），并转义可能的 </script>
  //    注意：必须用「替换函数」而非字符串，否则源码中的 $$ $& $' $` $1 等
  //    会被 String.replace 当作特殊替换模式吞掉（如 $$ 会塌缩成单个 $）。
  JS_ORDER.forEach(function (f) {
    var code = read('js/' + f + '.js').replace(/<\/script>/gi, '<\\/script>');
    var re = new RegExp('<script\\s+src="js/' + f + '\\.js"></script>');
    html = html.replace(re, function () { return '<script>\n' + code + '\n</script>'; });
  });

  // 3) 内联图标（Data URI）
  var icon192 = b64('icons/icon-192.png');
  var icon512 = b64('icons/icon-512.png');
  var iconMask = b64('icons/icon-maskable-512.png');
  var u192 = 'data:image/png;base64,' + icon192;
  html = html.replace(/<link rel="icon" href="icons\/icon-192\.png">/, function () { return '<link rel="icon" href="' + u192 + '">'; });
  html = html.replace(/<link rel="apple-touch-icon" href="icons\/icon-192\.png">/, function () { return '<link rel="apple-touch-icon" href="' + u192 + '">'; });

  // 4) 内联 manifest（Data URI，图标同样内联）
  var manifest = JSON.parse(read('manifest.json'));
  manifest.icons = [
    { src: 'data:image/png;base64,' + icon192, sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: 'data:image/png;base64,' + icon512, sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: 'data:image/png;base64,' + iconMask, sizes: '512x512', type: 'image/png', purpose: 'maskable' }
  ];
  var manifestUri = 'data:application/manifest+json,' + encodeURIComponent(JSON.stringify(manifest));
  html = html.replace(/<link rel="manifest" href="manifest\.json">/, function () { return '<link rel="manifest" href="' + manifestUri + '">'; });

  ensureDir(path.join(ROOT, 'dist'));
  fs.writeFileSync(path.join(ROOT, 'dist', 'jd2cv.html'), html);
  return html.length;
}

/* ---------- 组装 PWA 多文件文件夹 ---------- */
function buildPwaFolder() {
  var dist = path.join(ROOT, 'dist');
  ensureDir(dist);
  copyDir(path.join(ROOT, 'css'), path.join(dist, 'css'));
  copyDir(path.join(ROOT, 'js'), path.join(dist, 'js'));
  copyDir(path.join(ROOT, 'icons'), path.join(dist, 'icons'));
  fs.copyFileSync(path.join(ROOT, 'manifest.json'), path.join(dist, 'manifest.json'));
  fs.copyFileSync(path.join(ROOT, 'sw.js'), path.join(dist, 'sw.js'));
  fs.copyFileSync(path.join(ROOT, 'index.html'), path.join(dist, 'index.html'));
}

try {
  var size = buildSingleFile();
  buildPwaFolder();
  console.log('[build] 单文件：   dist/jd2cv.html  (' + (size / 1024).toFixed(1) + ' KB)');
  console.log('[build] PWA 文件夹：dist/  (css/ js/ icons/ manifest.json sw.js index.html)');
  console.log('[build] 完成。手机使用：把 dist/jd2cv.html 发到手机用浏览器打开，或部署 dist/ 后「添加到主屏幕」。');
} catch (e) {
  console.error('[build] 失败：', e);
  process.exit(1);
}

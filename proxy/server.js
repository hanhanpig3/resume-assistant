/* =========================================================
 * proxy/server.js —— JD 抓取中转代理（Node.js）
 *
 * 用途：前端因 CORS 无法直接抓取招聘网页，由本代理转发请求，
 *       可携带 Cookie / 自定义 UA 突破登录限制。
 * 依赖：零外部依赖，仅 Node.js 内置模块
 * 启动：node proxy/server.js
 * 默认监听 http://localhost:8787
 * 前端配置：设置 → ② JD 链接抓取代理 → 模式选「自建代理」→ 地址填
 *   http://localhost:8787/fetch?url={url}
 *
 * 【安全提醒】
 * 本代理仅用于开发调试或个人使用，不鉴权、不限频。
 * 生产环境请加 IP 白名单 + Rate Limit + HTTPS。
 * ========================================================= */
const http = require('http');
const https = require('https');
const urlLib = require('url');

const PORT = parseInt(process.env.PORT || '8787', 10);
const TIMEOUT_MS = 25000;

// 可选：自定义请求头（用于模拟已登录状态）
// 在 BOSS 直聘等平台登录后，从浏览器 DevTools 复制 Cookie 填入
const EXTRA_HEADERS = {
  // 'Cookie': '你的Cookie字符串',
  // 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
};

function handler(req, res) {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  const parsed = urlLib.parse(req.url, true);
  if (parsed.pathname !== '/fetch' || !parsed.query.url) {
    res.writeHead(400, { 'Content-Type': 'application/json;charset=utf-8' });
    res.end(JSON.stringify({ error: '用法：/fetch?url=编码后的目标URL', example: '/fetch?url=' + encodeURIComponent('https://www.zhipin.com/job_detail/xxx') }));
    return;
  }

  let targetUrl;
  try { targetUrl = decodeURIComponent(parsed.query.url); }
  catch (e) {
    res.writeHead(400, { 'Content-Type': 'application/json;charset=utf-8' });
    res.end(JSON.stringify({ error: 'URL 解码失败' }));
    return;
  }

  if (!/^https?:\/\//i.test(targetUrl)) {
    res.writeHead(400, { 'Content-Type': 'application/json;charset=utf-8' });
    res.end(JSON.stringify({ error: '只支持 HTTP(S) 协议' }));
    return;
  }

  console.log('[proxy] fetching:', targetUrl.slice(0, 120));

  const targetParsed = new URL(targetUrl);
  const mod = targetParsed.protocol === 'https:' ? https : http;

  const options = {
    hostname: targetParsed.hostname,
    port: targetParsed.port || (targetParsed.protocol === 'https:' ? 443 : 80),
    path: targetParsed.pathname + targetParsed.search,
    method: 'GET',
    timeout: TIMEOUT_MS,
    headers: Object.assign({
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'Accept-Encoding': 'identity'
    }, EXTRA_HEADERS)
  };

  const req2 = mod.request(options, function (res2) {
    const chunks = [];
    res2.on('data', function (c) { chunks.push(c); });
    res2.on('end', function () {
      const body = Buffer.concat(chunks);
      console.log('[proxy] status:', res2.statusCode, 'size:', body.length);

      res.writeHead(res2.statusCode, {
        'Content-Type': res2.headers['content-type'] || 'text/html;charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'X-Proxy-Status': String(res2.statusCode)
      });
      res.end(body);
    });
  });

  req2.on('error', function (e) {
    console.error('[proxy] error:', e.message);
    res.writeHead(502, { 'Content-Type': 'application/json;charset=utf-8' });
    res.end(JSON.stringify({ error: '代理请求失败：' + e.message }));
  });
  req2.setTimeout(TIMEOUT_MS, function () { req2.destroy(); });
}

const server = http.createServer(handler);
server.listen(PORT, function () {
  console.log('');
  console.log('╔══════════════════════════════════════╗');
  console.log('║  ResuMate Proxy Server 已启动          ║');
  console.log('║  地址：http://localhost:' + PORT + '          ║');
  console.log('║  接口：/fetch?url=<目标URL>           ║');
  console.log('╚══════════════════════════════════════╝');
  console.log('');
  console.log('使用步骤：');
  console.log('  1. 保持本窗口运行');
  console.log('  2. 打开 index.html → 设置 → ② 抓取代理 → 选「自建代理」');
  console.log('  3. 地址填：http://localhost:' + PORT + '/fetch?url={url}');
  console.log('  4. （可选）编辑本文件顶部 EXTRA_HEADERS 填入 Cookie 以突破登录限制');
  console.log('');
});

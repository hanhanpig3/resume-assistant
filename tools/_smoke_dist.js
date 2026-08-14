/* 运行时冒烟测试（单文件构建版）：直接加载 dist/jd2cv.html 并执行与源码版
 * _smoke.js 相同的断言，用于把守构建产物可正常启动、模板系统可渲染。
 * 注意：build.js 曾因 String.replace 的字符串替换把 $$ 塌缩成 $，
 * 导致单文件包无法启动 —— 本测试专门盯防此类回归。 */
'use strict';
var path = require('path');
var fs = require('fs');
var jsdom = require('jsdom');
var JSDOM = jsdom.JSDOM, VirtualConsole = jsdom.VirtualConsole;

var dist = path.join(__dirname, '..', 'dist', 'jd2cv.html');
if (!fs.existsSync(dist)) { console.error('缺少 dist/jd2cv.html，先运行 node tools/build.js'); process.exit(1); }
var html = fs.readFileSync(dist, 'utf8');

var errors = [];
var vc = new VirtualConsole();
vc.on('jsdomError', function (e) { errors.push('jsdomError: ' + (e.detail || e.message)); });

var dom = new JSDOM(html, {
  runScripts: 'dangerously', url: 'http://localhost/', virtualConsole: vc, pretendToBeVisual: true
});
var window = dom.window;
window.addEventListener('error', function (e) {
  errors.push('window.error: ' + ((e.error && e.error.stack) || e.message));
});

setTimeout(function () {
  var d = window.document;
  function txt(id) { var n = d.getElementById(id); return n ? n.textContent : 'MISSING#' + id; }
  var T = window.JD2CV.Templates, S = window.JD2CV.Store;
  console.log('DIST BOOT      :', window.JD2CV && typeof window.JD2CV.dom.$ === 'function' ? 'OK' : 'FAIL');
  console.log('PILL_NAME      :', txt('pillName'));
  console.log('PAPER html len :', (function () { var n = d.getElementById('paper'); return n ? n.innerHTML.length : 'MISSING'; })());
  console.log('Templates.all  :', T.all().length + ' (期望 6)');
  console.log('TplSwitch btns :', (function () { var n = d.getElementById('tplSwitch'); return n ? n.querySelectorAll('.tpl-btn').length : 'MISSING'; })());

  var renderFail = [];
  T.builtins().forEach(function (t) {
    var html = T.render(t, S.active());
    if (!html || html.length < 20) renderFail.push(t.key);
  });
  console.log('Render builtins:', renderFail.length ? 'FAIL ' + renderFail.join(',') : 'OK');

  T.all().slice(1).forEach(function (t) { window.JD2CV.Preview.setTemplate(t.key); });
  console.log('Switch templates:', S.active().template + ' / ' + T.all().map(function (t) { return t.key; }).join(','));

  var copy = S.duplicateTemplate('social', '冒烟副本');
  console.log('Duplicate       :', copy.key + ' builtin=' + copy.builtin + ' count=' + T.all().length);
  var upd = S.updateTemplate(copy.key, Object.assign({}, copy, { name: '冒烟副本-改' }));
  console.log('UpdateTemplate  :', upd ? 'OK' : 'FAIL');
  var blank = T.blankTemplate();
  var added = S.addTemplate(blank);
  console.log('AddTemplate     :', added.key, 'count=' + T.all().length);
  console.log('RemoveTemplate  :', S.removeTemplate(added.key) ? 'OK' : 'FAIL', 'count=' + T.all().length);
  S.removeTemplate(copy.key);
  console.log('Templates reset :', T.all().length);

  var cust = S.addTemplate({ name: '占位符测试', style: { accent: '#123456' }, sections: [{ type: 'header' }, { type: 'custom', title: '自定义', html: '<p>{{name}}·{{city}}</p>{{skills}}' }] });
  S.active().template = cust.key;
  window.JD2CV.Preview.render();
  var html = d.getElementById('paper').innerHTML;
  console.log('Custom token    :', (html.indexOf('{{') < 0) ? 'OK' : 'FAIL(残留占位符)');

  // AI 代理（Agent）：构建包同样要有完整可用的 Agent
  var A = window.JD2CV.Agent;
  console.log('Agent boot      :', A && typeof A.plan === 'function' ? 'OK' : 'FAIL');
  A.call('get_state').then(function (st) {
    console.log('get_state       :', st.ok ? 'OK' : 'FAIL ' + st.error);
    return A.plan('帮我生成技能关键词');
  }).then(function (p) {
    console.log('mock plan       :', p.actions.length >= 1 ? 'OK -> ' + p.actions[0].tool : 'FAIL(空计划)');
    console.log('--- ERRORS ---');
    if (errors.length) { errors.forEach(function (e) { console.log(e); }); process.exit(1); }
    else { console.log('none'); process.exit(0); }
  }).catch(function (e) {
    console.log('--- ERRORS ---');
    console.log('agent chain error: ' + (e && (e.stack || e.message) || e));
    process.exit(1);
  });
}, 600);

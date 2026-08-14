/* 运行时冒烟测试（源码版）：逐个把 js/*.js 作为独立内联脚本注入，
 * 以便 jsdom 报出准确的行号，定位启动期错误。仅本地验证用。 */
'use strict';
var path = require('path');
var fs = require('fs');
var jsdom = require('jsdom');
var JSDOM = jsdom.JSDOM, VirtualConsole = jsdom.VirtualConsole;

var ROOT = path.join(__dirname, '..');
var html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')
  .replace(/<link[^>]*>/g, '')
  .replace(/<script\s+src="[^"]*"><\/script>/g, '');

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

['core', 'store', 'ai', 'mock', 'jd', 'forms', 'templates', 'preview', 'tplmgr', 'features', 'exporter', 'agent', 'app'].forEach(function (f) {
  var code = fs.readFileSync(path.join(ROOT, 'js', f + '.js'), 'utf8');
  var s = window.document.createElement('script');
  s.textContent = code;
  window.document.body.appendChild(s);
});

setTimeout(function () {
  var d = window.document;
  function txt(id) { var n = d.getElementById(id); return n ? n.textContent : 'MISSING#' + id; }
  var T = window.JD2CV.Templates, S = window.JD2CV.Store;
  console.log('PILL_NAME      :', txt('pillName'));
  console.log('PILL_SUB       :', txt('pillSub'));
  console.log('PANEL_SCROLL   :', (function () { var n = d.getElementById('panelScroll'); return n ? n.children.length : 'MISSING'; })());
  console.log('RAIL items     :', (function () { var n = d.getElementById('sectionNav'); return n ? n.querySelectorAll('.rail-item').length : 'MISSING'; })());
  console.log('WORK items     :', (function () { var n = d.getElementById('workList'); return n ? n.children.length : 'MISSING'; })());
  console.log('JD source      :', txt('jdSource'));
  console.log('THEME attr     :', d.documentElement.getAttribute('data-theme') || '(none)');
  console.log('PAPER html len :', (function () { var n = d.getElementById('paper'); return n ? n.innerHTML.length : 'MISSING'; })());
  console.log('Templates.all  :', T.all().length + ' (期望 6)');
  console.log('TplSwitch btns :', (function () { var n = d.getElementById('tplSwitch'); return n ? n.querySelectorAll('.tpl-btn').length : 'MISSING'; })());

  // 每个内置模板都能渲染出非空纸张
  var renderFail = [];
  T.builtins().forEach(function (t) {
    var html = T.render(t, S.active());
    if (!html || html.length < 20) renderFail.push(t.key);
  });
  console.log('Render builtins:', renderFail.length ? 'FAIL ' + renderFail.join(',') : 'OK');

  // 切换模板写进档案
  T.all().slice(1).forEach(function (t) {
    window.JD2CV.Preview.setTemplate(t.key);
  });
  console.log('Switch templates:', S.active().template + ' / ' + T.all().map(function (t) { return t.key; }).join(','));

  // 复制内置 → 自定义；保存；再删除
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

  // 自定义模板渲染 + token 占位符
  var cust = S.addTemplate({ name: '占位符测试', style: { accent: '#123456' }, sections: [{ type: 'header' }, { type: 'custom', title: '自定义', html: '<p>{{name}}·{{city}}</p>{{skills}}' }] });
  S.active().template = cust.key;
  window.JD2CV.Preview.render();
  var html = d.getElementById('paper').innerHTML;
  console.log('Custom token    :', (html.indexOf('{{') < 0) ? 'OK' : 'FAIL(残留占位符)');

  // AI 代理（Agent）：工具注册、单动作执行、Apply 隔离错误、mock plan
  var A = window.JD2CV.Agent;
  console.log('Agent tools     :', A.listTools().length + ' 个 (期望 26)');
  A.call('get_state').then(function (st) {
    console.log('get_state       :', st.ok ? 'OK' : 'FAIL ' + st.error);
    return A.call('work.update', { index: 1, desc: 'agent 冒烟条目' });
  }).then(function (r) {
    console.log('work.update     :', r.ok ? 'OK' : 'FAIL ' + r.error);
    return A.call('work.update', { index: 99, desc: 'x' });
  }).then(function (r) {
    console.log('bad index guard :', !r.ok && /序号/.test(r.error) ? 'OK' : 'FAIL');
    return A.call('no_such_tool', {});
  }).then(function (r) {
    console.log('unknown tool    :', !r.ok ? 'OK' : 'FAIL');
    return A.call('template.update', {
      accent: '#2b6cb0', nameSize: 26,
      sections: [{ type: 'header' }, { type: 'summary', title: '个人概述' }, { type: 'custom', title: '附加信息', html: '<p>{{name}}</p>' }]
    });
  }).then(function (r) {
    console.log('tpl.update      :', r.ok ? 'OK (' + r.data.name + ', sections=' + T.get(T.all()[T.all().length - 1].key).sections.length + ')' : 'FAIL ' + r.error);
    return A.call('template.apply', { key: 'social' });
  }).then(function (r) {
    console.log('tpl.apply       :', r.ok ? 'OK' : 'FAIL ' + r.error);
    return A.call('jd.parse', { text: '岗位名称高级后端开发工程师\n薪资范围 25K-35K\n岗位职责\n1、负责订单核心系统的架构设计与开发\n2、主导高并发、微服务架构优化，使用 Spring Cloud、Redis、Kafka 提升系统稳定性\n任职要求\n本科以上学历，5 年以上 Java 开发经验，熟悉 MySQL 优化与分布式事务' });
  }).then(function (r) {
    var jd = window.JD2CV.Store.active().jd;
    console.log('jd.parse        :', (r.ok && /高级后端/.test(jd.title)) ? 'OK (' + jd.title + ')' : 'FAIL ' + (r.error || 'title 未解析'));
    return A.plan('岗位职责 负责订单核心系统架构设计与开发，要求精通 Java、Spring Cloud、Redis');
  }).then(function () {
    return A.call('jd.parse', {});   // 省略 text，走 lastUserText 兜底
  }).then(function (r) {
    console.log('jd.parse noecho :', (r.ok && window.JD2CV.Store.active().jd.rawText.trim()) ? 'OK (text 兜底生效)' : 'FAIL ' + (r.error || 'rawText 未写入'));
    return A.apply([
      { tool: 'work.update', params: { index: 1, company: 'AI 测试公司' } },
      { tool: 'bad_action', params: {} },
      { tool: 'work.update', params: { index: 1, title: '后端工程师-代理' } }
    ]);
  }).then(function (res) {
    console.log('apply isolated  :', res.applied.length + '/' + res.total + ' applied, failed=' + res.failed.length, '(期望 2 成功 1 失败)');
    return A.plan('帮我生成个人简介');
  }).then(function (p) {
    console.log('mock plan       :', p.actions.length >= 1 ? 'OK -> ' + p.actions[0].tool : 'FAIL(空计划)');
    console.log('import API      :', (typeof A.openImport === 'function' && typeof A.importRun === 'function') ? 'OK' : 'FAIL');
    return A.importRun({ text: '重构简历' });
  }).then(function (r) {
    console.log('importRun mock  :', r.actions.length >= 1 ? 'OK -> ' + r.actions[0].tool : 'FAIL(空计划)');
    console.log('--- ERRORS ---');
    if (errors.length) { errors.forEach(function (e) { console.log(e); }); process.exit(1); }
    else { console.log('none'); process.exit(0); }
  }).catch(function (e) {
    console.log('--- ERRORS ---');
    console.log('agent chain error: ' + (e && (e.stack || e.message) || e));
    process.exit(1);
  });
}, 600);

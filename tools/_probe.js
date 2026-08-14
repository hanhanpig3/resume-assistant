/* 探测单文件构建物在 jsdom 中的真实解析情况 */
'use strict';
var path = require('path'), fs = require('fs');
var jsdom = require('jsdom');
var JSDOM = jsdom.JSDOM, VirtualConsole = jsdom.VirtualConsole;
var html = fs.readFileSync(path.join(__dirname, '..', 'dist', 'jd2cv.html'), 'utf8');

var errors = [];
var vc = new VirtualConsole();
vc.on('jsdomError', function (e) { errors.push('jsdomError: ' + (e.detail || e.message)); });

var dom = new JSDOM(html, { runScripts: 'dangerously', url: 'http://localhost/', virtualConsole: vc, pretendToBeVisual: true });
var window = dom.window;
window.addEventListener('error', function (e) { errors.push('window.error: ' + ((e.error && e.error.stack) || e.message)); });

setTimeout(function () {
  var d = window.document;
  console.log('typeof JD2CV      :', typeof window.JD2CV);
  console.log('typeof JD2CV.dom :', window.JD2CV && typeof window.JD2CV.dom);
  console.log('active name      :', window.JD2CV && window.JD2CV.Store && window.JD2CV.Store.active().name);
  console.log('document length  :', d.documentElement.outerHTML.length);
  var ids = ['btnProfile','btnHelp','btnSettings','btnLoadDemo','btnTheme','panelScroll','previewScroll','progressBar','sectionNav','tabbar','sheetMask','pillName','paper','workList'];
  ids.forEach(function (id) {
    var n = d.getElementById(id);
    console.log('  #' + id + ' : ' + (n ? 'OK' : 'NULL'));
  });
  console.log('html has </html> :', /<\/html>\s*$/.test(html.trim()));
  console.log('errors           :', errors.length ? errors : 'none');
  process.exit(0);
}, 600);

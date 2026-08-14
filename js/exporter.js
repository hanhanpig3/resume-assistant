/* =========================================================
 * exporter.js —— 导出层
 *   1. 纯文本（投递到网页表单 / 邮件正文最省事）
 *   2. Markdown（可再导入 Typora / Obsidian 排版）
 *   3. PDF（走浏览器打印，@media print 已做 A4 适配）
 *   4. JSON 备份 / 恢复（换电脑迁移全部档案）
 * ========================================================= */
(function (global) {
  'use strict';

  var App = global.JD2CV;
  var $ = App.dom.$, el = App.dom.el;
  var util = App.util, ui = App.ui;

  function head(p) {
    var b = p.basics;
    return [b.name || '姓名', b.jobTarget ? '求职意向：' + b.jobTarget : '',
      [b.phone, b.email, b.city, b.years ? '经验 ' + b.years : '', b.salary ? '期望 ' + b.salary : '', b.extra]
        .filter(util.nonEmpty).join(' | ')].filter(util.nonEmpty);
  }

  /* ---------------- 纯文本 ---------------- */
  function toText(p) {
    var L = [];
    L.push.apply(L, head(p));
    L.push('');
    function block(title, body) {
      if (!body || !body.length) return;
      L.push('【' + title + '】');
      L.push.apply(L, body);
      L.push('');
    }
    block('个人概述', p.basics.summary ? [p.basics.summary] : []);

    var work = [];
    (p.work || []).forEach(function (w) {
      if (!w.company && !w.title) return;
      work.push([w.company, w.title, util.joinBy([w.start, w.end], ' - ')].filter(util.nonEmpty).join('  |  '));
      util.lines(w.desc || w.raw).forEach(function (s) { work.push('  · ' + s); });
      work.push('');
    });
    block('工作经历', work);

    var prj = [];
    (p.project || []).forEach(function (x) {
      if (!x.name) return;
      prj.push([x.name, x.role, util.joinBy([x.start, x.end], ' - ')].filter(util.nonEmpty).join('  |  '));
      if (x.stack) prj.push('  技术栈：' + x.stack);
      util.lines(x.desc || x.raw).forEach(function (s) { prj.push('  · ' + s); });
      prj.push('');
    });
    block('项目经历', prj);

    block('专业技能', util.lines(p.skills));
    block('教育背景', (p.edu || []).filter(function (e) { return e.school; }).map(function (e) {
      return [e.school, e.major, e.degree, util.joinBy([e.start, e.end], ' - '), e.extra].filter(util.nonEmpty).join('  |  ');
    }));
    block('证书荣誉', util.lines(p.certs));
    return L.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  /* ---------------- Markdown ---------------- */
  function toMarkdown(p) {
    var b = p.basics, L = [];
    L.push('# ' + (b.name || '姓名'));
    var meta = [b.phone, b.email, b.city, b.years ? '经验 ' + b.years : '', b.salary ? '期望 ' + b.salary : '', b.extra].filter(util.nonEmpty);
    if (meta.length) L.push('', meta.join(' · '));
    if (b.jobTarget) L.push('', '> 求职意向：**' + b.jobTarget + '**');
    if (b.summary) L.push('', '## 个人概述', '', b.summary);

    if ((p.work || []).some(function (w) { return w.company || w.title; })) {
      L.push('', '## 工作经历');
      p.work.forEach(function (w) {
        if (!w.company && !w.title) return;
        L.push('', '### ' + (w.company || '') + (w.title ? ' | ' + w.title : '') + '　`' + util.joinBy([w.start, w.end], ' - ') + '`');
        if (w.dept || w.city) L.push('', '*' + util.joinBy([w.dept, w.city]) + '*');
        L.push('');
        util.lines(w.desc || w.raw).forEach(function (s) { L.push('- ' + s); });
      });
    }
    if ((p.project || []).some(function (x) { return x.name; })) {
      L.push('', '## 项目经历');
      p.project.forEach(function (x) {
        if (!x.name) return;
        L.push('', '### ' + x.name + (x.role ? ' | ' + x.role : '') + '　`' + util.joinBy([x.start, x.end], ' - ') + '`');
        if (x.stack) L.push('', '*技术栈：' + x.stack + '*');
        L.push('');
        util.lines(x.desc || x.raw).forEach(function (s) { L.push('- ' + s); });
      });
    }
    if (p.skills) {
      L.push('', '## 专业技能', '');
      util.lines(p.skills).forEach(function (s) { L.push('- ' + s); });
    }
    if ((p.edu || []).some(function (e) { return e.school; })) {
      L.push('', '## 教育背景', '');
      p.edu.forEach(function (e) {
        if (!e.school) return;
        L.push('- **' + e.school + '**　' + util.joinBy([e.major, e.degree], ' ') + '　`' + util.joinBy([e.start, e.end], ' - ') + '`'
          + (e.extra ? '\n  - ' + e.extra : ''));
      });
    }
    if (p.certs) {
      L.push('', '## 证书荣誉', '');
      util.lines(p.certs).forEach(function (s) { L.push('- ' + s); });
    }
    return L.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  function fileBase(p) {
    var b = p.basics;
    return [b.name || '简历', b.jobTarget || p.name].filter(util.nonEmpty).join('-').replace(/[\\/:*?"<>|]/g, '');
  }

  /* ---------------- 打印 ---------------- */
  function printPdf() {
    var prev = document.body.dataset.tab;
    document.body.dataset.tab = 'preview';   // 移动端确保在预览态，桌面端无影响
    ui.toast('在打印对话框中选择「另存为 PDF」，边距设为默认即可', 'ok', 3200);
    setTimeout(function () {
      global.print();
      document.body.dataset.tab = prev;
    }, 260);
  }

  /* ---------------- 导出面板 ---------------- */
  function openPanel() {
    var p = App.Store.active();
    var body = el('div');
    body.appendChild(el('div.notice', {
      html: 'PDF 走浏览器打印（已做 A4 适配）；Markdown 适合二次排版；JSON 用于换设备迁移全部档案。'
    }));

    var rows = [
      ['复制纯文本简历', '适合粘贴到招聘网站的在线表单', function () {
        util.copy(toText(p)).then(function (ok) { ui.toast(ok ? '纯文本已复制' : '复制失败', ok ? 'ok' : 'err'); });
      }],
      ['下载 Markdown', fileBase(p) + '.md', function () {
        util.download(fileBase(p) + '.md', toMarkdown(p), 'text/markdown');
        ui.toast('已下载 Markdown', 'ok');
      }],
      ['打印 / 导出 PDF', '选择「另存为 PDF」', function () { printPdf(); }],
      ['导出全部档案（JSON 备份）', '含所有简历版本与 JD 记录', function () {
        util.download('resumate-backup-' + new Date().toISOString().slice(0, 10) + '.json', App.Store.exportJSON(), 'application/json');
        ui.toast('备份已下载', 'ok');
      }],
      ['从 JSON 恢复', '会覆盖当前全部数据', function () { importJson(); }]
    ];

    rows.forEach(function (r) {
      var item = el('div', {
        style: 'display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 0;border-bottom:1px solid var(--line)'
      }, [
        el('div', null, [
          el('div', { text: r[0], style: 'font-size:13.5px;font-weight:500' }),
          el('div', { text: r[1], style: 'font-size:12px;color:var(--muted);margin-top:2px' })
        ]),
        el('button.btn.btn-mini', { text: '执行', onclick: r[2] })
      ]);
      body.appendChild(item);
    });

    ui.modal({ title: '导出与备份', body: body, buttons: [{ text: '关闭', type: 'ghost' }] });
  }

  function importJson() {
    var input = el('input', { type: 'file', accept: '.json,application/json' });
    input.style.display = 'none';
    document.body.appendChild(input);
    input.addEventListener('change', function () {
      var f = input.files[0]; if (!f) return;
      var fr = new FileReader();
      fr.onload = function () {
        try {
          App.Store.importJSON(fr.result);
          ui.toast('恢复成功', 'ok');
          global.location.reload();
        } catch (e) { ui.toast('恢复失败：' + e.message, 'err', 4000); }
      };
      fr.readAsText(f, 'utf-8');
      input.remove();
    });
    input.click();
  }

  App.Exporter = {
    init: function () { $('#btnExport').addEventListener('click', openPanel); },
    toText: toText, toMarkdown: toMarkdown, printPdf: printPdf, openPanel: openPanel
  };

})(window);

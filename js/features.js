/* =========================================================
 * features.js —— AI 能力面板
 *   ① JD 匹配分析报告   ② 简历风险自检   ③ 面试辅助工具
 * 所有报告结果都会存入 profile.reports，切换档案 / 刷新页面不丢。
 * ========================================================= */
(function (global) {
  'use strict';

  var App = global.JD2CV;
  var $ = App.dom.$, el = App.dom.el;
  var util = App.util, esc = util.esc, ui = App.ui;

  /** 极简 markdown：**加粗** */
  function fmt(s) {
    return esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  }
  function ringColor(v) {
    return v >= 80 ? '#3d7a5c' : v >= 65 ? '#31566f' : v >= 50 ? '#a8762f' : '#a04a44';
  }
  function requireJd() {
    var p = App.Store.active();
    if (!App.Forms.hasJd(p)) {
      ui.toast('请先在「岗位 JD」中解析或粘贴岗位信息', 'warn', 3200);
      App.App.goSection('sec-jd');
      return null;
    }
    return p;
  }
  function busyBtn(btn, text) {
    var old = btn.textContent;
    btn.disabled = true; btn.textContent = text;
    return function () { btn.disabled = false; btn.textContent = old; };
  }
  function reportTools(host, getText, filename) {
    host.appendChild(el('div.report-tools', null, [
      el('button.btn.btn-mini', {
        text: '复制报告', onclick: function () {
          util.copy(getText()).then(function (ok) { ui.toast(ok ? '已复制到剪贴板' : '复制失败', ok ? 'ok' : 'err'); });
        }
      }),
      el('button.btn.btn-mini', {
        text: '导出 Markdown', onclick: function () { util.download(filename, getText(), 'text/markdown'); }
      })
    ]));
  }

  /* ============================================================
   * ① 匹配分析
   * ============================================================ */
  function renderMatch(r) {
    var host = $('#matchReport');
    host.innerHTML = '';
    if (!r) { host.innerHTML = '<p class="empty">尚未生成报告。请先在「岗位 JD」中获取岗位信息。</p>'; return; }

    var jd = App.Store.active().jd;
    var board = el('div.score-board');
    var ring = el('div.score-ring', { style: '--val:' + r.score + ';--ring-color:' + ringColor(r.score) }, [
      el('b', { text: String(r.score), style: 'color:' + ringColor(r.score) }),
      el('span', { text: '匹配分' })
    ]);
    board.appendChild(ring);
    var meta = el('div.score-meta', null, [
      el('h4', { text: (jd.title || '目标岗位') + (jd.company ? ' · ' + jd.company : '') }),
      el('p', { text: r.level || '' })
    ]);
    if (r.dimensions && r.dimensions.length) {
      var dl = el('div', { style: 'margin-top:10px;display:flex;flex-wrap:wrap;gap:6px' });
      r.dimensions.forEach(function (d) {
        dl.appendChild(el('span.chip' + (d.score >= 75 ? '.dim-high' : d.score >= 55 ? '.dim-mid' : '.dim-low'), {
          text: d.name + ' ' + d.score,
          title: d.note || ''
        }));
      });
      meta.appendChild(dl);
    }
    board.appendChild(meta);
    host.appendChild(board);

    function block(cls, title, items, isObj) {
      if (!items || !items.length) return;
      var b = el('div.report-block' + cls, null, [
        el('h4', null, [el('span.dot'), el('span', { text: title + '（' + items.length + '）' })])
      ]);
      var ul = el('ul');
      items.forEach(function (it) {
        ul.appendChild(el('li', {
          html: isObj ? ('<b>' + esc(it.target || '') + '</b>：' + fmt(it.action || '')) : fmt(it)
        }));
      });
      b.appendChild(ul);
      host.appendChild(b);
    }
    block('.ok', '现有优势', r.strengths);
    block('.bad', '短板缺失项', r.gaps);
    block('', '针对性修改建议', r.suggestions, true);

    if (r.keywords) {
      var kb = el('div.report-block', null, [el('h4', null, [el('span.dot'), el('span', { text: 'ATS 关键词覆盖' })])]);
      var body = el('div', { style: 'padding:12px' });
      var c1 = el('div.chips');
      (r.keywords.hit || []).forEach(function (k) { c1.appendChild(el('span.chip.hit', { text: '✓ ' + k })); });
      (r.keywords.miss || []).forEach(function (k) { c1.appendChild(el('span.chip.miss', { text: '✕ ' + k })); });
      body.appendChild(c1);
      kb.appendChild(body); host.appendChild(kb);
    }

    reportTools(host, function () { return matchToMd(r); }, 'JD匹配分析报告.md');
  }

  function matchToMd(r) {
    var jd = App.Store.active().jd;
    var L = ['# JD 匹配分析报告', '', '- 岗位：' + (jd.title || '-'), '- 匹配得分：**' + r.score + '/100**', '- 结论：' + (r.level || ''), ''];
    if (r.dimensions) {
      L.push('## 维度评分', '', '| 维度 | 得分 | 说明 |', '| --- | --- | --- |');
      r.dimensions.forEach(function (d) { L.push('| ' + d.name + ' | ' + d.score + ' | ' + (d.note || '') + ' |'); });
      L.push('');
    }
    ['strengths|## 现有优势', 'gaps|## 短板缺失项'].forEach(function (pair) {
      var k = pair.split('|')[0], t = pair.split('|')[1];
      if (r[k] && r[k].length) { L.push(t, ''); r[k].forEach(function (s) { L.push('- ' + s); }); L.push(''); }
    });
    if (r.suggestions && r.suggestions.length) {
      L.push('## 针对性修改建议', '');
      r.suggestions.forEach(function (s, i) { L.push((i + 1) + '. **' + (s.target || '') + '**：' + (s.action || '')); });
      L.push('');
    }
    if (r.keywords) {
      L.push('## ATS 关键词', '', '- 已命中：' + (r.keywords.hit || []).join('、'), '- 待补充：' + (r.keywords.miss || []).join('、'));
    }
    return L.join('\n');
  }

  function runMatch(btn) {
    var p = requireJd(); if (!p) return;
    var done = busyBtn(btn, '分析中…');
    $('#matchReport').innerHTML = '<p class="empty">AI 正在逐条比对简历与岗位要求…</p>';
    App.AI.run('match', { profile: p, jd: p.jd })
      .then(function (r) {
        p.reports.match = r; App.Store.commit('report');
        renderMatch(r);
        ui.toast('匹配报告已生成', 'ok');
      })
      .catch(function (e) {
        $('#matchReport').innerHTML = '<p class="empty">生成失败：' + esc(e.message || e) + '</p>';
        ui.toast('分析失败：' + (e.message || e), 'err', 4200);
      })
      .then(done);
  }

  /* ============================================================
   * ② 风险自检
   * ============================================================ */
  var LEVEL_MAP = { high: { t: '严重', c: 'bad' }, mid: { t: '建议', c: 'warn' }, low: { t: '优化', c: '' } };

  function renderAudit(r) {
    var host = $('#auditReport');
    host.innerHTML = '';
    if (!r) { host.innerHTML = '<p class="empty">尚未自检。</p>'; return; }

    var counts = { high: 0, mid: 0, low: 0 };
    (r.issues || []).forEach(function (i) { counts[i.level] = (counts[i.level] || 0) + 1; });

    var board = el('div.score-board', null, [
      el('div.score-ring', { style: '--val:' + r.score + ';--ring-color:' + ringColor(r.score) }, [
        el('b', { text: String(r.score), style: 'color:' + ringColor(r.score) }),
        el('span', { text: '健康分' })
      ]),
      el('div.score-meta', null, [
        el('h4', { text: '共发现 ' + (r.issues || []).length + ' 个问题' }),
        el('p', { text: '严重 ' + counts.high + ' · 建议 ' + counts.mid + ' · 优化 ' + counts.low + '。优先解决"严重"级别，它们会直接导致简历被刷。' })
      ])
    ]);
    host.appendChild(board);

    ['high', 'mid', 'low'].forEach(function (lv) {
      var list = (r.issues || []).filter(function (i) { return i.level === lv; });
      if (!list.length) return;
      var meta = LEVEL_MAP[lv];
      var b = el('div.report-block' + (meta.c ? '.' + meta.c : ''), null, [
        el('h4', null, [el('span.dot'), el('span', { text: meta.t + '（' + list.length + '）' })])
      ]);
      var ul = el('ul');
      list.forEach(function (it) {
        ul.appendChild(el('li', {
          html: '<b>' + esc(it.where || '') + '</b>：' + fmt(it.problem || '')
            + '<br><span style="color:var(--ok)">→ ' + fmt(it.fix || '') + '</span>'
        }));
      });
      b.appendChild(ul); host.appendChild(b);
    });

    reportTools(host, function () { return auditToMd(r); }, '简历自检报告.md');
  }

  function auditToMd(r) {
    var L = ['# 简历风险自检报告', '', '健康分：**' + r.score + '/100**', ''];
    ['high', 'mid', 'low'].forEach(function (lv) {
      var list = (r.issues || []).filter(function (i) { return i.level === lv; });
      if (!list.length) return;
      L.push('## ' + LEVEL_MAP[lv].t, '');
      list.forEach(function (it) { L.push('- **' + (it.where || '') + '**：' + (it.problem || '') + '\n  - 建议：' + (it.fix || '')); });
      L.push('');
    });
    return L.join('\n');
  }

  function runAudit(btn) {
    var p = App.Store.active();
    var done = busyBtn(btn, '扫描中…');
    $('#auditReport').innerHTML = '<p class="empty">正在逐段扫描简历表述…</p>';
    App.AI.run('audit', { profile: p })
      .then(function (r) { p.reports.audit = r; App.Store.commit('report'); renderAudit(r); ui.toast('自检完成', 'ok'); })
      .catch(function (e) {
        $('#auditReport').innerHTML = '<p class="empty">自检失败：' + esc(e.message || e) + '</p>';
        ui.toast('自检失败：' + (e.message || e), 'err', 4200);
      })
      .then(done);
  }

  /* ============================================================
   * ③ 面试工具
   * ============================================================ */
  var TOOL_TITLE = { intro1: '1 分钟自我介绍', intro3: '3 分钟自我介绍', qa: '高频面试题 + 答题思路' };

  function renderTools(tools) {
    var host = $('#toolReport');
    host.innerHTML = '';
    var keys = Object.keys(tools || {}).filter(function (k) { return tools[k]; });
    if (!keys.length) { host.innerHTML = '<p class="empty">尚未生成内容。</p>'; return; }

    keys.forEach(function (k) {
      var data = tools[k];
      var b = el('div.report-block', null, [el('h4', null, [el('span.dot'), el('span', { text: TOOL_TITLE[k] || k })])]);
      if (k === 'qa') {
        var wrap = el('div');
        (data.items || []).forEach(function (it, i) {
          wrap.appendChild(el('div.qa-item', null, [
            el('div.qa-q', { text: 'Q' + (i + 1) + '. ' + it.q }),
            el('div.qa-a', { text: it.a })
          ]));
        });
        b.appendChild(wrap);
      } else {
        b.appendChild(el('div.report-body', { text: String(data) }));
      }
      host.appendChild(b);
    });
    reportTools(host, function () { return toolsToMd(tools); }, '面试辅助材料.md');
  }

  function toolsToMd(tools) {
    var L = ['# 面试辅助材料', ''];
    Object.keys(tools).forEach(function (k) {
      if (!tools[k]) return;
      L.push('## ' + (TOOL_TITLE[k] || k), '');
      if (k === 'qa') (tools[k].items || []).forEach(function (it, i) { L.push('**Q' + (i + 1) + '. ' + it.q + '**', '', it.a, ''); });
      else L.push(String(tools[k]), '');
    });
    return L.join('\n');
  }

  function runTool(kind, btn) {
    var p = App.Store.active();
    if (!App.Forms.hasJd(p)) ui.toast('未检测到岗位 JD，将只依据简历生成（建议先解析 JD）', 'warn', 3000);
    var done = busyBtn(btn, '生成中…');
    App.AI.run('interview', { kind: kind, profile: p, jd: p.jd })
      .then(function (r) {
        p.reports.tools = p.reports.tools || {};
        p.reports.tools[kind] = r;
        App.Store.commit('report');
        renderTools(p.reports.tools);
        ui.toast(TOOL_TITLE[kind] + ' 已生成', 'ok');
      })
      .catch(function (e) { ui.toast('生成失败：' + (e.message || e), 'err', 4200); })
      .then(done);
  }

  /* ---------------- 初始化 ---------------- */
  function init() {
    $('#btnMatch').addEventListener('click', function () { runMatch(this); });
    $('#btnMatchClear').addEventListener('click', function () {
      App.Store.active().reports.match = null; App.Store.commit('report'); renderMatch(null);
    });
    $('#btnAudit').addEventListener('click', function () { runAudit(this); });
    $('#btnAuditClear').addEventListener('click', function () {
      App.Store.active().reports.audit = null; App.Store.commit('report'); renderAudit(null);
    });
    App.dom.delegate($('#sec-interview'), 'click', '[data-tool]', function () { runTool(this.dataset.tool, this); });
    $('#btnToolClear').addEventListener('click', function () {
      App.Store.active().reports.tools = {}; App.Store.commit('report'); renderTools({});
    });
    App.Features.syncReports();
  }

  App.Features = {
    init: init,
    syncReports: function () {
      var r = App.Store.active().reports || {};
      renderMatch(r.match); renderAudit(r.audit); renderTools(r.tools || {});
    },
    matchToMd: matchToMd, auditToMd: auditToMd, toolsToMd: toolsToMd
  };

})(window);

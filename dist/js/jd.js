/* =========================================================
 * jd.js —— 岗位 JD 获取模块
 *
 * 纯手动模式：用户在招聘 App 内复制岗位描述，粘贴到文本框，
 * 一键交给结构化抽取（真 AI 或本地 mock 引擎）得到 title /
 * salary / city / hard / duties / skills / keywords，可手动修正。
 * ========================================================= */
(function (global) {
  'use strict';

  var App = global.JD2CV;
  var $ = App.dom.$, $$ = App.dom.$$, el = App.dom.el;
  var util = App.util, ui = App.ui;

  /* ---------------- 结果渲染 ---------------- */
  function renderResult() {
    var jd = App.Store.active().jd;
    var box = $('#jdResult');
    var has = jd.title || jd.duties || jd.skills || jd.rawText;
    box.hidden = !has;
    if (!has) return;

    ['company', 'title', 'salary', 'city', 'hard', 'duties', 'skills'].forEach(function (k) {
      var n = $('[data-jd="' + k + '"]');
      if (n && document.activeElement !== n) n.value = jd[k] || '';
    });
    $('#jdSource').textContent = jd.source || '手动';
    var mirror = $('#jdRawMirror');
    if (mirror && document.activeElement !== mirror) mirror.value = jd.rawText || '';

    var chips = $('#jdKeywords');
    chips.innerHTML = '';
    (jd.keywords || []).forEach(function (k) { chips.appendChild(el('span.chip', { text: k })); });
    if (jd.keywords && jd.keywords.length) {
      chips.appendChild(el('span.mini-hint', { text: '← 这些词建议原样出现在简历里（ATS 匹配）' }));
    }
  }

  /* ---------------- 结构化提取 ---------------- */
  function extractStructured(text, sourceLabel) {
    return App.AI.run('jdExtract', { text: text }).then(function (r) {
      var p = App.Store.active();
      p.jd = Object.assign(App.Store.emptyJd(), {
        url: p.jd.url || '',
        source: sourceLabel,
        rawText: text,
        company: r.company || '', title: r.title || '', salary: r.salary || '', city: r.city || '',
        hard: r.hard || '', duties: r.duties || '', skills: r.skills || '',
        keywords: r.keywords || []
      });
      App.Store.commit('jd');
      renderResult();
      $('#jdResult').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      ui.toast('JD 解析完成，可手动修正后再做匹配分析', 'ok');
      return r;
    });
  }

  /* ---------------- 主流程 ---------------- */
  var busy = false;
  function parseFromText() {
    if (busy) return;
    var text = $('#jdRaw').value.trim();
    if (text.length < 20) { ui.toast('请先粘贴岗位 JD 文本（至少 20 字）', 'warn'); return; }
    busy = true;
    var btn = $('#btnParseText');
    btn.disabled = true; btn.textContent = '提取中…';
    extractStructured(text, '手动粘贴')
      .catch(function (e) { ui.toast('提取失败：' + (e.message || e), 'err', 4000); })
      .then(function () {
        busy = false;
        btn.disabled = false; btn.textContent = '结构化提取';
      });
  }

  /* ---------------- 初始化 ---------------- */
  function init() {
    $('#btnParseText').addEventListener('click', parseFromText);
    $('#btnPasteJd').addEventListener('click', function () {
      util.readClipboard().then(function (t) { $('#jdRaw').value = t; ui.toast('已读取剪贴板，点击「结构化提取」'); })
        .catch(function (e) { ui.toast(e.message, 'warn'); });
    });
    $('#btnClearJd').addEventListener('click', function () { $('#jdRaw').value = ''; });

    $('#btnJdReset').addEventListener('click', function () {
      ui.confirm('重新解析', '将清空当前岗位 JD 结构化结果，确定吗？', function () {
        App.Store.active().jd = App.Store.emptyJd();
        App.Store.commit('jd'); renderResult();
      });
    });
    $('#btnJdCollapse').addEventListener('click', function () {
      var d = $('#jdRawBox'); d.open = !d.open;
      this.textContent = d.open ? '收起原文' : '折叠原文';
    });
    $('#btnGoMatch').addEventListener('click', function () {
      App.App.goSection('sec-match'); $('#btnMatch').click();
    });

    // 结构化字段可手动修正
    ['company', 'title', 'salary', 'city', 'hard', 'duties', 'skills'].forEach(function (k) {
      var n = $('[data-jd="' + k + '"]');
      n.addEventListener('input', util.debounce(function () {
        App.Store.active().jd[k] = n.value; App.Store.commit('jd-edit');
      }, 350));
    });
    $('#jdRawMirror').addEventListener('input', util.debounce(function () {
      App.Store.active().jd.rawText = this.value; App.Store.commit('jd-edit');
    }, 400));
  }

  App.JD = {
    init: init, render: renderResult
  };

})(window);

/* =========================================================
 * preview.js —— 简历实时预览（纸张外壳 / 模板切换 / 缩放 / 打印）
 * 模板结构与渲染已迁移到 templates.js：
 *   - App.Templates.get(key) 获取模板（内置或自定义）
 *   - App.Templates.render(tpl, profile) 生成纸张内部 HTML
 *   - 样式由 paper 上的 CSS 变量 + tpl-h-* / tpl-ts-* 类驱动
 * 本文件职责：
 *   - 切换模板按钮（动态渲染）
 *   - 草稿预览（模板编辑器调用 App.Preview.previewDraft）
 *   - 缩放 / 自适应 / 打印
 * ========================================================= */
(function (global) {
  'use strict';

  var App = global.JD2CV;
  var $ = App.dom.$, $$ = App.dom.$$, el = App.dom.el;
  var util = App.util;

  var draftTpl = null;      // 模板编辑器的工作副本（非空时优先渲染它）

  /* ---------------- 渲染 ---------------- */
  function renderInto(tpl, p) {
    var paper = $('#paper');
    if (!paper) return;
    var st = tpl.style || {};
    var accent = st.accent || '#a97a45';
    var padCls = st.padding === '40px 44px' ? ' tpl-pad-c' : st.padding === '56px 60px' ? ' tpl-pad-l' : '';
    paper.className = 'paper tpl-' + tpl.key + ' tpl-h-' + (st.header || 'left') + ' tpl-ts-' + (st.titleStyle || 'bar') + padCls;
    paper.style.setProperty('--tpl-accent', accent);
    paper.style.setProperty('--tpl-ink', st.ink || '#22384b');
    paper.style.setProperty('--tpl-fill', App.Templates.lighten(accent, 0.9));
    paper.style.setProperty('--tpl-name-size', (st.nameSize || 30) + 'px');
    // 注意：不在此设置 transform / padding 的 px 值，缩放与移动端由 zoom/媒体查询接管

    var html = App.Templates.render(tpl, p);
    var empty = !p.basics.name && !p.work.some(function (w) { return w.company; }) && !p.edu.some(function (e) { return e.school; });
    paper.innerHTML = html + (empty
      ? '<p class="rs-empty paper-empty">在左侧填写信息，这里会实时渲染；也可以点「载入示例数据」先看效果。</p>'
      : '');
  }

  function render() {
    var p = App.Store.active();
    var tpl = draftTpl || App.Templates.get(p.template) || App.Templates.get('social');
    renderInto(tpl, p);
    renderSwitch();
  }

  /** 模板切换按钮动态渲染（内置 + 自定义 + 末尾「模板库」按钮） */
  function renderSwitch() {
    var host = $('#tplSwitch');
    if (!host) return;
    var cur = draftTpl ? draftTpl.key : App.Store.active().template;
    host.innerHTML = '';
    App.Templates.all().forEach(function (t) {
      host.appendChild(el('button.tpl-btn' + (t.key === cur ? '.is-active' : ''), {
        'data-tpl': t.key, text: t.name, title: t.desc || t.name
      }));
    });
    host.appendChild(el('button.tpl-btn.tpl-btn-more', { 'data-action': 'manage', text: '＋', title: '模板库 / 新建模板' }));
  }

  function setTemplate(key) {
    if (!App.Templates.get(key)) return;
    App.Store.active().template = key;
    App.Store.commit('template');
    App.ui.toast('已切换为「' + App.Templates.get(key).name + '」');
  }

  /** 模板编辑器实时预览：传入草稿模板对象 */
  function previewDraft(tpl) { draftTpl = tpl; render(); }
  function clearDraft() { draftTpl = null; }

  /* ---------------- 缩放 ---------------- */
  var zoom = 100;
  function setZoom(v) {
    zoom = util.clamp(Math.round(v), 50, 150);
    var paper = $('#paper');
    if (paper) {
      paper.style.transform = 'scale(' + (zoom / 100) + ')';
      paper.style.marginBottom = (zoom <= 100 ? 0 : (zoom - 100) * 11) + 'px';
    }
    var val = $('#zoomVal');
    if (val) val.textContent = zoom + '%';
  }

  /** 桌面端按右栏宽度自动缩放，避免 794px 纸张始终横向滚动 */
  function fitZoom() {
    if (global.innerWidth <= 860) return;
    var sc = $('#previewScroll');
    if (!sc) return;
    var avail = sc.clientWidth - 44;
    if (avail <= 0) return;
    setZoom(util.clamp(Math.round(avail / 794 * 100), 50, 100));
  }

  /* ---------------- 初始化 ---------------- */
  function init() {
    App.dom.delegate($('#tplSwitch'), 'click', '.tpl-btn', function () {
      if (this.dataset.action === 'manage') { if (App.TplMgr) App.TplMgr.openManager(); return; }
      setTemplate(this.dataset.tpl);
    });
    var mng = $('#btnTplManage');
    if (mng) mng.addEventListener('click', function () { if (App.TplMgr) App.TplMgr.openManager(); });
    var edt = $('#btnTplEdit');
    if (edt) edt.addEventListener('click', function () {
      if (!App.TplMgr) return;
      var cur = App.Templates.get(App.Store.active().template);
      App.TplMgr.openEditor(cur && !cur.builtin ? cur : App.Templates.duplicate(cur.key, '我的自定义'), true);
    });

    var zin = $('#zoomIn'), zout = $('#zoomOut');
    if (zin) zin.addEventListener('click', function () { setZoom(zoom + 10); });
    if (zout) zout.addEventListener('click', function () { setZoom(zoom - 10); });
    var val = $('#zoomVal');
    if (val) val.textContent = zoom + '%';
    $('#btnPrint').addEventListener('click', function () { App.Exporter.printPdf(); });
    render();
    fitZoom();
    global.addEventListener('resize', util.debounce(fitZoom, 200));
  }

  App.Preview = {
    init: init, render: render, renderInto: renderInto,
    previewDraft: previewDraft, clearDraft: clearDraft,
    setTemplate: setTemplate, setZoom: setZoom
  };

})(window);
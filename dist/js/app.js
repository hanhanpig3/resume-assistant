/* =========================================================
 * app.js —— 应用装配层
 * 职责：模块启动顺序、档案切换（药丸弹窗）、Rail/Tab 导航、
 *       深浅色、滚动进度、帮助、移动端分组 Tab 与目录浮层、PWA 注册
 * ========================================================= */
(function (global) {
  'use strict';

  var App = global.JD2CV;
  var $ = App.dom.$, $$ = App.dom.$$, el = App.dom.el;
  var util = App.util, ui = App.ui;

  var THEME_KEY = 'jd2cv.theme';

  /* ---------------- 档案药丸 ---------------- */
  function renderProfilePill() {
    var p = App.Store.active();
    var nameEl = $('#pillName'), subEl = $('#pillSub');
    if (nameEl) nameEl.textContent = p.name || '未命名简历';
    if (subEl) {
      var jd = p.jd;
      subEl.textContent = (jd && (jd.title || jd.rawText)) ? (jd.title || '已绑定岗位') : '未绑定岗位';
    }
  }

  function openProfileModal() {
    var db = App.Store.db();
    var body = el('div');
    var list = el('div.profile-list');
    body.appendChild(list);

    function refresh() {
      list.innerHTML = '';
      App.Store.db().profiles.forEach(function (p) {
        var isActive = p.id === App.Store.active().id;
        var when = new Date(p.updatedAt || Date.now());
        var meta = ((p.jd && (p.jd.title || p.jd.rawText)) ? '已绑定岗位' : '未绑定岗位')
          + ' · ' + (when.getMonth() + 1) + '/' + when.getDate();

        var row = el('div.profile-row' + (isActive ? '.is-active' : ''));
        row.appendChild(el('span.pr-check', { text: isActive ? '✓' : '' }));

        var main = el('div.pr-main', null, [
          el('div.pr-name', { text: p.name }),
          el('div.pr-meta', { text: meta })
        ]);
        main.addEventListener('click', function () { App.Store.switchProfile(p.id); close(); });

        var ops = el('div.pr-ops');
        ops.appendChild(el('button.btn.btn-mini', {
          text: '重命名', onclick: function (e) {
            e.stopPropagation();
            ui.prompt('重命名档案', p.name, function (n) { if (n) { App.Store.renameProfile(p.id, n); refresh(); } });
          }
        }));
        if (db.profiles.length > 1) {
          ops.appendChild(el('button.btn.btn-mini', {
            text: '删除', onclick: function (e) {
              e.stopPropagation();
              ui.confirm('删除档案', '确定删除「' + p.name + '」及其全部内容吗？此操作不可撤销。', function () {
                if (App.Store.removeProfile(p.id)) { ui.toast('已删除'); refresh(); }
              });
            }
          }));
        }
        row.appendChild(main);
        row.appendChild(ops);
        list.appendChild(row);
      });
    }
    refresh();

    var close = ui.modal({
      title: '简历档案', body: body, width: '520px',
      buttons: [
        {
          text: '复制当前', type: 'ghost', onClick: function () {
            var cur = App.Store.active();
            ui.prompt('复制当前档案', cur.name + ' 副本', function (n) {
              if (n) { App.Store.createProfile(n, cur); ui.toast('已复制，可针对新岗位单独改写', 'ok', 3000); refresh(); }
            });
          }
        },
        {
          text: '+ 新建', type: 'primary', onClick: function () {
            ui.prompt('新建简历档案', '', function (n) {
              if (n) { App.Store.createProfile(n); ui.toast('已创建「' + n + '」', 'ok'); refresh(); }
            });
          }
        },
        { text: '关闭', type: 'ghost' }
      ]
    });
  }

  /* ---------------- 导航：Rail + 滚动监听 ---------------- */
  function setActiveRail(id) {
    $$('#sectionNav .rail-item[data-target]').forEach(function (r) {
      r.classList.toggle('is-active', r.dataset.target === id);
    });
  }

  function goSection(id) {
    var node = document.getElementById(id);
    if (!node) return;
    // 移动端：先切到该小节所属分组，否则会被 data-group 过滤隐藏
    if (global.innerWidth <= 860 && node.dataset.group) setTab(node.dataset.group);
    setTimeout(function () {
      node.scrollIntoView({ behavior: global.innerWidth <= 860 ? 'auto' : 'smooth', block: 'start' });
    }, global.innerWidth <= 860 ? 40 : 0);
    setActiveRail(id);
  }

  function bindNav() {
    App.dom.delegate($('#sectionNav'), 'click', '.rail-item', function () {
      if (!this.dataset.target) return;            // 帮助按钮单独处理
      goSection(this.dataset.target);
    });

    if (!('IntersectionObserver' in global)) return;
    var io = new IntersectionObserver(function (entries) {
      var top = entries.filter(function (e) { return e.isIntersecting; })
        .sort(function (a, b) { return a.boundingClientRect.top - b.boundingClientRect.top; })[0];
      if (top) setActiveRail(top.target.id);
    }, { root: $('#panelScroll'), rootMargin: '-8% 0px -72% 0px', threshold: 0 });
    $$('#panelScroll .card[data-group]').forEach(function (c) { io.observe(c); });
  }

  /* ---------------- 移动端：分组 Tab ---------------- */
  function setTab(tab) {
    document.body.dataset.tab = tab;
    $$('#tabbar .tab-item').forEach(function (t) {
      t.classList.toggle('is-active', t.dataset.tab === tab);
    });
  }

  function bindTabbar() {
    App.dom.delegate($('#tabbar'), 'click', '.tab-item', function () {
      var tab = this.dataset.tab, cur = document.body.dataset.tab;
      if (tab === cur) {
        openSectionSheet(tab);                      // 再次点击 → 组内科目标签
      } else {
        setTab(tab);
        if (tab !== 'preview') {
          var first = $('#panelScroll .card[data-group="' + tab + '"]');
          if (first) setTimeout(function () { first.scrollIntoView({ block: 'start' }); }, 30);
        }
      }
    });
  }

  /* 组内科目标签（底部浮层） */
  function openSectionSheet(tab) {
    var mask = $('#sheetMask');
    if (!mask) return;
    var label = { profile: '资料', jd: '岗位', ai: '分析' }[tab] || '目录';
    var sections = $$('#panelScroll .card[data-group="' + tab + '"]');

    var sheet = el('div.sheet');
    var head = el('div.sheet-head', null, [
      el('span', { text: label + ' · 跳转小节' }),
      el('button.icon-btn', { html: '✕', onclick: closeSheet })
    ]);
    var body = el('div.sheet-body');
    sections.forEach(function (sec) {
      var no = sec.querySelector('.card-no');
      var h2 = sec.querySelector('h2');
      var title = (h2 ? h2.textContent : sec.id).replace(/^\s*\d+\s*/, '').trim();
      var item = el('div.sheet-item', {
        onclick: function () { goSection(sec.id); closeSheet(); }
      });
      if (no) item.appendChild(el('span.si-no', { text: no.textContent }));
      item.appendChild(el('span', { text: title }));
      body.appendChild(item);
    });
    sheet.appendChild(head);
    sheet.appendChild(body);
    mask.innerHTML = '';
    mask.appendChild(sheet);
    mask.onclick = function (e) { if (e.target === mask) closeSheet(); };
    mask.classList.add('is-open');

    function closeSheet() { mask.classList.remove('is-open'); mask.onclick = null; }
  }

  /* ---------------- 深浅色 ---------------- */
  function getTheme() {
    var t = localStorage.getItem(THEME_KEY);
    if (t === 'light' || t === 'dark') return t;
    return (global.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
  }
  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    var btn = $('#btnTheme');
    if (btn) btn.title = (t === 'dark' ? '切换为浅色' : '切换为深色');
  }
  function bindTheme() {
    $('#btnTheme').addEventListener('click', function () {
      var cur = document.documentElement.getAttribute('data-theme');
      var next = cur === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
    });
  }

  /* ---------------- 顶部滚动进度条 ---------------- */
  function bindProgress() {
    var bar = $('#progressBar');
    var hideTimer;
    function update() {
      var sc = $('#panelScroll'), pv = $('#previewScroll');
      var box = (sc && sc.offsetParent !== null) ? sc : pv;
      if (!box) return;
      var max = box.scrollHeight - box.clientHeight;
      var pct = max > 0 ? box.scrollTop / max : 0;
      pct = Math.max(0, Math.min(1, pct));
      bar.style.width = (pct * 100).toFixed(1) + '%';
      bar.classList.toggle('is-on', pct > 0.01 && pct < 0.999);
    }
    ['#panelScroll', '#previewScroll'].forEach(function (sel) {
      var n = $(sel);
      if (n) n.addEventListener('scroll', function () {
        update();
        clearTimeout(hideTimer);
        hideTimer = setTimeout(function () { bar.classList.remove('is-on'); }, 700);
      }, { passive: true });
    });
    global.addEventListener('resize', update);
  }

  /* ---------------- 导航项「已填」指示 ---------------- */
  function updateRailState() {
    var p = App.Store.active();
    var hasProfile = !!(p.basics.name
      || (p.work || []).some(function (w) { return w.company || w.desc || w.raw; })
      || (p.project || []).some(function (x) { return x.name; })
      || p.skills);
    var jd = p.jd;
    var hasJd = !!(jd && (jd.title || jd.rawText || jd.duties));
    var r = p.reports || {};
    var hasAi = !!(r.match || r.audit || (r.tools && Object.keys(r.tools).length));
    var states = { profile: hasProfile, jd: hasJd, ai: hasAi };
    $$('#sectionNav .rail-item[data-group]').forEach(function (x) {
      x.classList.toggle('has-data', !!states[x.dataset.group]);
    });
    $$('#tabbar .tab-item[data-tab]').forEach(function (x) {
      x.classList.toggle('has-data', !!states[x.dataset.tab]);
    });
  }

  /* ---------------- 帮助 ---------------- */
  function openHelp() {
    var body = el('div');
    body.innerHTML =
      '<div class="notice">本工具纯前端运行，所有数据仅保存在你本机浏览器，不上传任何服务器。</div>'
      + '<h4>三步出一份像样的简历</h4>'
      + '<p style="font-size:13px;line-height:1.9">'
      + '① <b>基础信息</b>：先填姓名 / 求职意向 / 赛道，点「载入示例」可一键看效果。<br>'
      + '② <b>岗位 JD</b>：粘链接自动解析；失败自动降级到「手动粘贴」。解析后点「立即做匹配分析」。<br>'
      + '③ <b>工作 / 项目</b>：原始描述先口语化写，再点「✦ AI 重构」按 STAR 重写；右侧实时预览。<br>'
      + '</p>'
      + '<h4>电脑快捷键</h4>'
      + '<p style="font-size:13px;line-height:1.9"><kbd>Ctrl</kbd>+<kbd>S</kbd> 手动保存 · 滚轮 / 方向键在编辑区滚动 · 左侧 Rail 跳小节。</p>'
      + '<h4>手机用法</h4>'
      + '<p style="font-size:13px;line-height:1.9">底部 4 个 Tab 切换「资料 / 岗位 / 分析 / 预览」；同一 Tab 再点一次可弹出本组小节目录。<br>'
      + '顶部「导出」可生成 PDF / Markdown；右上角可切换深浅色。</p>'
      + '<h4>接入真实 AI 模型</h4>'
      + '<p style="font-size:13px;line-height:1.9">当前为<b>本地模拟引擎</b>，全流程可跑通但非真 AI。点右上角「设置」填 DeepSeek / OpenRouter 的 Key 即切换为真实模型。</p>';
    ui.modal({ title: '使用帮助', body: body, width: '600px', buttons: [{ text: '知道了', type: 'primary' }] });
  }

  /* ---------------- 设置面板 ---------------- */
  function openSettings() {
    var s = App.Store.settings();
    var body = el('div');

    body.appendChild(el('div.notice', {
      html: '当前为 <b>' + (App.AI.PROVIDERS[s.provider] || {}).label + '</b>。'
        + 'API Key 只保存在你本机 localStorage，不会上传任何服务器；公用电脑请用完清除。'
    }));

    function field(label, node, hint) {
      var f = el('label.field', null, [el('span', { html: label + (hint ? ' <em class="hint">' + hint + '</em>' : '') }), node]);
      body.appendChild(f); return node;
    }

    body.appendChild(el('h4', { text: '① 大模型服务', style: 'font-size:13px;margin:6px 0 10px;color:var(--primary-2)' }));
    var provider = el('select.select');
    Object.keys(App.AI.PROVIDERS).forEach(function (k) {
      provider.appendChild(el('option', { value: k, text: App.AI.PROVIDERS[k].label, selected: k === s.provider ? 'selected' : null }));
    });
    field('服务商', provider);
    var apiBase = field('接口地址', el('input', { value: s.apiBase || '', placeholder: (App.AI.PROVIDERS[s.provider] || {}).base || '' }), '留空使用默认');
    var apiKey = field('API Key', el('input', { value: s.apiKey || '', type: 'password', placeholder: 'sk-...' }));
    var model = field('模型名', el('input', { value: s.model || '', placeholder: (App.AI.PROVIDERS[s.provider] || {}).model || '' }));
    var temp = field('温度', el('input', { value: s.temperature, type: 'number', step: '0.1', min: '0', max: '2' }), '0.2 保守 / 0.8 发散');
    var mmCb = el('input', { type: 'checkbox' });
    mmCb.checked = App.AI.supportsVision();
    field('模型支持图片识别（多模态）', el('div.agent-opt', { style: 'margin:0' }, [mmCb, el('span', { html: '上传简历截图识别需要模型支持图片输入。<b>DeepSeek / 本地模拟不支持</b>；豆包·视觉、Gemini、GPT-4o、Claude 等支持。<em class="hint">不确定就保持自动推断，导入时还会再确认一次</em>' })]));

    function syncPlaceholder() {
      var conf = App.AI.PROVIDERS[provider.value] || {};
      apiBase.placeholder = conf.base || '';
      model.placeholder = conf.model || '';
    }
    provider.addEventListener('change', syncPlaceholder);

    body.appendChild(el('h4', { text: '② 写作偏好', style: 'font-size:13px;margin:18px 0 10px;color:var(--primary-2)' }));
    var lengthMode = el('select.select');
    [['concise', '精简版：条目短、成果密度高'], ['detail', '详实版：展开背景与方法']].forEach(function (o) {
      lengthMode.appendChild(el('option', { value: o[0], text: o[1], selected: o[0] === s.lengthMode ? 'selected' : null }));
    });
    field('默认改写风格', lengthMode);

    ui.modal({
      title: '设置', body: body, width: '580px',
      buttons: [
        { text: '取消', type: 'ghost' },
        {
          text: '保存', type: 'primary', onClick: function (close) {
            App.Store.saveSettings({
              provider: provider.value, apiBase: apiBase.value.trim(), apiKey: apiKey.value.trim(),
              model: model.value.trim(), temperature: Number(temp.value) || 0.5,
              multimodal: mmCb.checked,
              lengthMode: lengthMode.value
            });
            ui.toast('设置已保存', 'ok');
            close();
          }
        }
      ]
    });
  }

  /* ---------------- PWA ---------------- */
  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol === 'file:') {
      console.info('[ResuMate] file:// 协议下 Service Worker 不可用，离线能力需通过 http(s) 访问。');
      return;
    }
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      console.info('[ResuMate] Service Worker 已注册', reg.scope);
    }).catch(function (e) { console.warn('[ResuMate] SW 注册失败', e); });
  }

  /* ---------------- 变更广播 ---------------- */
  var STRUCTURAL = { switch: 1, profile: 1, item: 1, demo: 1, import: 1, jd: 1, template: 1, agent: 1 };
  function onChange(reason) {
    if (reason === 'settings') return;
    if (STRUCTURAL[reason]) {
      App.Forms.renderAll();
      App.JD.render();
      App.Features.syncReports();
    }
    App.Preview.render();
    renderProfilePill();
    updateRailState();
    if (App.Forms.autoGrowAll) App.Forms.autoGrowAll();
  }

  /* ---------------- 启动 ---------------- */
  function boot() {
    try {
    applyTheme(getTheme());
    renderProfilePill();
    updateRailState();

    $('#btnProfile').addEventListener('click', openProfileModal);
    $('#btnHelp').addEventListener('click', openHelp);

    bindNav();
    bindTabbar();
    bindTheme();
    bindProgress();

    App.Forms.init();
    App.JD.init();
    App.Preview.init();
    App.Features.init();
    App.Exporter.init();
    if (App.Agent) App.Agent.init();

    $('#btnSettings').addEventListener('click', function () { openSettings(); });
    $('#btnLoadDemo').addEventListener('click', function () {
      ui.confirm('载入示例数据', '会覆盖当前档案的内容，建议先「复制」一份再操作。继续吗？', function () {
        App.Store.loadDemo();
        ui.toast('示例数据已载入，试试各个 AI 按钮', 'ok', 3000);
      });
    });

    App.JD.render();
    App.Store.onChange(onChange);

    global.addEventListener('beforeunload', function () { App.Store.flush(); });

    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault(); App.Store.flush(); ui.toast('已保存到本地', 'ok', 1200);
      }
    });

    registerSW();

    if (App.AI.isMock()) {
      setTimeout(function () {
        ui.toast('当前为本地模拟引擎，全流程可跑通；接真实模型请点右上角「设置」', 'warn', 4200);
      }, 700);
    }
    } catch (e) {
      if (global.console) console.error('BOOT_ERROR_LINE:', e && (e.stack || e.message || e));
      throw e;
    }
  }

  App.App = {
    boot: boot, goSection: goSection, openSettings: openSettings,
    openProfileModal: openProfileModal, setTab: setTab, applyTheme: applyTheme
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

})(window);

/* =========================================================
 * forms.js —— 表单层
 * 职责：
 *   1. data-bind 静态字段 ←→ Store 双向绑定
 *   2. 工作 / 项目 / 教育 三类可增删条目的动态渲染
 *   3. 单条经历的 AI 重写（精简版 / 详实版）
 * 渲染策略：只有「结构变化」(增删/换档案) 才重建 DOM，
 *          普通输入直接写 Store，避免打断输入焦点。
 * ========================================================= */
(function (global) {
  'use strict';

  var App = global.JD2CV;
  var $ = App.dom.$, $$ = App.dom.$$, el = App.dom.el;
  var util = App.util, ui = App.ui;

  /* ---------------- 路径读写 ---------------- */
  function getPath(obj, path) {
    return path.split('.').reduce(function (o, k) { return o == null ? o : o[k]; }, obj);
  }
  function setPath(obj, path, val) {
    var ks = path.split('.'), last = ks.pop();
    var t = ks.reduce(function (o, k) { if (o[k] == null) o[k] = {}; return o[k]; }, obj);
    t[last] = val;
  }

  /* ---------------- 静态字段绑定 ---------------- */
  function bindStatic() {
    $$('[data-bind]').forEach(function (node) {
      var path = node.dataset.bind;
      function commitNow() {
        setPath(App.Store.active(), path, node.value);
        App.Store.commit('field');
      }
      // 下拉框变化低频，直接提交；输入类走防抖 + 失焦兜底，避免双重提交
      if (node.tagName === 'SELECT') {
        node.addEventListener('change', commitNow);
        return;
      }
      var handler = util.debounce(commitNow, 260);
      node.addEventListener('input', handler);
      node.addEventListener('blur', function () { handler.cancel(); commitNow(); });
    });
  }
  function syncStatic() {
    var p = App.Store.active();
    $$('[data-bind]').forEach(function (node) {
      if (document.activeElement === node) return;
      var v = getPath(p, node.dataset.bind);
      node.value = v == null ? '' : v;
    });
  }

  /* ---------------- 条目模板 ---------------- */
  var SCHEMA = {
    work: {
      listId: 'workList', label: '经历',
      title: function (it) { return [it.company, it.title].filter(Boolean).join(' · ') || '未命名经历'; },
      fields: [
        { k: 'company', l: '公司名称', ph: '某电商科技公司', w: 2 },
        { k: 'title', l: '职位', ph: 'Java 开发工程师', w: 1 },
        { k: 'dept', l: '部门', ph: '交易中台 / 研发部', w: 1 },
        { k: 'city', l: '城市', ph: '深圳', w: 1 },
        { k: 'start', l: '开始时间', ph: '2023.03', w: 1 },
        { k: 'end', l: '结束时间', ph: '至今', w: 1 }
      ]
    },
    project: {
      listId: 'projectList', label: '项目',
      title: function (it) { return it.name || '未命名项目'; },
      fields: [
        { k: 'name', l: '项目名称', ph: '订单中心微服务拆分与分库分表', w: 2 },
        { k: 'role', l: '担任角色', ph: '核心开发', w: 1 },
        { k: 'stack', l: '技术 / 工具', ph: 'Java / Spring Cloud / MySQL / Redis', w: 1 },
        { k: 'start', l: '开始时间', ph: '2024.03', w: 1 },
        { k: 'end', l: '结束时间', ph: '2024.09', w: 1 }
      ]
    },
    edu: {
      listId: 'eduList', label: '教育',
      title: function (it) { return [it.school, it.major].filter(Boolean).join(' · ') || '未命名学校'; },
      fields: [
        { k: 'school', l: '学校', ph: '中南财经政法大学', w: 2 },
        { k: 'major', l: '专业', ph: '统计学', w: 1 },
        { k: 'degree', l: '学历', ph: '本科', w: 1 },
        { k: 'start', l: '入学', ph: '2017.09', w: 1 },
        { k: 'end', l: '毕业', ph: '2021.06', w: 1 }
      ],
      extraField: { k: 'extra', l: 'GPA / 主修课程 / 荣誉', rows: 2, ph: 'GPA 3.6/4.0；核心课程：多元统计分析、计量经济学' }
    }
  };

  /* ---------------- 渲染单条 ---------------- */
  function renderItem(type, it, idx, total) {
    var cfg = SCHEMA[type];
    var box = el('div.item', { 'data-id': it.id, 'data-type': type });

    box.appendChild(el('div.item-head', null, [
      el('div.item-title', null, [
        el('span.item-idx', { text: String(idx + 1) }),
        el('span', { text: cfg.title(it) })
      ]),
      el('div.item-ops', null, [
        el('button.btn.btn-mini', { text: '↑', title: '上移', disabled: idx === 0 ? 'disabled' : null, 'data-op': 'up' }),
        el('button.btn.btn-mini', { text: '↓', title: '下移', disabled: idx === total - 1 ? 'disabled' : null, 'data-op': 'down' }),
        el('button.btn.btn-mini', { text: '删除', 'data-op': 'del' })
      ])
    ]));

    var grid = el('div.grid.grid-2');
    cfg.fields.forEach(function (f) {
      var input = el('input', { value: it[f.k] || '', placeholder: f.ph || '', 'data-field': f.k });
      var wrap = el('label.field', null, [el('span', { text: f.l }), input]);
      if (f.w === 2) wrap.style.gridColumn = '1 / -1';
      grid.appendChild(wrap);
    });
    box.appendChild(grid);

    if (cfg.extraField) {
      var ef = cfg.extraField;
      box.appendChild(el('label.field', null, [
        el('span', { text: ef.l }),
        el('textarea', { rows: ef.rows || 2, placeholder: ef.ph || '', 'data-field': ef.k }, it[ef.k] || '')
      ]));
    }

    if (type !== 'edu') {
      box.appendChild(el('label.field', null, [
        el('span', { html: '原始描述 <em class="hint">（想到什么写什么，口语流水账也没关系）</em>' }),
        el('textarea', { rows: 3, placeholder: '例：负责订单接口开发，大促时接口超时，后来做了缓存和限流优化……', 'data-field': 'raw' }, it.raw || '')
      ]));
      box.appendChild(el('div.row-actions', null, [
        el('button.btn.btn-soft', { text: '✦ AI 重构（精简版）', 'data-ai-rewrite': 'concise' }),
        el('button.btn.btn-soft', { text: '✦ AI 重构（详实版）', 'data-ai-rewrite': 'detail' }),
        el('button.btn.btn-ghost', { text: '原样填入 →', 'data-op': 'copyraw', title: '不改写，直接把原始描述作为简历内容' })
      ]));
      box.appendChild(el('label.field', { style: 'margin-top:10px' }, [
        el('span', { html: '简历正式条目 <em class="hint">（右侧预览渲染的就是这里）</em>' }),
        el('textarea', { rows: 5, placeholder: 'AI 重构结果会写入这里，可继续手动修改', 'data-field': 'desc' }, it.desc || '')
      ]));
    }
    return box;
  }

  function renderList(type) {
    var cfg = SCHEMA[type];
    var host = $('#' + cfg.listId);
    if (!host) return;
    var arr = App.Store.active()[type] || [];
    host.innerHTML = '';
    if (!arr.length) {
      host.appendChild(el('p.rs-empty', { text: '暂无内容，点击下方按钮添加。', style: 'font-size:13px;color:#8798a6' }));
      return;
    }
    arr.forEach(function (it, i) { host.appendChild(renderItem(type, it, i, arr.length)); });
  }

  function renderAll() {
    ['work', 'project', 'edu'].forEach(renderList);
    syncStatic();
    autoGrowAll();
  }

  /* ---------------- 自适应高度（data-autogrow） ---------------- */
  function autoGrow(ta) {
    if (!ta || ta.tagName !== 'TEXTAREA' || !ta.hasAttribute('data-autogrow')) return;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 640) + 'px';
  }
  function autoGrowAll() {
    $$('textarea[data-autogrow]').forEach(autoGrow);
  }

  /* ---------------- 事件（委托，一次绑定） ---------------- */
  function findItem(node) {
    var box = node.closest('.item');
    if (!box) return null;
    var type = box.dataset.type, id = box.dataset.id;
    var it = (App.Store.active()[type] || []).filter(function (x) { return x.id === id; })[0];
    return it ? { type: type, id: id, it: it, box: box } : null;
  }

  function bindDelegates() {
    var root = $('#panelScroll');

    // 字段输入（节流提交：值先写进 Store，230ms 后统一触发渲染，避免逐键重建预览）
    var fieldTimer = null;
    root.addEventListener('input', function (e) {
      var node = e.target;
      if (!node.dataset || !node.dataset.field) return;
      var ctx = findItem(node); if (!ctx) return;
      ctx.it[node.dataset.field] = node.value;
      // 标题实时跟随
      var t = ctx.box.querySelector('.item-title span:last-child');
      if (t) t.textContent = SCHEMA[ctx.type].title(ctx.it);
      clearTimeout(fieldTimer);
      fieldTimer = setTimeout(function () { App.Store.commit('field'); }, 230);
    });

    // 增
    App.dom.delegate(root, 'click', '[data-add]', function () {
      var type = this.dataset.add;
      App.Store.addItem(type);
      setTimeout(function () {
        var host = $('#' + SCHEMA[type].listId);
        var last = host.lastElementChild;
        if (last) { last.scrollIntoView({ behavior: 'smooth', block: 'center' }); var i = last.querySelector('input'); if (i) i.focus(); }
      }, 60);
    });

    // 条目操作
    App.dom.delegate(root, 'click', '[data-op]', function () {
      var ctx = findItem(this); if (!ctx) return;
      var op = this.dataset.op;
      if (op === 'del') {
        ui.confirm('删除确认', '确定删除「' + SCHEMA[ctx.type].title(ctx.it) + '」？该操作不可撤销。', function () {
          App.Store.removeItem(ctx.type, ctx.id);
          ui.toast('已删除');
        });
      } else if (op === 'up') { App.Store.moveItem(ctx.type, ctx.id, -1); }
      else if (op === 'down') { App.Store.moveItem(ctx.type, ctx.id, 1); }
      else if (op === 'copyraw') {
        ctx.it.desc = ctx.it.raw || '';
        App.Store.commit('item');
        ui.toast('已填入，建议再做一次 AI 重构');
      }
    });

    // 单条 AI 重写
    App.dom.delegate(root, 'click', '[data-ai-rewrite]', function () {
      var btn = this, ctx = findItem(btn); if (!ctx) return;
      var mode = btn.dataset.aiRewrite;
      var p = App.Store.active();
      var raw = ctx.it.raw || ctx.it.desc;
      if (!raw || raw.trim().length < 8) { ui.toast('先在「原始描述」里写几句，再交给 AI', 'warn'); return; }

      var old = btn.textContent;
      btn.disabled = true; btn.textContent = 'AI 重构中…';
      App.AI.run('rewrite', {
        raw: raw, mode: mode, track: p.track, jd: hasJd(p) ? p.jd : null,
        title: [ctx.it.company, ctx.it.title, ctx.it.name, ctx.it.role].filter(Boolean).join(' ')
      }).then(function (text) {
        showAIResult(ctx.box, text, function () {
          ctx.it.desc = text;
          App.Store.commit('item');
          ui.toast('已写入简历条目', 'ok');
        });
      }).catch(function (e) {
        ui.toast('AI 重构失败：' + (e.message || e), 'err', 4200);
      }).then(function () { btn.disabled = false; btn.textContent = old; });
    });

    // 简介 / 技能 AI
    App.dom.delegate(root, 'click', '[data-ai]', function () {
      var kind = this.dataset.ai, btn = this, p = App.Store.active();
      var old = btn.textContent;
      btn.disabled = true; btn.textContent = '生成中…';
      App.AI.run(kind, { profile: p, jd: hasJd(p) ? p.jd : null, track: p.track })
        .then(function (text) {
          var target = kind === 'summary' ? $('[data-bind="basics.summary"]') : $('[data-bind="skills"]');
          var card = btn.closest('.card');
          showAIResult(card, text, function () {
            if (kind === 'summary') p.basics.summary = text; else p.skills = text;
            target.value = text;
            App.Store.commit('field');
            ui.toast('已应用', 'ok');
          });
        })
        .catch(function (e) { ui.toast('生成失败：' + (e.message || e), 'err', 4200); })
        .then(function () { btn.disabled = false; btn.textContent = old; });
    });
  }

  function hasJd(p) {
    return !!(p.jd && (p.jd.title || p.jd.duties || p.jd.skills || p.jd.rawText));
  }

  /** 在条目下方展示 AI 结果，用户确认后才覆盖 */
  function showAIResult(host, text, onApply) {
    var old = host.querySelector('.ai-out');
    if (old) old.remove();
    var box = el('div.ai-out');
    var head = el('div.ai-out-head', null, [
      el('span', { text: '✦ AI 生成结果（确认后再覆盖）' }),
      el('span', null, [
        el('button.btn.btn-mini', { text: '复制', onclick: function () { util.copy(text).then(function () { ui.toast('已复制'); }); } }),
        el('button.btn.btn-mini', {
          text: '应用', style: 'margin-left:6px', onclick: function () { onApply(); box.remove(); }
        }),
        el('button.btn.btn-mini', { text: '关闭', style: 'margin-left:6px', onclick: function () { box.remove(); } })
      ])
    ]);
    box.appendChild(head);
    box.appendChild(el('div', { text: text }));
    host.appendChild(box);
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  App.Forms = {
    init: function () {
      bindStatic();
      bindDelegates();
      renderAll();
      // 任意自适应 textarea 输入时实时撑高（含 JD 解析结果里的字段）
      document.addEventListener('input', function (e) {
        if (e.target && e.target.tagName === 'TEXTAREA' && e.target.hasAttribute('data-autogrow')) autoGrow(e.target);
      });
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(autoGrowAll);
    },
    renderAll: renderAll,
    syncStatic: syncStatic,
    autoGrowAll: autoGrowAll,
    hasJd: hasJd,
    showAIResult: showAIResult
  };

})(window);

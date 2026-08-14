/* =========================================================
 * tplmgr.js —— 模板库管理 + 模板编辑器
 * 能力：
 *   1. 模板库弹窗：内置 / 自定义模板列表，支持 使用 / 复制 / 编辑 / 导出 / 删除
 *   2. 模板编辑器：改名、改说明、改配色与排版风格、增删排序版块、
 *      编辑版块标题、编辑自定义 HTML 块（支持 {{token}} 占位符）
 *   3. 保存即时写入 Store（DB.templates），实时预览同步更新
 * 依赖：App.Templates（templates.js）、App.Store、App.Preview
 * ========================================================= */
(function (global) {
  'use strict';

  var App = global.JD2CV;
  var $ = App.dom.$, el = App.dom.el;
  var util = App.util, ui = App.ui;

  /* =========================================================
   * 模板库管理弹窗
   * ========================================================= */
  function openManager() {
    var body = el('div.tpl-body-scroll');
    var tip = el('div.notice', {
      html: '内置模板可直接使用，也可以<b>复制</b>后随意修改；自定义模板存在本机浏览器，随「JSON 备份」一起导出。'
    });
    body.appendChild(tip);
    var list = el('div.tplmgr-list');
    body.appendChild(list);

    function groupTitle(text) {
      var h = el('div.tplmgr-group', { text: text });
      h.style.marginTop = '10px';
      return h;
    }

    function makeRow(t) {
      var isCustom = !t.builtin;
      var isActive = App.Store.active().template === t.key;
      var row = el('div.tplmgr-row' + (isActive ? '.is-active' : ''));
      var main = el('div.tplmgr-main', null, [
        el('div.tplmgr-name', null, [
          el('span', { text: t.name }),
          el('span.tplmgr-badge' + (t.builtin ? '.is-builtin' : ''), { text: t.builtin ? '内置' : '自定义' })
        ]),
        el('div.tplmgr-desc', { text: t.desc || App.Templates.sectionLabel(t.sections[0] && t.sections[0].type) + ' 等 ' + t.sections.length + ' 个版块' })
      ]);
      var ops = el('div.tplmgr-ops');
      var useBtn = el('button.btn.btn-mini' + (isActive ? '.btn-primary' : ''), { text: isActive ? '使用中' : '使用', title: '切到当前模板' });
      useBtn.addEventListener('click', function () {
        App.Preview.setTemplate(t.key);
        ui.toast('已切换到「' + t.name + '」', 'ok');
        close();
      });
      ops.appendChild(useBtn);

      var editBtn = el('button.btn.btn-mini', { text: '编辑', title: t.builtin ? '复制一份作为自定义模板后编辑' : '编辑此模板' });
      editBtn.addEventListener('click', function () {
        if (t.builtin) {
          var copy = App.Store.duplicateTemplate(t.key, t.name + '（我的定制）');
          ui.toast('已复制为自定义模板，可直接修改', 'ok', 2600);
          close();
          openEditor(copy, false);
        } else {
          close();
          openEditor(t, false);
        }
      });
      ops.appendChild(editBtn);

      var dupBtn = el('button.btn.btn-mini', { text: '复制', title: '生成一份副本' });
      dupBtn.addEventListener('click', function () {
        App.Store.duplicateTemplate(t.key, t.name + ' 副本');
        ui.toast('已复制副本', 'ok');
        refresh();
      });
      ops.appendChild(dupBtn);

      var expBtn = el('button.btn.btn-mini', { text: '导出', title: '导出模板 JSON' });
      expBtn.addEventListener('click', function () {
        util.download((t.name || 'template') + '.json', App.Templates.exportOne(t.key), 'application/json');
        ui.toast('模板已导出', 'ok');
      });
      ops.appendChild(expBtn);

      if (isCustom) {
        var delBtn = el('button.btn.btn-mini', { text: '删除' });
        delBtn.addEventListener('click', function () {
          ui.confirm('删除模板', '确定删除自定义模板「' + t.name + '」？当前正在使用它的简历会自动退回「社招跳槽版」。', function () {
            App.Store.removeTemplate(t.key);
            ui.toast('已删除', 'ok');
            refresh();
          });
        });
        ops.appendChild(delBtn);
      }

      row.appendChild(main);
      row.appendChild(ops);
      return row;
    }

    function refresh() {
      list.innerHTML = '';
      var all = App.Templates.all();
      var builtin = all.filter(function (t) { return t.builtin; });
      var custom = all.filter(function (t) { return !t.builtin; });
      list.appendChild(groupTitle('内置模板（' + builtin.length + '）'));
      builtin.forEach(function (t) { list.appendChild(makeRow(t)); });
      if (custom.length) {
        list.appendChild(groupTitle('我的模板（' + custom.length + '）'));
        custom.forEach(function (t) { list.appendChild(makeRow(t)); });
      } else {
        list.appendChild(el('p.tplmgr-empty', { text: '还没有自定义模板。点「复制」任意内置模板开始定制。' }));
      }
    }
    refresh();

    function addNew() {
      var t = App.Templates.blankTemplate();
      close();
      openEditor(t, true);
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
            App.Store.importTemplate(fr.result);
            ui.toast('模板导入成功', 'ok');
            refresh();
          } catch (e) { ui.toast('导入失败：' + e.message, 'err', 4000); }
        };
        fr.readAsText(f, 'utf-8');
        input.remove();
      });
      input.click();
    }

    var close = ui.modal({
      title: '简历模板库', body: body, width: '680px',
      buttons: [
        { text: '导入模板 JSON', type: 'ghost', onClick: function () { importJson(); } },
        { text: '+ 新建空白模板', type: 'primary', onClick: function () { addNew(); } },
        { text: '关闭', type: 'ghost' }
      ]
    });
  }

  /* =========================================================
   * 模板编辑器
   * ========================================================= */
  function openEditor(tpl, isNew) {
    if (!tpl) return;
    var draft = JSON.parse(JSON.stringify(tpl));   // 工作副本，实时预览不落盘
    var body = el('div.tpledit.tpl-body-scroll');

    // ---------- 基础信息 ----------
    function fieldRow(label, node, hint) {
      var f = el('label.field', null, [
        el('span', { html: label + (hint ? ' <em class="hint">' + hint + '</em>' : '') }),
        node
      ]);
      body.appendChild(f);
      return node;
    }
    var nameInput = fieldRow('模板名称 *', el('input', { value: draft.name, placeholder: '例如：我的极简模板' }));
    var descInput = fieldRow('模板说明', el('input', { value: draft.desc, placeholder: '一句话说明适合什么场景' }));

    // ---------- 排版风格 ----------
    body.appendChild(el('h4.tpledit-sec', { text: '排版风格' }));
    var styleGrid = el('div.grid.grid-2');
    body.appendChild(styleGrid);

    var accentInput = el('input', { type: 'color', value: draft.style.accent || '#a97a45' });
    var accentWrap = el('label.field', null, [
      el('span', { html: '主色 <em class="hint">标题装饰 / 求职意向</em>' }),
      el('div.color-field', null, [accentInput, el('input', { type: 'text', value: draft.style.accent || '', class: 'color-text', placeholder: '#a97a45', style: 'flex:1' })])
    ]);
    styleGrid.appendChild(accentWrap);

    var inkInput = el('input', { type: 'color', value: draft.style.ink || '#22384b' });
    var inkWrap = el('label.field', null, [
      el('span', { html: '文字色 <em class="hint">主文字</em>' }),
      el('div.color-field', null, [inkInput, el('input', { type: 'text', value: draft.style.ink || '', class: 'color-text', placeholder: '#22384b', style: 'flex:1' })])
    ]);
    styleGrid.appendChild(inkWrap);

    var headerSel = el('select.select');
    [['left', '左对齐（商务 / 传统）'], ['center', '居中（学术 / 应届）']].forEach(function (o) {
      headerSel.appendChild(el('option', { value: o[0], text: o[1], selected: draft.style.header === o[0] ? 'selected' : null }));
    });
    fieldRow('页头对齐', headerSel);

    var titleSel = el('select.select');
    [['bar', '左侧色条（醒目）'], ['underline', '下划线（稳重）'], ['diamond', '菱形点缀（学术）'], ['plain', '极简（ATS）']].forEach(function (o) {
      titleSel.appendChild(el('option', { value: o[0], text: o[1], selected: draft.style.titleStyle === o[0] ? 'selected' : null }));
    });
    fieldRow('小节标题风格', titleSel);

    var padSel = el('select.select');
    [['46px 48px', '标准'], ['40px 44px', '紧凑'], ['56px 60px', '宽松']].forEach(function (o) {
      padSel.appendChild(el('option', { value: o[0], text: o[1], selected: draft.style.padding === o[0] ? 'selected' : null }));
    });
    fieldRow('纸张内边距', padSel);

    var sizeInput = fieldRow('姓名字号', el('input', { type: 'number', min: '18', max: '48', step: '1', value: draft.style.nameSize || 30, style: 'max-width:120px' }), 'px');

    // ---------- 版块 ----------
    body.appendChild(el('h4.tpledit-sec', { text: '版块（顺序即简历顺序）' }));
    var secList = el('div.tpledit-list');
    body.appendChild(secList);

    function typeLabel(type) { return App.Templates.sectionLabel(type); }

    function renderSections() {
      secList.innerHTML = '';
      draft.sections.forEach(function (s, i) {
        var row = el('div.tpledit-row');
        var head = el('div.tpledit-row-head');
        head.appendChild(el('span.tpledit-idx', { text: String(i + 1) }));
        head.appendChild(el('span.tpledit-type', { text: typeLabel(s.type) }));
        if (s.type === 'header') {
          head.appendChild(el('span.tpledit-fixed', { text: '（页头固定）' }));
        } else {
          var t = el('input.tpledit-title', { value: s.title || '', placeholder: '小节标题' });
          t.addEventListener('input', function () { s.title = t.value; preview(); });
          head.appendChild(t);
        }
        var ops = el('div.tpledit-ops');
        var up = el('button.btn.btn-mini', { text: '↑', title: '上移', disabled: i === 0 ? 'disabled' : null });
        var down = el('button.btn.btn-mini', { text: '↓', title: '下移', disabled: i === draft.sections.length - 1 ? 'disabled' : null });
        var del = el('button.btn.btn-mini', { text: '删除' });
        up.addEventListener('click', function () {
          var t2 = draft.sections[i - 1]; draft.sections[i - 1] = draft.sections[i]; draft.sections[i] = t2;
          renderSections(); preview();
        });
        down.addEventListener('click', function () {
          var t2 = draft.sections[i + 1]; draft.sections[i + 1] = draft.sections[i]; draft.sections[i] = t2;
          renderSections(); preview();
        });
        del.addEventListener('click', function () {
          if (draft.sections.length <= 1) { ui.toast('至少保留一个版块', 'warn'); return; }
          draft.sections.splice(i, 1);
          renderSections(); preview();
        });
        ops.appendChild(up); ops.appendChild(down); ops.appendChild(del);
        head.appendChild(ops);
        row.appendChild(head);

        if (s.type === 'custom') {
          var det = el('details.tpledit-custom');
          det.appendChild(el('summary', { text: '自定义 HTML（支持 {{name}} {{work}} {{skills}} 等占位符）' }));
          var ta = el('textarea', { rows: 5, placeholder: '例如：<div class="rs-item"><b class="rs-org">开源项目</b>{{project}}</div>' });
          ta.value = s.html || '';
          ta.addEventListener('input', function () { s.html = ta.value; preview(); });
          det.appendChild(ta);
          row.appendChild(det);
        }
        secList.appendChild(row);
      });
    }

    // ---------- 新增版块 ----------
    var addRow = el('div.tpledit-add');
    var addSel = el('select.select');
    App.Templates.sectorTypesList().forEach(function (st) {
      addSel.appendChild(el('option', { value: st.type, text: st.label }));
    });
    var addBtn = el('button.btn.btn-mini', { text: '＋ 添加版块' });
    addBtn.addEventListener('click', function () {
      var type = addSel.value;
      var s = { type: type };
      if (type === 'header') { ui.toast('页头已存在；如需移动请用排序按钮', 'warn'); return; }
      s.title = type === 'custom' ? '自定义版块' : App.Templates.sectionLabel(type);
      if (type === 'custom') s.html = '';
      draft.sections.push(s);
      renderSections(); preview();
    });
    addRow.appendChild(el('span.tpledit-add-label', { text: '添加版块：' }));
    addRow.appendChild(addSel);
    addRow.appendChild(addBtn);
    body.appendChild(addRow);

    body.appendChild(el('p.tpledit-tip', {
      html: '占位符一览：<b>{{name}}</b> <b>{{jobTarget}}</b> <b>{{phone}}</b> <b>{{email}}</b> <b>{{summary}}</b> <b>{{work}}</b> <b>{{project}}</b> <b>{{edu}}</b> <b>{{skills}}</b> <b>{{certs}}</b>'
    }));

    // ---------- 实时预览 / 保存 ----------
    function preview() {
      draft.style.accent = accentInput.value;
      draft.style.ink = inkInput.value;
      draft.style.header = headerSel.value;
      draft.style.titleStyle = titleSel.value;
      draft.style.padding = padSel.value;
      draft.style.nameSize = Number(sizeInput.value) || 30;
      draft.name = nameInput.value || '未命名模板';
      App.Preview.previewDraft(draft);
    }
    var liveTimer = null;
    body.addEventListener('input', function () {
      clearTimeout(liveTimer);
      liveTimer = setTimeout(preview, 160);
    });

    function saveAsNew() {
      if (!nameInput.value.trim()) { ui.toast('请先填写模板名称', 'warn'); return; }
      draft.key = 'tpl_' + util.uid('t');
      draft.builtin = false;
      draft.group = '我的模板';
      App.Store.addTemplate(draft);
      finish('已保存为新模板「' + draft.name + '」');
    }
    function save() {
      if (!nameInput.value.trim()) { ui.toast('请先填写模板名称', 'warn'); return; }
      var exists = App.Store.templates().some(function (x) { return x.key === draft.key; });
      if (exists) App.Store.updateTemplate(draft.key, draft);
      else App.Store.addTemplate(draft);
      finish('模板已保存');
    }
    function finish(msg) {
      App.Preview.clearDraft();
      App.Preview.render();
      ui.toast(msg, 'ok');
      close();
    }

    var close = ui.modal({
      title: (isNew ? '新建模板' : '编辑模板') + (tpl.builtin ? '' : ' · ' + tpl.name),
      body: body, width: '680px',
      buttons: [
        { text: '取消', type: 'ghost' },
        (!isNew ? { text: '另存为新模板', type: 'ghost', onClick: function () { saveAsNew(); } } : null),
        { text: '保存', type: 'primary', onClick: function () { save(); } }
      ].filter(Boolean)
    });
    // 编辑器打开时先渲染一次草稿；关闭后清空
    preview();
    var origClose = close;
    close = function () { App.Preview.clearDraft(); App.Preview.render(); origClose(); };
  }

  App.TplMgr = { openManager: openManager, openEditor: openEditor };

})(window);
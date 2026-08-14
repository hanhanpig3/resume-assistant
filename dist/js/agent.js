/* =========================================================
 * agent.js —— AI 接入「口子」：简历 AI 代理（Agent）
 *
 * 目标：让 AI 通过一组「动作(actions)」直接改简历，用户只说一句话即可。
 *   - App.Agent.TOOLS    动作注册表（每个动作带参数说明，是给 LLM 的接口契约）
 *   - App.Agent.call()   安全执行单个动作（校验参数 + 隔离错误，永不向外抛）
 *   - App.Agent.apply()  按序执行一组动作，失败动作被跳过，成功的一次性落盘
 *   - App.Agent.plan()   把一句自然语言指令 → {summary, actions}（真实模型 / 本地启发式）
 *   - App.Agent.open()   应用内「AI 助手」对话面板：先预览改动清单，再一键应用
 *   - App.Agent.systemPrompt()  供外部 Agent / MCP 复用的系统提示词
 *
 * 防崩溃设计：
 *   1. 提示词强制「只输出一个 JSON」，执行器再兜底提取（parseJSON + 找 {…}）
 *   2. 每个动作独立 try/catch，坏动作被隔离返回 {ok:false}，不影响其他动作
 *   3. 参数全部按 schema 校验/清洗（类型、范围、枚举、颜色格式、长度上限）
 *   4. 单次 apply 动作数上限 40，防止模型输出失控导致全量崩坏
 *   5. 所有写入走 Store.commit，失败不影响已落盘数据，预览随变更自动刷新
 * ========================================================= */
(function (global) {
  'use strict';

  var App = global.JD2CV;
  var $ = App.dom.$, el = App.dom.el;
  var util = App.util, ui = App.ui;

  var MAX_ACTIONS = 40;

  /* ---------------- 参数描述小工具 ---------------- */
  function P(k, label, type, opts) {
    return Object.assign({ k: k, label: label, type: type || 'str' }, opts || {});
  }

  /* ---------------- 动作注册表 ---------------- */
  var TOOLS = {};

  function define(name, label, params, handler) {
    TOOLS[name] = { name: name, label: label, params: params, handler: handler };
  }

  /* ============================================================
   * 读操作
   * ============================================================ */
  function oneLine(s, n) {
    return String(s || '').replace(/\s*\n+\s*/g, '；').replace(/[ \t]+/g, ' ').trim().slice(0, n || 200);
  }

  function stateDigest(p) {
    var L = [];
    var b = p.basics || {};
    var tpl = App.Templates.get(p.template);
    L.push('档案名：' + (p.name || '-') + '　|　当前模板：' + (tpl ? tpl.name : p.template));
    L.push('求职意向：' + (b.jobTarget || '未填') + ' | 城市：' + (b.city || '-') + ' | 经验：' + (b.years || '-') + ' | 期望薪资：' + (b.salary || '-'));
    L.push('姓名：' + (b.name || '-') + ' | 电话：' + (b.phone || '-') + ' | 邮箱：' + (b.email || '-') + ' | 标签：' + (b.extra || '-'));
    L.push('个人简介：' + oneLine(b.summary, 260) || '（空）');

    L.push('—— 工作经历 ——');
    if (p.work && p.work.length) {
      p.work.forEach(function (w, i) {
        var head = [w.company, w.title, util.joinBy([w.start, w.end], '~')].filter(util.nonEmpty).join(' | ') || '（空条目）';
        L.push((i + 1) + ') ' + head);
        if (w.dept || w.city) L.push('   部门/地点：' + util.joinBy([w.dept, w.city]));
        if (w.desc) L.push('   条目：' + oneLine(w.desc, 220));
        else if (w.raw) L.push('   原始描述（未重构）：' + oneLine(w.raw, 160));
      });
    } else L.push('（无）');

    L.push('—— 项目经历 ——');
    if (p.project && p.project.length) {
      p.project.forEach(function (x, i) {
        L.push((i + 1) + ') ' + ([x.name, x.role, util.joinBy([x.start, x.end], '~')].filter(util.nonEmpty).join(' | ') || '（空条目）'));
        if (x.stack) L.push('   技术栈：' + x.stack);
        if (x.desc) L.push('   条目：' + oneLine(x.desc, 220));
        else if (x.raw) L.push('   原始描述（未重构）：' + oneLine(x.raw, 160));
      });
    } else L.push('（无）');

    L.push('—— 教育经历 ——');
    if (p.edu && p.edu.length) {
      p.edu.forEach(function (e, i) {
        L.push((i + 1) + ') ' + ([e.school, e.major, e.degree, util.joinBy([e.start, e.end], '~')].filter(util.nonEmpty).join(' | ') || '（空条目）')
          + (e.extra ? '（' + oneLine(e.extra, 90) + '）' : ''));
      });
    } else L.push('（无）');

    L.push('技能：' + oneLine(p.skills, 300) || '（空）');
    L.push('证书：' + oneLine(p.certs, 200) || '（空）');

    var jd = p.jd || {};
    if (jd.title || jd.duties) {
      L.push('—— 岗位 JD ——');
      L.push('岗位：' + (jd.title || '-') + ' | 公司：' + (jd.company || '-') + ' | 薪资：' + (jd.salary || '-') + ' | 地点：' + (jd.city || '-'));
      if (jd.hard) L.push('硬性要求：' + oneLine(jd.hard, 200));
      if (jd.duties) L.push('职责：' + oneLine(jd.duties, 400));
      if (jd.skills) L.push('技能要求：' + oneLine(jd.skills, 260));
      if (jd.keywords && jd.keywords.length) L.push('关键词：' + jd.keywords.join('、'));
    } else L.push('—— 岗位 JD ——（未提供）');
    return L.join('\n').slice(0, 5200);
  }

  define('get_state', '读取当前简历 / JD / 模板状态', [
    P('scope', '范围', 'enum', { options: ['all', 'resume', 'jd', 'templates'], optional: true })
  ], function (data) {
    var p = App.Store.active();
    if (data.scope === 'templates') {
      return { templates: App.Templates.all().map(function (t) { return { key: t.key, name: t.name, group: t.group, builtin: !!t.builtin }; }) };
    }
    if (data.scope === 'jd') {
      return { jd: (p.jd || {}), digest: stateDigest(p).split('—— 岗位 JD ——')[1] || '' };
    }
    return { digest: stateDigest(p), templates: App.Templates.all().map(function (t) { return { key: t.key, name: t.name, group: t.group }; }) };
  });

  /* ============================================================
   * 基础信息 / 技能 / JD
   * ============================================================ */
  var BASIC_FIELDS = [
    ['name', '姓名'], ['jobTarget', '求职意向岗位'], ['phone', '手机号'], ['email', '邮箱'],
    ['city', '城市'], ['salary', '期望薪资'], ['years', '工作年限'], ['extra', '其他标签'], ['summary', '个人简介']
  ];

  define('set_basics', '修改基础信息（姓名/意向/联系方式/简介等，只填要改的字段）', BASIC_FIELDS.map(function (f) {
    return P(f[0], f[1]);
  }), function (data) {
    if (!Object.keys(data).length) throw new Error('没有要修改的字段');
    var b = App.Store.active().basics;
    Object.keys(data).forEach(function (k) { b[k] = data[k]; });
    return { changed: Object.keys(data) };
  });

  define('set_skills', '修改专业技能 / 证书（多行文本，只填要改的）', [
    P('skills', '专业技能'), P('certs', '证书荣誉')
  ], function (data) {
    if (!Object.keys(data).length) throw new Error('没有要修改的字段');
    var p = App.Store.active();
    if (data.skills != null) p.skills = data.skills;
    if (data.certs != null) p.certs = data.certs;
    return { changed: Object.keys(data) };
  });

  define('set_jd', '修改岗位 JD 字段（只填要改的；keywords 传数组或顿号/换行分隔的字符串）', [
    P('title', '岗位名称'), P('company', '公司'), P('salary', '薪资'), P('city', '地点'),
    P('hard', '硬性要求'), P('duties', '岗位职责'), P('skills', '技能要求'),
    P('keywords', '关键词', 'arr', { max: 20 })
  ], function (data) {
    if (!Object.keys(data).length) throw new Error('没有要修改的字段');
    var jd = App.Store.active().jd;
    Object.keys(data).forEach(function (k) { jd[k] = data[k]; });
    return { changed: Object.keys(data) };
  });

  define('jd.parse', '把一段招聘 JD 原文解析后填入当前档案的「岗位 JD」字段（结构化拆出岗位/公司/薪资/职责/技能/关键词，供匹配分析等使用）',
    [P('text', 'JD 原文文本（缺省=用档案里的 rawText 重新解析）', 'str', { optional: true })],
    function (data) {
      var p = App.Store.active();
      var text = String(data.text || '').trim() || lastUserText;
      if (!text) throw new Error('请通过 params.text 提供 JD 文本');
      var src = text;
      if (src.length < 20) throw new Error('JD 文本太短（至少 20 字），无法解析');
      return App.AI.run('jdExtract', { text: src }).then(function (r) {
        Object.assign(p.jd, {
          url: p.jd.url || '', source: 'AI 助手', rawText: src,
          company: r.company || '', title: r.title || '', salary: r.salary || '', city: r.city || '',
          hard: r.hard || '', duties: r.duties || '', skills: r.skills || '',
          keywords: r.keywords || []
        });
        App.Store.commit('jd');
        return { title: r.title || '', company: r.company || '', keywords: (r.keywords || []).length };
      });
    });

  /* ============================================================
   * 工作 / 项目 / 教育 条目（add/update/remove/move）
   * ============================================================ */
  function resolveIndex(arr, params) {
    if (params.id) {
      var i = arr.findIndex(function (x) { return x.id === String(params.id); });
      if (i < 0) throw new Error('未找到 id=' + params.id + ' 的条目');
      return i;
    }
    if (params.index != null) {
      var n = parseInt(params.index, 10) - 1;
      if (isNaN(n) || n < 0 || n >= arr.length) throw new Error('序号不合法：应为 1-' + arr.length + ' 的整数');
      return n;
    }
    throw new Error('必须提供 id 或 index 来定位条目');
  }
  function pickFields(data) {
    var keys = Object.keys(data).filter(function (k) { return k !== 'id' && k !== 'index'; });
    if (!keys.length) throw new Error('没有要修改的字段');
    return keys;
  }
  function itemHead(it, cfg) {
    if (cfg === 'work') return [it.company, it.title].filter(util.nonEmpty).join(' · ') || '未命名经历';
    if (cfg === 'project') return it.name || '未命名项目';
    return [it.school, it.major].filter(util.nonEmpty).join(' · ') || '未命名教育';
  }

  /* 工作经历 */
  var WORK_FIELDS = [
    ['company', '公司名称'], ['title', '职位'], ['dept', '部门'], ['city', '城市'],
    ['start', '开始时间'], ['end', '结束时间'], ['raw', '原始口语描述'], ['desc', '简历正式条目']
  ];
  define('work.add', '新增一段工作经历', WORK_FIELDS.map(function (f) { return P(f[0], f[1]); }),
    function (data) {
      var p = App.Store.active();
      var it = App.Store.addItem('work');
      Object.keys(data).forEach(function (k) { it[k] = data[k]; });
      return { index: p.work.length, title: itemHead(it, 'work') };
    });
  define('work.update', '修改一段工作经历（只填要改的字段）',
    [P('id', '条目 id'), P('index', '序号（1 开始）', 'int', { min: 1 })].concat(WORK_FIELDS.map(function (f) { return P(f[0], f[1]); })),
    function (data) {
      var p = App.Store.active();
      var it = p.work[resolveIndex(p.work, data)];
      pickFields(data).forEach(function (k) { it[k] = data[k]; });
      return { title: itemHead(it, 'work') };
    });
  define('work.remove', '删除一段工作经历', [P('id', '条目 id'), P('index', '序号（1 开始）', 'int', { min: 1 })],
    function (data) {
      var p = App.Store.active();
      var i = resolveIndex(p.work, data);
      App.Store.removeItem('work', p.work[i].id);
      return { removed: itemHead(p.work[i] || {}, 'work') };
    });
  define('work.move', '调整工作经历顺序', [P('id', '条目 id'), P('index', '序号（1 开始）', 'int', { min: 1 }), P('dir', '方向', 'enum', { options: ['-1', '1', 'up', 'down'] })],
    function (data) {
      var p = App.Store.active();
      var i = resolveIndex(p.work, data);
      var dir = (data.dir === 'up' || String(data.dir) === '-1') ? -1 : 1;
      App.Store.moveItem('work', p.work[i].id, dir);
      return { movedTo: i + 1 + dir };
    });

  /* 项目经历 */
  var PROJ_FIELDS = [
    ['name', '项目名称'], ['role', '担任角色'], ['stack', '技术栈/工具'], ['start', '开始时间'],
    ['end', '结束时间'], ['raw', '原始口语描述'], ['desc', '简历正式条目']
  ];
  define('project.add', '新增一个项目经历', PROJ_FIELDS.map(function (f) { return P(f[0], f[1]); }),
    function (data) {
      var p = App.Store.active();
      var it = App.Store.addItem('project');
      Object.keys(data).forEach(function (k) { it[k] = data[k]; });
      return { index: p.project.length, title: itemHead(it, 'project') };
    });
  define('project.update', '修改一个项目经历（只填要改的字段）',
    [P('id', '条目 id'), P('index', '序号（1 开始）', 'int', { min: 1 })].concat(PROJ_FIELDS.map(function (f) { return P(f[0], f[1]); })),
    function (data) {
      var p = App.Store.active();
      var it = p.project[resolveIndex(p.project, data)];
      pickFields(data).forEach(function (k) { it[k] = data[k]; });
      return { title: itemHead(it, 'project') };
    });
  define('project.remove', '删除一个项目经历', [P('id', '条目 id'), P('index', '序号（1 开始）', 'int', { min: 1 })],
    function (data) {
      var p = App.Store.active();
      var i = resolveIndex(p.project, data);
      App.Store.removeItem('project', p.project[i].id);
      return { removed: itemHead(p.project[i] || {}, 'project') };
    });
  define('project.move', '调整项目经历顺序', [P('id', '条目 id'), P('index', '序号（1 开始）', 'int', { min: 1 }), P('dir', '方向', 'enum', { options: ['-1', '1', 'up', 'down'] })],
    function (data) {
      var p = App.Store.active();
      var i = resolveIndex(p.project, data);
      var dir = (data.dir === 'up' || String(data.dir) === '-1') ? -1 : 1;
      App.Store.moveItem('project', p.project[i].id, dir);
      return { movedTo: i + 1 + dir };
    });

  /* 教育经历 */
  var EDU_FIELDS = [
    ['school', '学校'], ['major', '专业'], ['degree', '学历'], ['start', '入学时间'], ['end', '毕业时间'], ['extra', 'GPA/荣誉等']
  ];
  define('edu.add', '新增一条教育经历', EDU_FIELDS.map(function (f) { return P(f[0], f[1]); }),
    function (data) {
      var p = App.Store.active();
      var it = App.Store.addItem('edu');
      Object.keys(data).forEach(function (k) { it[k] = data[k]; });
      return { index: p.edu.length, title: itemHead(it, 'edu') };
    });
  define('edu.update', '修改一条教育经历（只填要改的字段）',
    [P('id', '条目 id'), P('index', '序号（1 开始）', 'int', { min: 1 })].concat(EDU_FIELDS.map(function (f) { return P(f[0], f[1]); })),
    function (data) {
      var p = App.Store.active();
      var it = p.edu[resolveIndex(p.edu, data)];
      pickFields(data).forEach(function (k) { it[k] = data[k]; });
      return { title: itemHead(it, 'edu') };
    });
  define('edu.remove', '删除一条教育经历', [P('id', '条目 id'), P('index', '序号（1 开始）', 'int', { min: 1 })],
    function (data) {
      var p = App.Store.active();
      var i = resolveIndex(p.edu, data);
      App.Store.removeItem('edu', p.edu[i].id);
      return { removed: itemHead(p.edu[i] || {}, 'edu') };
    });

  /* ============================================================
   * 模板
   * ============================================================ */
  define('template.list', '列出全部可用模板', [], function () {
    return App.Templates.all().map(function (t) { return { key: t.key, name: t.name, group: t.group, builtin: !!t.builtin, desc: t.desc || '' }; });
  });

  define('template.apply', '切换当前档案使用的模板', [P('key', '模板 key（先用 template.list 查询）')],
    function (data) {
      if (!App.Templates.get(data.key)) throw new Error('模板不存在：' + data.key + '，可先用 template.list 查询');
      App.Preview.setTemplate(data.key);
      return { key: data.key, name: App.Templates.get(data.key).name };
    });

  define('template.update', '自定义模板：改风格（主色/文字色/页头/标题样式/内边距/字号）或版块结构。内置模板会自动复制为自定义再修改',
    [
      P('key', '模板 key（缺省=当前模板）'),
      P('accent', '主题色', 'hex'), P('ink', '文字色', 'hex'), P('header', '页头对齐', 'enum', { options: ['left', 'center'] }),
      P('titleStyle', '小节标题风格', 'enum', { options: ['bar', 'underline', 'diamond', 'plain'] }),
      P('padding', '纸张内边距（如 40px 44px / 46px 48px / 56px 60px）'),
      P('nameSize', '姓名字号(px)', 'int', { min: 18, max: 52 }),
      P('sections', '版块结构：[{type,title?,html?}]', 'arr', { max: 24, obj: true })
    ],
    function (data) {
      var p = App.Store.active();
      var key = data.key || p.template;
      var t = App.Templates.get(key);
      if (!t) throw new Error('模板不存在：' + key);
      var isBuiltin = App.Templates.builtins().some(function (b) { return b.key === key; });
      var target = t;
      if (isBuiltin) {                   // 内置模板不允许原地改，复制为自定义后应用
        var copy = App.Templates.duplicate(t.key, t.name + '（自定义）');
        App.Store.addTemplate(copy);
        p.template = copy.key;
        target = copy;
      }
      var style = {};
      ['accent', 'ink', 'header', 'titleStyle', 'padding', 'nameSize'].forEach(function (k) {
        if (data[k] != null) style[k] = data[k];
      });
      var patch = {};
      if (Object.keys(style).length) patch.style = Object.assign({}, target.style, style);
      if (data.sections) patch.sections = data.sections;
      var updated = App.Templates.normalize(Object.assign({}, target, patch));
      App.Store.updateTemplate(updated.key, updated);
      return { key: updated.key, name: updated.name, note: isBuiltin ? '已复制为自定义模板并应用' : '已更新' };
    });

  /* ============================================================
   * 内置 AI 能力（复用 App.AI.run，本地 mock 也走得通）
   * ============================================================ */
  function hasJd(p) { return !!(p.jd && (p.jd.title || p.jd.duties || p.jd.skills || p.jd.rawText)); }

  define('ai.summary', '用 AI 重新生成个人简介（写入 basics.summary）', [], function () {
    var p = App.Store.active();
    return App.AI.run('summary', { profile: p, jd: hasJd(p) ? p.jd : null, track: p.track })
      .then(function (text) { p.basics.summary = String(text).trim(); return { field: 'basics.summary' }; });
  });

  define('ai.skills', '用 AI 对照 JD 补齐/重写专业技能与证书', [], function () {
    var p = App.Store.active();
    return App.AI.run('skills', { profile: p, jd: hasJd(p) ? p.jd : null, track: p.track })
      .then(function (text) { p.skills = String(text).trim(); return { field: 'skills' }; });
  });

  define('ai.rewrite', '用 AI 按 STAR 重构某一段经历的正式条目（desc）',
    [P('kind', '经历类型', 'enum', { options: ['work', 'project'] }), P('id', '条目 id'), P('index', '序号（1 开始）', 'int', { min: 1 }),
      P('mode', '风格', 'enum', { options: ['concise', 'detail'] })],
    function (data) {
      var p = App.Store.active();
      var type = data.kind === 'project' ? 'project' : 'work';
      var arr = p[type];
      var it = arr[resolveIndex(arr, data)];
      var raw = it.raw || it.desc;
      if (!raw || raw.trim().length < 8) throw new Error('「' + itemHead(it, type) + '」的原始描述太短，无法重构（请先填写 raw）');
      var title = [it.company, it.title, it.name, it.role].filter(Boolean).join(' ');
      return App.AI.run('rewrite', {
        raw: raw, mode: data.mode || 'concise', track: p.track,
        jd: hasJd(p) ? p.jd : null, title: title
      }).then(function (text) {
        it.desc = String(text).trim();
        return { type: type, title: itemHead(it, type) };
      });
    });

  define('ai.match', '生成 JD 匹配分析报告', [], function () {
    var p = App.Store.active();
    if (!hasJd(p)) throw new Error('缺少岗位 JD，无法做匹配分析（先填 JD 或手动粘贴）');
    return App.AI.run('match', { profile: p, jd: p.jd })
      .then(function (r) { p.reports.match = r; return { score: r.score }; });
  });

  define('ai.audit', '运行简历风险自检', [], function () {
    var p = App.Store.active();
    return App.AI.run('audit', { profile: p })
      .then(function (r) { p.reports.audit = r; return { score: r.score, issues: (r.issues || []).length }; });
  });

  define('ai.interview', '生成面试辅助材料（自我介绍 / 高频面试题）',
    [P('kind', '类型', 'enum', { options: ['intro1', 'intro3', 'qa'] })],
    function (data) {
      var p = App.Store.active();
      var kind = data.kind || 'qa';
      return App.AI.run('interview', { kind: kind, profile: p, jd: hasJd(p) ? p.jd : null })
        .then(function (r) {
          p.reports.tools = p.reports.tools || {};
          p.reports.tools[kind] = r;
          return { kind: kind };
        });
    });

  define('respond', '给用户一句话回复（不需要改动数据时用它）', [P('message', '回复内容')],
    function (data) { return { message: String(data.message || '').slice(0, 600) }; });

  /* ============================================================
   * 安全执行
   * ============================================================ */
  function errMsg(e) { return (e && e.message) ? e.message : String(e || '未知错误'); }

  function sanitize(t, params) {
    var out = {};
    (t.params || []).forEach(function (d) {
      if (!Object.prototype.hasOwnProperty.call(params, d.k)) return;
      var v = params[d.k];
      if (v === null || v === undefined) return;
      switch (d.type) {
        case 'int':
          var n = parseInt(v, 10);
          if (isNaN(n)) throw new Error('参数 ' + d.k + ' 需要是数字');
          if (d.min != null) n = Math.max(d.min, n);
          if (d.max != null) n = Math.min(d.max, n);
          out[d.k] = n;
          break;
        case 'arr':
          var a;
          if (d.obj) {
            a = Array.isArray(v) ? v : [];
            if (d.max != null) a = a.slice(0, d.max);
            out[d.k] = a.filter(function (x) { return x && typeof x === 'object'; });
          } else {
            a = Array.isArray(v) ? v.map(function (x) { return String(x); })
              : String(v).split(/[,、\n;；]/);
            if (d.max != null) a = a.slice(0, d.max);
            out[d.k] = a.map(function (s) { return s.trim(); }).filter(Boolean);
          }
          break;
        case 'enum':
          if (d.options.indexOf(String(v)) < 0) throw new Error('参数 ' + d.k + ' 只能是：' + d.options.join(' / '));
          out[d.k] = String(v);
          break;
        case 'hex':
          var h = String(v).trim();
          if (!/^#?[0-9a-fA-F]{6}$/.test(h)) throw new Error('参数 ' + d.k + ' 需要是 6 位十六进制颜色，如 #a97a45');
          out[d.k] = (h[0] === '#' ? h : '#' + h).toLowerCase();
          break;
        default:
          out[d.k] = String(v).slice(0, d.maxLen || 6000);
      }
    });
    return out;
  }

  function ok(tool, data) { return { ok: true, tool: tool, data: data }; }
  function fail(tool, message) { return { ok: false, tool: tool, error: message }; }

  /**
   * 安全执行单个动作（外部 Agent / MCP 也可直接调用）
   * @param {string} name 动作名
   * @param {object} params 参数
   * @returns {Promise<{ok:boolean, tool:string, data?:any, error?:string}>}
   */
  function call(name, params) {
    var t = TOOLS[name];
    if (!t) return Promise.resolve(fail(name, '未知动作「' + name + '」，可用：' + Object.keys(TOOLS).join(', ')));
    var P2 = params || {};
    if (typeof P2 !== 'object') return Promise.resolve(fail(name, '动作参数必须是对象'));
    try {
      var clean = sanitize(t, P2);
      var r = t.handler(clean);
      if (r && typeof r.then === 'function') {
        return r.then(function (data) { return ok(name, data); },
          function (e) { return fail(name, errMsg(e)); });
      }
      return Promise.resolve(ok(name, r));
    } catch (e) {
      return Promise.resolve(fail(name, errMsg(e)));
    }
  }

  /**
   * 按序执行一组动作：坏动作被隔离跳过，成功的一次性落盘
   * @param {Array} actions [{tool, params}]
   * @returns {Promise<{applied:Array, failed:Array, total:number}>}
   */
  function apply(actions, opts) {
    var list = (Array.isArray(actions) ? actions : []).slice(0, (opts && opts.limit) || MAX_ACTIONS);
    var applied = [], failed = [], n = 0;
    return list.reduce(function (chain, a) {
      return chain.then(function () {
        var name = a && typeof a === 'object' && a.tool ? a.tool : null;
        if (!name) return Promise.resolve(fail(name, '动作缺少 tool 字段'));
        return call(name, a.params || {});
      }).then(function (r) {
        r.n = ++n;
        if (r.ok) applied.push(r); else failed.push(r);
      });
    }, Promise.resolve()).then(function () {
      if (applied.length) App.Store.commit('agent');   // 触发全量 UI 刷新（见 app.js STRUCTURAL）
      if (App.Features && applied.some(function (r) { return /^ai\.(match|audit|interview)$/.test(r.tool); })) {
        try { App.Features.syncReports(); } catch (e) { /* 报告面板刷新失败不影响数据 */ }
      }
      return { applied: applied, failed: failed, total: list.length };
    });
  }

  /* ============================================================
   * 计划：自然语言 → {summary, actions}
   * ============================================================ */
  function toolDocText() {
    var L = [];
    Object.keys(TOOLS).forEach(function (name) {
      var t = TOOLS[name];
      var ps = (t.params || []).map(function (d) {
        return d.k + (d.type === 'enum' ? ':' + d.options.join('/') : (d.type === 'hex' ? '(hex)' : '')) + (d.optional ? '?' : '');
      });
      L.push('- ' + name + (ps.length ? '（' + ps.join(', ') + '）' : '') + '：' + t.label);
    });
    return L.join('\n');
  }

  function systemPrompt() {
    var L = [];
    L.push('你被内嵌在一个本地简历工作台（ResuMate）中，身份是「简历 AI 代理」。你的职责：');
    L.push('把用户用自然语言提出的修改 / 生成 / 分析要求，拆解为一组结构化的「动作(actions)」，工作台会替你直接执行并落地到简历，用户无需手动操作。');
    L.push('');
    L.push('【数据模型】');
    L.push('- basics：name 姓名 / jobTarget 求职意向岗位 / phone 手机 / email 邮箱 / city 城市 / salary 期望薪资 / years 工作年限 / extra 其他标签 / summary 个人简介');
    L.push('- work[]：company 公司 / title 职位 / dept 部门 / city 城市 / start 开始 / end 结束 / raw 原始口语描述 / desc 简历正式条目');
    L.push('- project[]：name 名称 / role 角色 / stack 技术栈 / start / end / raw / desc');
    L.push('- edu[]：school 学校 / major 专业 / degree 学历 / start 入学 / end 毕业 / extra(GPA、荣誉等)');
    L.push('- skills 专业技能（多行文本）/ certs 证书荣誉（多行文本）');
    L.push('- jd 岗位 JD：title / company / salary / city / hard / duties / skills / keywords');
    L.push('- 经历条目用「序号 index（1 开始，按显示顺序）」或 id 定位。');
    L.push('');
    L.push('【可用动作（tool 名称及其参数）】');
    L.push(toolDocText());
    L.push('');
    L.push('【执行规则】');
    L.push('1. 不确定当前数据时，先输出一个 get_state 动作。');
    L.push('2. 只通过上表动作修改数据；禁止编造求职者未提供的公司与项目。数据缺失时用【待补充：xx】占位，不要虚构数字。');
    L.push('3. 修改某条经历的部分字段时，只填要改的字段，其余工作台会自动保留。');
    L.push('4. 定位条目必须给出 index(1 开始) 或 id；不确定是哪一段时，按最合理推断，并在 summary 里说明。');
    L.push('5. 你有很高的自由度：可以增删改任意版块、调整经历顺序、换模板、改模板风格（主题色 / 文字色 / 页头对齐 / 标题样式 / 内边距 / 字号 / 版块结构）、调用内置 AI 能力（ai.*）自动生成。');
    L.push('6. 模板操作：template.apply 直接切换；template.update 改风格或版块（内置模板会自动复制为自定义再修改，无需你操心）。');
    L.push('7. 用户直接发来一大段招聘 JD 文本（含"岗位职责/任职要求/薪资范围"等）时，视为「把这份 JD 解析填入」：用 jd.parse，且 params 可省略 text（工作台会自动取你这条消息里的 JD 原文，无需照抄全文，避免超长输出）。填好后如需再分析，可追加 ai.match / ai.summary 等动作。');
    L.push('8. 改写经历描述请遵循 STAR（情境-任务-行动-结果）与量化，动词开头，避免空话套话；原文已有的数据不得篡改。');
    L.push('9. 一个回复可包含多个动作，按顺序执行；前面动作的结果是后面动作的输入。');
    L.push('');
    L.push('【输出格式 · 最重要】');
    L.push('只输出一个合法 JSON 对象，禁止任何其他文字、解释、markdown 代码块标记。');
    L.push('{"summary":"给用户看的一句话说明：你打算做什么 / 改了哪几处","actions":[{"tool":"动作名","params":{...}}]}');
    L.push('- 若用户只是在问问题 / 闲聊 / 无需改动：{"summary":"你的简要回复","actions":[]}。');
    L.push('- 若某个请求无法通过动作完成，能做的照做，不能做的在 summary 中解释原因。');
    L.push('- JSON 必须严格合法：双引号字符串、不要尾随逗号、不要注释、不要转义不可见字符。');
    L.push('- 所有字符串值必须写在同一行内，禁止在字符串里使用换行或回车；多条内容用「；」「，」或顿号连接。');
    L.push('- 输出务必完整、不要被截断；不省略、不用省略号占位。');
    return L.join('\n');
  }

  function extractPlan(text) {
    try { return App.AI.parseJSON(text); } catch (e) { /* 继续兜底 */ }
    var raw = String(text);
    var s = raw.indexOf('{'), e2 = raw.lastIndexOf('}');
    if (s >= 0 && e2 > s) {
      try {
        var cut = raw.slice(s, e2 + 1).replace(/,\s*([}\]])/g, '$1');
        return JSON.parse(cut);
      } catch (e3) { /* fallthrough */ }
    }
    throw new Error('AI 未返回合法的 JSON 计划，请重试（可能是输出被截断，或字符串里带了换行）。原始输出：' + raw.slice(0, 300));
  }

  /** 本地模拟模式：按关键词映射到内置 AI 动作（无法做复杂自然语言改写，接真实模型可获得完整能力） */
  function mockPlan(prompt) {
    var s = String(prompt || '').toLowerCase();
    function has(/**/) { for (var i = 0; i < arguments.length; i++) if (s.indexOf(arguments[i]) >= 0) return true; return false; }
    var actions = [], why = [];
    var isJdText = !!/岗位职责|任职要求|薪资范围|岗位名称|职位描述|job desc/i.test(s);
    if (isJdText) {
      // 大段 JD：只解析填入（JD 里含"工作/项目/风险"等通用词，不能误触发简历改写）
      actions.push({ tool: 'jd.parse', params: { text: String(prompt).slice(0, 12000) } });
      why.push('解析并填入岗位 JD');
      if (has('匹配', '分析', '贴合度')) { actions.push({ tool: 'ai.match' }); why.push('生成匹配分析报告'); }
      if (has('面试', '自我介绍')) { actions.push({ tool: 'ai.interview', params: { kind: 'intro1' } }); why.push('生成面试辅助材料'); }
      return {
        summary: '我将为你：' + why.join('；') + '。'
          + '本地模拟模式下用规则引擎解析，字段可能不完整，可手动修正后点「匹配分析」；接入真实模型可解析得更准。',
        actions: actions
      };
    }
    if (has('简介', '概述', '自我评价', 'summary')) { actions.push({ tool: 'ai.summary' }); why.push('生成个人简介'); }
    if (has('技能')) { actions.push({ tool: 'ai.skills' }); why.push('补齐技能关键词'); }
    if (has('工作', '经历', '实习', '重构')) { actions.push({ tool: 'ai.rewrite', params: { kind: 'work', index: 1, mode: has('详实', 'detail') ? 'detail' : 'concise' } }); why.push('重构第 1 段工作经历'); }
    if (has('项目')) { actions.push({ tool: 'ai.rewrite', params: { kind: 'project', index: 1, mode: has('详实', 'detail') ? 'detail' : 'concise' } }); why.push('重构第 1 个项目'); }
    if (has('匹配', '得分', '命中')) { actions.push({ tool: 'ai.match' }); why.push('生成匹配分析报告'); }
    if (has('自检', '风险', '体检')) { actions.push({ tool: 'ai.audit' }); why.push('运行风险自检'); }
    if (has('面试', '自我介绍', '话术')) {
      var kind = has('三分钟', '3 分钟', '3分钟') ? 'intro3' : (has('题', 'qa', '问答') ? 'qa' : 'intro1');
      actions.push({ tool: 'ai.interview', params: { kind: kind } }); why.push('生成面试辅助材料');
    }
    var note = '本地模拟模式仅能执行内置 AI 动作（' + (why.join('、') || '无匹配指令') + '）。'
      + '如需自由改写任意内容 / 换模板 / 调风格，请在右上角「设置」接入真实模型。';
    return {
      summary: why.length ? '我将为你：' + why.join('；') + '。' + note : note,
      actions: actions
    };
  }

  /**
   * 把自然语言指令解析为 {summary, actions}
   * @param {string} prompt 用户指令
   * @returns {Promise<{summary:string, actions:Array, raw?:string}>}
   */
  function plan(prompt) {
    var text = String(prompt || '').trim();
    if (!text) return Promise.reject(new Error('指令为空'));
    lastUserText = text;
    if (App.AI.isMock()) return Promise.resolve(mockPlan(text));
    var digest = stateDigest(App.Store.active());
    // 指令本身就像一份新 JD 时，不把旧的 JD 摘要喂给模型，避免"以哪个为准"混淆
    if (/岗位职责|任职要求|薪资范围|岗位名称|职位描述/i.test(text)) {
      var head = digest.split('—— 岗位 JD ——')[0];
      if (head !== digest) digest = head + '（注意：本条指令里用户粘贴了一份新 JD，请以它的原文为准解析填入，忽略上方旧 JD）';
    }
    var messages = [
      { role: 'system', content: systemPrompt() },
      { role: 'user', content: '【当前简历 / 模板状态】\n' + digest
        + '\n\n=====\n【用户指令】\n' + text }
    ];
    return App.AI.chat(messages, { temperature: 0.3, maxTokens: 4000 })
      .then(function (raw) {
        var obj = extractPlan(raw);
        return {
          summary: String(obj.summary || '').slice(0, 800),
          actions: (Array.isArray(obj.actions) ? obj.actions : []).slice(0, MAX_ACTIONS),
          raw: raw
        };
      });
  }

  /** 一条指令全流程：plan → apply */
  function run(prompt) {
    return plan(prompt).then(function (p) { return apply(p.actions).then(function (r) { return Object.assign({}, p, r); }); });
  }

  /* ============================================================
   * 改动清单可读化（预览面板用）
   * ============================================================ */
  var BASIC_LABEL = {};
  BASIC_FIELDS.forEach(function (f) { BASIC_LABEL[f[0]] = f[1]; });

  function humanize(a) {
    var t = TOOLS[a.tool];
    var p = a.params || {};
    var base = t ? t.label : a.tool;
    if (a.tool === 'set_basics') {
      var names = Object.keys(p).map(function (k) { return BASIC_LABEL[k] || k; });
      return { head: base, tail: names.length ? names.join('、') : '—' };
    }
    if (a.tool === 'set_skills') {
      return { head: base, tail: Object.keys(p).map(function (k) { return k === 'skills' ? '专业技能' : '证书荣誉'; }).join('、') };
    }
    if (a.tool === 'set_jd') {
      return { head: base, tail: Object.keys(p).map(function (k) { return k === 'keywords' ? '关键词' : k; }).join('、') };
    }
    if (a.tool === 'jd.parse') {
      return { head: base, tail: p.text ? '解析并填入（' + p.text.length + ' 字原文）' : '按已有 rawText 重新解析' };
    }
    var loc = '';
    if (p.index != null) loc = '第' + p.index + '段';
    else if (p.id) loc = 'id=' + p.id;
    var tail = '';
    if (a.tool === 'template.apply') { var tk = App.Templates.get(p.key); tail = tk ? '→ ' + tk.name : ('key=' + p.key); }
    else if (a.tool === 'template.update') {
      var bits = [];
      if (p.accent || p.ink || p.titleStyle || p.header || p.padding || p.nameSize) bits.push('调整风格');
      if (p.sections) bits.push('调整版块');
      tail = bits.join('、');
    }
    else if (p.desc) tail = '条目：' + oneLine(p.desc, 60);
    else if (a.tool.indexOf('ai.') === 0) tail = '（内置 AI 生成）';
    return { head: base + (loc ? '（' + loc + '）' : ''), tail: tail };
  }

  /* ============================================================
   * 应用内「AI 助手」面板
   * ============================================================ */
  var busy = false;

  var lastPlan = null;

  /* 最近一次用户指令原文：jd.parse 省略 text 时用它兜底（避免模型把大段 JD 照抄进输出） */
  var lastUserText = '';

  function open() {
    var body = el('div');
    var s = App.Store.settings();

    var note = el('div.notice', {
      html: (s.provider === 'mock'
        ? '当前为<b>本地模拟模式</b>：只能执行内置 AI 动作（生成简介 / 技能 / 报告等）。<b>接入真实模型</b>后即可自由改写任意内容、换模板、调风格 —— 打开右上角「设置」填入 Key 即可。'
        : '已接入 <b>' + ((App.AI.PROVIDERS[s.provider] || {}).label || s.provider) + '</b>。用一句话下达指令，AI 会先列出改动清单，你确认后再一键应用。')
        + ' 所有修改都会实时反映在右侧预览。'
    });
    body.appendChild(note);

    var importEntry = el('div.agent-import-entry', null, [
      el('button.btn.btn-mini', {
        text: '⇪ 用「他人简历」做参照（上传截图 / 文本）',
        type: 'button',
        onclick: function () { close(); setTimeout(openImport, 10); }
      }),
      el('span', { html: ' &nbsp;把别人的好简历上传进来，让 AI 照样儿给重构一份' })
    ]);
    body.appendChild(importEntry);

    var input = el('textarea', {
      rows: 4,
      placeholder: '例如：\n· 把第 2 段工作经历改成强调系统性能优化与量化结果\n· 按 JD 重写个人简介和技能栏\n· 换一个更专业的模板风格（深蓝色、栏线标题）\n· 新增一段项目经历：订单中心重构，Spring Cloud / Redis，QPS 提升 30%'
    });
    body.appendChild(el('label.field', null, [el('span', { html: '给 AI 的指令 <em class="hint">支持中文口语</em>' }), input]));

    var jdHint = el('div.agent-jd-hint');
    body.appendChild(jdHint);

    var exWrap = el('div.agent-examples');
    var examples = ['把第 2 段工作经历改成强调性能优化', '重写个人简介，让它更契合 JD', '换一个深蓝配色的模板', '加一段项目经历并附量化结果', '帮我生成匹配分析报告'];
    examples.forEach(function (t) {
      exWrap.appendChild(el('button.btn.btn-mini.agent-ex', {
        text: t, type: 'button', onclick: function () { input.value = t; input.focus(); }
      }));
    });
    body.appendChild(exWrap);

    var status = el('div.agent-status');
    var planBox = el('div');
    body.appendChild(status);
    body.appendChild(planBox);

    var btnsBar = el('div.agent-btns', { style: 'margin-top:12px' }, [
      el('button.btn.btn-primary', { text: '发送给 AI', onclick: runPlan })
    ]);
    body.appendChild(btnsBar);

    var close = ui.modal({
      title: 'AI 助手 · 一句话直接改简历', body: body, width: '660px',
      buttons: [{ text: '关闭', type: 'ghost' }]
    });

    function setStatus(msg, cls) {
      status.className = 'agent-status' + (cls ? '.' + cls : '');
      status.textContent = msg || '';
    }

    function runPlan() {
      if (busy) return;
      var prompt = input.value.trim();
      if (!prompt) { setStatus('请先输入指令', 'err'); return; }
      busy = true;
      planBox.innerHTML = '';
      setStatus('AI 正在理解你的指令并制定改动方案…', 'busy');
      plan(prompt).then(function (r) {
        busy = false;
        lastPlan = r;
        renderPlan();
      }).catch(function (e) {
        busy = false;
        setStatus('出错了：' + (e.message || e), 'err');
      });
    }

    function renderPlan() {
      var r = lastPlan;
      planBox.innerHTML = '';
      setStatus('');
      if (r && r.actions && r.actions.length) {
        var sum = el('div.agent-summary', null, [el('b', { text: 'AI 将执行：' }), el('span', { text: r.summary })]);
        planBox.appendChild(sum);
        var acts = el('div.agent-acts');
        r.actions.forEach(function (a, i) {
          var h = humanize(a);
          acts.appendChild(el('div.agent-act', null, [
            el('span', { text: String(i + 1) + '.' }),
            el('b', { text: h.head }),
            el('span', { text: h.tail })
          ]));
        });
        planBox.appendChild(acts);
        planBox.appendChild(el('div.agent-btns', null, [
          el('button.btn.btn-primary', { text: '✓ 一键应用（' + r.actions.length + ' 项）', onclick: doApply }),
          el('button.btn.btn-ghost', { text: '重新生成', onclick: runPlan }),
          el('button.btn.btn-ghost', { text: '放弃', onclick: function () { lastPlan = null; planBox.innerHTML = ''; setStatus('已放弃，未做任何修改'); } })
        ]));
      } else {
        planBox.appendChild(el('div.notice', { text: (r && r.summary) || 'AI 认为无需改动。' }));
        planBox.appendChild(el('div.agent-btns', null, [
          el('button.btn.btn-primary', { text: '换一种说法再试', onclick: runPlan }),
          el('button.btn.btn-ghost', { text: '关闭面板', onclick: close })
        ]));
      }
    }

    function doApply() {
      if (!lastPlan || !lastPlan.actions || !lastPlan.actions.length) return;
      busy = true;
      planBox.innerHTML = '';
      setStatus('正在应用改动…', 'busy');
      apply(lastPlan.actions).then(function (res) {
        busy = false;
        lastPlan = null;
        planBox.innerHTML = '';
        var out = el('div');
        if (res.applied.length) {
          out.appendChild(el('div.notice.ok', { html: '<b>已应用 ' + res.applied.length + ' 项改动</b>，预览已实时更新。' }));
        }
        if (res.failed.length) {
          var errBox = el('div.notice.err', { html: '<b>' + res.failed.length + ' 项未能执行</b>（已自动跳过，不影响其他改动）：' });
          var ul = el('ul', { style: 'margin:6px 0 0 0;padding-left:18px;font-size:12.5px' });
          res.failed.forEach(function (r) {
            ul.appendChild(el('li', { text: (TOOLS[r.tool] ? TOOLS[r.tool].label : r.tool) + '：' + r.error }));
          });
          errBox.appendChild(ul);
          out.appendChild(errBox);
        }
        planBox.appendChild(out);
        planBox.appendChild(el('div.agent-btns', null, [
          el('button.btn.btn-primary', { text: '再改一处', onclick: function () { planBox.innerHTML = ''; setStatus(''); } }),
          el('button.btn.btn-ghost', { text: '关闭', onclick: close })
        ]));
      });
    }

    input.addEventListener('input', function () {
      jdHint.textContent = /岗位职责|任职要求|薪资范围|岗位名称|职位描述/i.test(input.value)
        ? '✓ 检测到 JD 文本：发送后会自动解析填入「岗位 JD」字段（也可先提要求如"再帮我匹配分析"）' : '';
    });
    input.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); runPlan(); }
    });
    setTimeout(function () { input.focus(); }, 60);
  }

  /* ============================================================
   * 「导入他人简历」窗口：截图 / 文本 → AI 识别 → 重构为更专业的模板
   * 多模态确认：模型支持图片则直接识别截图；否则提示先交给
   * 豆包·视觉 / Gemini / GPT-4o / Claude 等把截图转成文字，再走文本路径。
   * ============================================================ */
  function readFileAsDataURL(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(new Error('文件读取失败')); };
      r.readAsDataURL(file);
    });
  }

  function readFileAsText(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(new Error('文件读取失败')); };
      r.readAsText(file, 'utf-8');
    });
  }

  /** 图片压缩到 maxSide 内并转 JPEG，控制传给模型的体积 */
  function downscaleImage(dataURL, maxSide) {
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () {
        try {
          var scale = Math.min(1, (maxSide || 1600) / Math.max(img.width, img.height));
          var c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * scale));
          c.height = Math.max(1, Math.round(img.height * scale));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', 0.85));
        } catch (e) { resolve(dataURL); }
      };
      img.onerror = function () { resolve(dataURL); };
      img.src = dataURL;
    });
  }

  function importPrompt() {
    var L = [];
    L.push(systemPrompt());
    L.push('');
    L.push('【本次任务：识别「他人简历」并重构】');
    L.push('用户提供了一份他人简历的截图（图片）或已识别文本。你要同时完成两件事：');
    L.push('1. 完整准确地提取内容：姓名 / 求职意向 / 联系方式 / 个人简介 / 工作经历 / 项目经历 / 教育经历 / 技能 / 证书。截图文字可能模糊或有误，结合上下文推断；无法确定的用【待补充：xx】占位，绝不编造事实。');
    L.push('2. 把内容以动作方式写入本工作台，并做一次「前端美化」：选一套最合适的模板（template.apply），再按内容调整风格（template.update：主题色 / 页头 / 标题样式 / 版块结构 / 内边距），让这份简历更专业、更好看。');
    L.push('3. 每条经历的 desc 直接给出 STAR 化、带量化的正式条目（一条一个成果，动词开头）；raw 可留空。');
    L.push('4. 忽略图片中的水印、页码、页脚、导航噪音等不相关元素。');
    L.push('5. 识别内容不足以构成一份简历时，用 respond 说明原因，不要硬造 action。');
    L.push('6. 依旧只输出 {"summary":"一句话说明你识别到了什么、做了哪些美化","actions":[...]}，actions 依次执行。');
    return L.join('\n');
  }

  function importRun(opt) {
    if (App.AI.isMock()) return Promise.resolve(mockPlan('重构简历'));
    var messages = [{ role: 'system', content: importPrompt() }];
    if (opt.imageUrl) {
      messages.push({ role: 'user', content: [
        { type: 'text', text: '请识别下面这张简历截图，提取全部内容并按模板重构：' },
        { type: 'image_url', image_url: { url: opt.imageUrl } }
      ] });
    } else {
      messages.push({ role: 'user', content: '请把下面这段从简历截图识别出的文本重构为简历动作清单（提取内容 + 选模板美化）：\n"""\n'
        + String(opt.text || '').slice(0, 12000) + '\n"""' });
    }
    return App.AI.chat(messages, { temperature: 0.35, maxTokens: 4000 })
      .then(function (raw) {
        var obj = extractPlan(raw);
        return {
          summary: String(obj.summary || '').slice(0, 800),
          actions: (Array.isArray(obj.actions) ? obj.actions : []).slice(0, MAX_ACTIONS),
          raw: raw
        };
      });
  }

  function openImport() {
    var body = el('div');
    var busy2 = false;

    body.appendChild(el('div.notice', {
      html: (App.AI.isMock()
        ? '<b>当前为本地模拟模式</b>：不会真正理解截图/文本，仅演示重构流程。接入真实模型后生效；'
          + '不接模型的稳妥做法：用豆包·视觉等把截图转成文字，再粘贴到下方文本框。'
        : '上传<b>他人简历的截图</b>（PNG / JPG / WebP）或 <b>.txt 文本</b>，AI 会识别内容、按本工作台模板重构，'
          + '并顺手把版式调得更专业好看。')
        + '<br>图片仅在本机处理并发送给你配置的模型服务商，不会存储或上传到其他服务器。'
    }));

    var fileInput = el('input', { type: 'file', accept: 'image/*,.txt,.md', style: 'display:none' });
    var thumb = null;
    var drop = el('div.agent-drop', { tabindex: 0, role: 'button', onclick: function () { fileInput.click(); } });
    var dropIn = el('div.agent-drop-in', {
      html: '<b>点击选择 / 拖入文件</b><span>支持简历截图（PNG、JPG、WebP）或 .txt 文本；PDF / Word 请先截图再传</span>'
    });
    var thumbWrap = el('div.agent-thumb', { style: 'display:none' });
    drop.appendChild(fileInput); drop.appendChild(dropIn); drop.appendChild(thumbWrap);
    ['dragover', 'dragenter'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); });
    });
    drop.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) onFiles(e.dataTransfer.files);
    });
    fileInput.addEventListener('change', function () { if (fileInput.files.length) onFiles(fileInput.files); });
    body.appendChild(drop);

    function onFiles(files) {
      var f = files[0];
      var isTxt = /\.(txt|md|csv)$/i.test(f.name);
      var isImg = /^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name);
      if (!isTxt && !isImg) {
        setStatus('暂不支持 ' + f.name + '：请用 PDF/Word 的截图（PNG/JPG）或另存为 .txt', 'err');
        return;
      }
      if (isTxt) {
        readFileAsText(f).then(function (t) {
          ta.value = String(t).slice(0, 12000);
          thumb = null;
          thumbWrap.style.display = 'none';
          dropIn.style.display = '';
          setStatus('已读取文本 ' + f.name + '（' + ta.value.length + ' 字）', '');
        }).catch(function (e) { setStatus(e.message || '读取失败', 'err'); });
        return;
      }
      readFileAsDataURL(f).then(function (url) {
        return downscaleImage(url, 1600).then(function (small) {
          thumb = { name: f.name, url: small };
          thumbWrap.innerHTML = '';
          var im = el('img', { src: small, alt: f.name });
          thumbWrap.appendChild(im);
          thumbWrap.appendChild(el('span', { text: f.name + '（已压缩后发送）' }));
          thumbWrap.style.display = '';
          dropIn.style.display = 'none';
          setStatus(''); 
          if (!mmCb.checked) setStatus('已选择图片，但当前模型不支持图片识别 —— 可勾选多模态，或改用下方文本路径', 'err');
        });
      }).catch(function (e) { setStatus(e.message || '读取失败', 'err'); });
    }

    var mmCb = el('input', { type: 'checkbox' });
    mmCb.checked = App.AI.supportsVision();
    body.appendChild(el('label.agent-opt', null, [
      mmCb,
      el('span', { html: '我的模型支持图片识别（多模态）。'
        + (mmCb.checked ? '' : '<b>当前模型（' + (App.AI.PROVIDERS[App.Store.settings().provider] || {}).label + '）不支持图片</b>，请用豆包·视觉 / Gemini / GPT-4o / Claude 等先把截图转成文字，粘贴到下方文本框；或到「设置」接入多模态模型。')
      })
    ]));
    mmCb.addEventListener('change', function () { App.Store.saveSettings({ multimodal: mmCb.checked }); });

    var ta = el('textarea', {
      rows: 5,
      placeholder: '已识别出的文本（可选）：非多模态模型时，先用支持图片的 AI（如豆包·视觉）把截图转成文字，再粘贴到这里。'
    });
    body.appendChild(el('label.field', null, [el('span', { html: '文本识别结果 <em class="hint">两种路径二选一：图片路径优先，不行再走文本</em>' }), ta]));

    var status = el('div.agent-status');
    var planBox = el('div.agent-planbox');
    body.appendChild(status);
    body.appendChild(planBox);

    var runBtn = el('button.btn.btn-primary', { text: '开始识别并重构' });
    body.appendChild(el('div.agent-btns', null, [runBtn]));

    var close = ui.modal({
      title: '导入他人简历 · AI 一键重构为专业模板', body: body, width: '660px',
      buttons: [{ text: '关闭', type: 'ghost' }]
    });

    function setStatus(msg, cls) {
      status.className = 'agent-status' + (cls ? '.' + cls : '');
      status.textContent = msg || '';
    }

    function renderPlan(r) {
      planBox.innerHTML = '';
      setStatus('');
      if (r && r.actions && r.actions.length) {
        planBox.appendChild(el('div.agent-summary', null, [el('b', { text: 'AI 将执行：' }), el('span', { text: r.summary })]));
        var acts = el('div.agent-acts');
        r.actions.forEach(function (a, i) {
          var h = humanize(a);
          acts.appendChild(el('div.agent-act', null, [
            el('span', { text: String(i + 1) + '.' }),
            el('b', { text: h.head }),
            el('span', { text: h.tail })
          ]));
        });
        planBox.appendChild(acts);
        planBox.appendChild(el('div.agent-btns', null, [
          el('button.btn.btn-primary', { text: '✓ 一键应用（' + r.actions.length + ' 项）', onclick: function () { doApply(r); } }),
          el('button.btn.btn-ghost', { text: '重新生成', onclick: run }),
          el('button.btn.btn-ghost', { text: '放弃', onclick: function () { planBox.innerHTML = ''; } })
        ]));
      } else {
        planBox.appendChild(el('div.notice', { text: (r && r.summary) || 'AI 未返回可执行的动作。' }));
      }
    }

    function run() {
      if (busy2) return;
      var text = ta.value.trim();
      var mode = text ? 'text' : null;
      if (thumb && mmCb.checked) mode = 'image';
      if (!mode) { setStatus('请选择一张简历截图，或粘贴识别出的文本', 'err'); return; }
      busy2 = true;
      runBtn.disabled = true;
      planBox.innerHTML = '';
      setStatus(mode === 'image' ? '正在把截图发给 AI 识别并制定重构方案…' : '正在把文本交给 AI 制定重构方案…', 'busy');
      importRun(mode === 'image' ? { imageUrl: thumb.url } : { text: text })
        .then(function (r) {
          busy2 = false; runBtn.disabled = false;
          renderPlan(r);
          if (r.actions && r.actions.some(function (a) { return a.tool === 'respond'; })) setStatus('AI 未生成改动动作，见下方说明', 'err');
        })
        .catch(function (e) {
          busy2 = false; runBtn.disabled = false;
          setStatus('出错了：' + (e.message || e), 'err');
        });
    }

    function doApply(r) {
      if (!r || !r.actions || !r.actions.length) return;
      busy2 = true;
      runBtn.disabled = true;
      planBox.innerHTML = '';
      setStatus('正在应用改动…', 'busy');
      apply(r.actions).then(function (res) {
        busy2 = false; runBtn.disabled = false;
        planBox.innerHTML = '';
        var out = el('div');
        if (res.applied.length) out.appendChild(el('div.notice.ok', { html: '<b>已应用 ' + res.applied.length + ' 项</b>：内容已重构进当前档案，右侧预览实时更新。可以继续用「AI 助手」微调，或 「导出」。（如想恢复原简历，可在「档案」里新建一份或从 JSON 备份恢复）' }));
        if (res.failed.length) {
          var errBox = el('div.notice.err', { html: '<b>' + res.failed.length + ' 项未能执行</b>（已自动跳过，不影响其他改动）：' });
          var ul = el('ul', { style: 'margin:6px 0 0 0;padding-left:18px;font-size:12.5px' });
          res.failed.forEach(function (e2) {
            ul.appendChild(el('li', { text: (TOOLS[e2.tool] ? TOOLS[e2.tool].label : e2.tool) + '：' + e2.error }));
          });
          errBox.appendChild(ul);
          out.appendChild(errBox);
        }
        planBox.appendChild(out);
        planBox.appendChild(el('div.agent-btns', null, [
          el('button.btn.btn-primary', { text: '再导入一份', onclick: function () { planBox.innerHTML = ''; thumbWrap.style.display = 'none'; dropIn.style.display = ''; ta.value = ''; } }),
          el('button.btn.btn-ghost', { text: '关闭', onclick: close })
        ]));
      });
    }

    runBtn.addEventListener('click', run);
    setTimeout(function () { fileInput.focus(); }, 30);
  }

  /* ---------------- 对外 ---------------- */
  App.Agent = {
    TOOLS: TOOLS,
    call: call,
    apply: apply,
    plan: plan,
    run: run,
    systemPrompt: systemPrompt,
    stateDigest: stateDigest,
    listTools: function () { return Object.keys(TOOLS); },
    isMock: function () { return App.AI.isMock(); },
    open: open,
    openImport: openImport,
    importRun: importRun,
    init: function () {
      var fab = $('#btnAgent');
      if (fab) fab.addEventListener('click', open);
    }
  };
  global.JD2CV.__agent = App.Agent;   // 便捷别名，方便控制台 / 外部脚本接入

})(window);

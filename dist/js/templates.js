/* =========================================================
 * templates.js —— 模板系统（注册表 + 通用渲染器 + 内置模板）
 *
 * 与旧版 preview.js 的关系：
 *   - preview.js 只负责「纸张外壳 + 缩放 + 交互」；
 *     模板的结构、版块、样式全部收敛到这里。
 *   - 内置模板（BUILTINS）随代码分发；用户自定义模板存在 Store（DB.templates）。
 *
 * 模板结构（可编辑对象）：
 *   {
 *     key:      'social',                 // 唯一 key，内置模板用短名，自定义用 tpl_xxx
 *     name:     '社招跳槽版',
 *     desc:     '经历优先，突出成果与量化',
 *     builtin:  true,                     // 内置模板不可删除，可复制后再改
 *     group:    '中文 · 社招',
 *     style: {
 *       accent:     '#a97a45',            // 主色（用于标题装饰 / 求职意向 / 摘要底）
 *       ink:        '#22384b',            // 主文字色
 *       header:     'left' | 'center',    // 页头对齐
 *       titleStyle: 'bar'|'underline'|'diamond'|'plain', // 小节标题风格
 *       padding:    '46px 48px',          // 纸张内边距
 *       nameSize:   30                    // 姓名字号
 *     },
 *     sections: [{ type, title?, html? }]
 *   }
 *
 * 版块类型（SECTION_TYPES）：
 *   header / summary / work / project / edu / skills / certs / custom
 *   custom 支持 {{ token }} 占位符：{{name}} {{jobTarget}} {{phone}} {{email}}
 *     {{city}} {{years}} {{salary}} {{extra}} {{summary}}
 *     {{work}} {{project}} {{edu}} {{skills}} {{certs}}（渲染成对应版块 HTML）
 * ========================================================= */
(function (global) {
  'use strict';

  var App = global.JD2CV;
  var util = App.util, esc = util.esc;

  /* ---------------- 通用片段渲染（与旧 preview.js 同） ---------------- */
  function bullets(text) {
    var ls = util.lines(text);
    if (!ls.length) return '';
    return '<ul class="rs-list">' + ls.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>';
  }
  function dateRange(a, b) {
    var s = [a, b].filter(util.nonEmpty).join(' - ');
    return s ? '<span class="rs-date">' + esc(s) + '</span>' : '';
  }
  function sec(title, inner) {
    if (!inner) return '';
    return '<section class="rs-sec"><h3 class="rs-sec-title">' + esc(title) + '</h3>' + inner + '</section>';
  }
  function contactLine(b) {
    var items = [];
    if (b.phone) items.push('📱 ' + b.phone);
    if (b.email) items.push('✉ ' + b.email);
    if (b.city) items.push('📍 ' + b.city);
    if (b.years) items.push('工作经验 ' + b.years);
    if (b.salary) items.push('期望 ' + b.salary);
    if (b.extra) items.push(b.extra);
    return items.map(function (t) { return '<span>' + esc(t) + '</span>'; }).join('');
  }
  function headerBlock(p) {
    var b = p.basics;
    return '<header class="rs-header">'
      + '<div class="rs-name">' + esc(b.name || '你的姓名') + '</div>'
      + (b.jobTarget ? '<div class="rs-target">求职意向：' + esc(b.jobTarget) + '</div>' : '')
      + '<div class="rs-contact">' + contactLine(b) + '</div>'
      + '</header>';
  }

  function workBlock(list) {
    var arr = (list || []).filter(function (w) { return w.company || w.title || w.desc || w.raw; });
    if (!arr.length) return '';
    return arr.map(function (w) {
      var body = w.desc || w.raw || '';
      return '<div class="rs-item">'
        + '<div class="rs-row"><span><b class="rs-org">' + esc(w.company || '公司名称') + '</b>'
        + (w.title ? ' <span class="rs-role">| ' + esc(w.title) + '</span>' : '') + '</span>'
        + dateRange(w.start, w.end) + '</div>'
        + ((w.dept || w.city) ? '<div class="rs-sub">' + esc(util.joinBy([w.dept, w.city])) + '</div>' : '')
        + bullets(body)
        + '</div>';
    }).join('');
  }

  function projectBlock(list) {
    var arr = (list || []).filter(function (x) { return x.name || x.desc || x.raw; });
    if (!arr.length) return '';
    return arr.map(function (x) {
      return '<div class="rs-item">'
        + '<div class="rs-row"><span><b class="rs-org">' + esc(x.name || '项目名称') + '</b>'
        + (x.role ? ' <span class="rs-role">| ' + esc(x.role) + '</span>' : '') + '</span>'
        + dateRange(x.start, x.end) + '</div>'
        + (x.stack ? '<div class="rs-sub">技术栈 / 工具：' + esc(x.stack) + '</div>' : '')
        + bullets(x.desc || x.raw || '')
        + '</div>';
    }).join('');
  }

  function eduBlock(list) {
    var arr = (list || []).filter(function (e) { return e.school || e.major; });
    if (!arr.length) return '';
    return arr.map(function (e) {
      return '<div class="rs-item">'
        + '<div class="rs-row"><span><b class="rs-org">' + esc(e.school || '学校') + '</b>'
        + '<span class="rs-role"> | ' + esc(util.joinBy([e.major, e.degree], ' ')) + '</span></span>'
        + dateRange(e.start, e.end) + '</div>'
        + (e.extra ? '<div class="rs-sub">' + esc(e.extra) + '</div>' : '')
        + '</div>';
    }).join('');
  }

  function skillBlock(text) {
    var ls = util.lines(text);
    if (!ls.length) return '';
    return ls.map(function (line) {
      var i = line.indexOf('：') >= 0 ? line.indexOf('：') : line.indexOf(':');
      if (i > 0) {
        return '<div class="rs-kv"><b>' + esc(line.slice(0, i + 1)) + '</b><span>' + esc(line.slice(i + 1).trim()) + '</span></div>';
      }
      return '<div class="rs-kv"><span>' + esc(line) + '</span></div>';
    }).join('');
  }

  function certBlock(text) {
    var ls = util.lines(text);
    if (!ls.length) return '';
    return '<ul class="rs-list">' + ls.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>';
  }

  /* ---------------- 版块类型注册表 ---------------- */
  var SECTION_TYPES = {
    header:  { label: '页头（姓名 / 意向 / 联系方式）', editable: false, render: headerBlock },
    summary: { label: '个人概述 / 职业目标',            editable: true,  render: function (p) {
        return p.basics.summary ? '<div class="rs-summary">' + esc(p.basics.summary) + '</div>' : '';
      } },
    work:    { label: '工作 / 实习经历',                editable: true,  render: function (p) { return workBlock(p.work); } },
    project: { label: '项目经历',                       editable: true,  render: function (p) { return projectBlock(p.project); } },
    edu:     { label: '教育背景',                       editable: true,  render: function (p) { return eduBlock(p.edu); } },
    skills:  { label: '专业技能',                       editable: true,  render: function (p) { return skillBlock(p.skills); } },
    certs:   { label: '证书 / 荣誉',                    editable: true,  render: function (p) { return certBlock(p.certs); } },
    custom:  { label: '自定义 HTML 块',                 editable: true,  render: function (p, s) { return tokenize(s.html || '', p); } }
  };

  /** {{ token }} 占位符替换：文本类转义，版块类注入 HTML */
  function tokenize(html, p) {
    var b = p && p.basics || {};
    var map = {
      name: esc(b.name || ''), jobTarget: esc(b.jobTarget || ''), phone: esc(b.phone || ''),
      email: esc(b.email || ''), city: esc(b.city || ''), years: esc(b.years || ''),
      salary: esc(b.salary || ''), extra: esc(b.extra || ''), summary: esc(b.summary || ''),
      work: workBlock(p.work), project: projectBlock(p.project), edu: eduBlock(p.edu),
      skills: skillBlock(p.skills), certs: certBlock(p.certs)
    };
    return String(html || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, function (m, k) {
      return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : m;
    });
  }

  /* ---------------- 渲染 ---------------- */
  function render(tpl, p) {
    var out = [];
    (tpl && tpl.sections || []).forEach(function (s) {
      var cfg = SECTION_TYPES[s.type];
      if (!cfg) return;
      if (s.type === 'header') { out.push(cfg.render(p)); return; }
      var inner = cfg.render(p, s);
      if (inner) out.push(sec(s.title || cfg.label, inner));
    });
    return out.join('');
  }

  /* ---------------- 内置模板（依据公开简历范本结构整理） ---------------- */
  var BUILTINS = [
    {
      key: 'social', name: '社招跳槽版', group: '中文 · 社招',
      desc: '经历优先，突出成果与量化。参考社招跳槽雇主视角：个人概述 → 工作 → 项目 → 技能。',
      style: { accent: '#a97a45', ink: '#22384b', header: 'left', titleStyle: 'bar', padding: '46px 48px', nameSize: 30 },
      sections: [
        { type: 'header' },
        { type: 'summary', title: '个人概述' },
        { type: 'work', title: '工作经历' },
        { type: 'project', title: '项目经历' },
        { type: 'skills', title: '专业技能' },
        { type: 'edu', title: '教育背景' },
        { type: 'certs', title: '证书荣誉' }
      ]
    },
    {
      key: 'campus', name: '应届生版', group: '中文 · 应届',
      desc: '教育背景前置，突出学校、实习与竞赛。适合校招 / 实习经历较少的场景。',
      style: { accent: '#a97a45', ink: '#22384b', header: 'center', titleStyle: 'underline', padding: '42px 46px', nameSize: 27 },
      sections: [
        { type: 'header' },
        { type: 'edu', title: '教育背景' },
        { type: 'work', title: '实习经历' },
        { type: 'project', title: '项目 / 竞赛经历' },
        { type: 'skills', title: '专业技能' },
        { type: 'certs', title: '荣誉证书' },
        { type: 'summary', title: '自我评价' }
      ]
    },
    {
      key: 'minimal', name: '极简 ATS 版', group: '中文 · 通用',
      desc: '单栏极简、黑白为主，专为 ATS 机筛设计。结构参考大厂社招「技能 - 履历 - 项目」黄金三段式。',
      style: { accent: '#5a6570', ink: '#1f2937', header: 'left', titleStyle: 'plain', padding: '40px 44px', nameSize: 26 },
      sections: [
        { type: 'header' },
        { type: 'summary', title: '个人概述' },
        { type: 'work', title: '工作经历' },
        { type: 'project', title: '项目经历' },
        { type: 'skills', title: '专业技能' },
        { type: 'edu', title: '教育背景' },
        { type: 'certs', title: '证书 / 认证' }
      ]
    },
    {
      key: 'english', name: '英文简历 English', group: '海外 · 外企',
      desc: '面向外企 / 海外投递，英文小节标题 + 国际通用 CV 结构（Summary → Experience → Projects → Skills → Education）。',
      style: { accent: '#2b6cb0', ink: '#1a202c', header: 'left', titleStyle: 'bar', padding: '44px 48px', nameSize: 28 },
      sections: [
        { type: 'header' },
        { type: 'summary', title: 'Professional Summary' },
        { type: 'work', title: 'Work Experience' },
        { type: 'project', title: 'Selected Projects' },
        { type: 'skills', title: 'Technical Skills' },
        { type: 'edu', title: 'Education' },
        { type: 'certs', title: 'Certifications' }
      ]
    },
    {
      key: 'pm', name: '产品经理版', group: '中文 · 产品',
      desc: '参考公开 PM 简历范本顺序：职业概述 → 产品技能 → 工作 → 项目 → 教育，强调可量化业务结果。',
      style: { accent: '#c05621', ink: '#241f1a', header: 'left', titleStyle: 'underline', padding: '44px 48px', nameSize: 28 },
      sections: [
        { type: 'header' },
        { type: 'summary', title: '职业概述' },
        { type: 'skills', title: '产品技能' },
        { type: 'work', title: '工作经历' },
        { type: 'project', title: '项目经历' },
        { type: 'edu', title: '教育背景' },
        { type: 'certs', title: '证书 / 认证' }
      ]
    },
    {
      key: 'academic', name: '学术 CV 版', group: '学术 · 研究',
      desc: '教育研究优先，适配教职 / 科研 / 深造申请。顺序参考学术 CV：教育 → 方向 → 科研 → 项目。',
      style: { accent: '#6b7280', ink: '#111827', header: 'center', titleStyle: 'diamond', padding: '40px 46px', nameSize: 26 },
      sections: [
        { type: 'header' },
        { type: 'edu', title: '教育背景' },
        { type: 'summary', title: '研究方向' },
        { type: 'work', title: '科研 / 工作经历' },
        { type: 'project', title: '科研项目' },
        { type: 'skills', title: '专业技能' },
        { type: 'certs', title: '荣誉 / 发表' }
      ]
    }
  ];

  /* ---------------- 样式工具 ---------------- */
  function defaultStyle() {
    return { accent: '#a97a45', ink: '#22384b', header: 'left', titleStyle: 'bar', padding: '46px 48px', nameSize: 30 };
  }
  function normalizeStyle(s) {
    return Object.assign(defaultStyle(), s || {});
  }
  /** hex #rrggbb 与白色混合，返回浅色 hex（amt 为白色占比，0~1） */
  function lighten(hex, amt) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return '#f1f4f6';
    var n = parseInt(m[1], 16);
    var r = n >> 16 & 255, g = n >> 8 & 255, b = n & 255;
    var k = Math.max(0, Math.min(1, amt == null ? 0.9 : amt));
    r = Math.round(r + (255 - r) * k);
    g = Math.round(g + (255 - g) * k);
    b = Math.round(b + (255 - b) * k);
    return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
  }

  /* ---------------- 结构工具 ---------------- */
  function blankTemplate() {
    return {
      key: 'tpl_' + util.uid('t'),
      name: '我的模板',
      desc: '',
      builtin: false,
      group: '我的模板',
      style: defaultStyle(),
      sections: [
        { type: 'header' },
        { type: 'summary', title: '个人概述' },
        { type: 'work', title: '工作经历' },
        { type: 'skills', title: '专业技能' },
        { type: 'edu', title: '教育背景' }
      ]
    };
  }
  /** 深拷贝 + 归一（保证存进 Store 的结构合法） */
  function normalize(data) {
    var t = JSON.parse(JSON.stringify(data || {}));
    t.key = t.key || 'tpl_' + util.uid('t');
    t.name = String(t.name || '未命名模板');
    t.desc = String(t.desc || '');
    t.builtin = !!t.builtin && BUILTINS.some(function (b) { return b.key === t.key; });
    t.group = t.group || '我的模板';
    t.style = normalizeStyle(t.style);
    if (!Array.isArray(t.sections) || !t.sections.length) t.sections = blankTemplate().sections;
    t.sections = t.sections
      .filter(function (s) { return SECTION_TYPES[s.type]; })
      .map(function (s) {
        var out = { type: s.type };
        if (s.type !== 'header') out.title = String(s.title || SECTION_TYPES[s.type].label);
        if (s.type === 'custom') out.html = String(s.html || '');
        return out;
      });
    return t;
  }

  /* ---------------- 注册表 ---------------- */
  var Templates = {
    SECTION_TYPES: SECTION_TYPES,
    render: render,
    tokenize: tokenize,
    lighten: lighten,
    normalize: normalize,
    blankTemplate: blankTemplate,
    builtins: function () { return BUILTINS; },
    custom: function () {
      var db = App.Store.db();
      db.templates = db.templates || [];
      return db.templates;
    },
    /** 全部模板：内置 → 自定义 */
    all: function () {
      return BUILTINS.concat(Templates.custom());
    },
    get: function (key) {
      for (var i = 0; i < BUILTINS.length; i++) if (BUILTINS[i].key === key) return BUILTINS[i];
      var c = Templates.custom();
      for (var j = 0; j < c.length; j++) if (c[j].key === key) return c[j];
      return null;
    },
    sectionLabel: function (type) {
      return (SECTION_TYPES[type] || {}).label || type;
    },
    sectorTypesList: function () {
      return Object.keys(SECTION_TYPES).map(function (k) { return { type: k, label: SECTION_TYPES[k].label }; });
    },
    /** 复制一份（新 key、非内置、可在自定义分组编辑） */
    duplicate: function (key, name) {
      var src = Templates.get(key);
      if (!src) return null;
      var copy = normalize(src);
      copy.key = util.uid('tpl');
      copy.builtin = false;
      copy.group = '我的模板';
      copy.name = name || (src.name + ' 副本');
      return copy;
    },
    exportOne: function (key) { return JSON.stringify(Templates.get(key), null, 2); },
    importOne: function (text) {
      var obj;
      try { obj = JSON.parse(text); } catch (e) { throw new Error('不是合法的 JSON'); }
      if (!obj || typeof obj !== 'object' || !Array.isArray(obj.sections)) throw new Error('缺少 sections 结构，不是模板文件');
      return normalize(obj);
    }
  };

  App.Templates = Templates;

})(window);
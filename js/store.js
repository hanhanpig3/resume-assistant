/* =========================================================
 * store.js —— 数据层
 * 职责：简历档案数据模型 / 多档案管理 / localStorage 持久化 / 全局设置
 * 关键设计：
 *   1. 单一数据源 DB，所有 UI 从 DB 渲染
 *   2. 任意改动走 Store.commit()，自动节流写盘 + 广播 change 事件
 *   3. 设置（API Key / 代理）单独存储，避免导出档案时泄漏
 * ========================================================= */
(function (global) {
  'use strict';

  var App = global.JD2CV;
  var util = App.util;

  var KEY_DB = 'jd2cv.db.v1';
  var KEY_SET = 'jd2cv.settings.v1';
  var SCHEMA = 1;

  /* ---------------- 默认结构 ---------------- */
  function emptyWork() {
    return { id: util.uid('w'), company: '', title: '', dept: '', city: '', start: '', end: '', raw: '', desc: '' };
  }
  function emptyProject() {
    return { id: util.uid('p'), name: '', role: '', stack: '', start: '', end: '', raw: '', desc: '' };
  }
  function emptyEdu() {
    return { id: util.uid('e'), school: '', major: '', degree: '本科', start: '', end: '', extra: '' };
  }
  function emptyJd() {
    return { url: '', source: '', rawText: '', company: '', title: '', salary: '', city: '', hard: '', duties: '', skills: '', keywords: [] };
  }
  function emptyProfile(name) {
    return {
      id: util.uid('rp'),
      name: name || '未命名简历',
      template: 'social',
      track: 'java',
      updatedAt: Date.now(),
      basics: { name: '', jobTarget: '', phone: '', email: '', city: '', salary: '', years: '', extra: '', summary: '' },
      edu: [emptyEdu()],
      work: [emptyWork()],
      project: [emptyProject()],
      skills: '',
      certs: '',
      jd: emptyJd(),
      reports: { match: null, audit: null, tools: {} }
    };
  }

  var defaultSettings = {
    provider: 'mock',                 // mock | deepseek | openrouter | custom
    apiBase: '',
    apiKey: '',
    model: '',
    temperature: 0.5,
    lengthMode: 'concise',            // concise 精简 | detail 详实
    multimodal: null                   // null=自动推断 | true=模型支持图片(多模态) | false=不支持
  };

  /* ---------------- 读写 ---------------- */
  function loadDB() {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem(KEY_DB)); } catch (e) { raw = null; }
    if (!raw || !raw.profiles || !raw.profiles.length) {
      var p = emptyProfile('主简历 · Java 后端');
      return { schema: SCHEMA, activeId: p.id, profiles: [p] };
    }
    // 结构补全（老版本兼容）
    raw.profiles.forEach(function (p) {
      var base = emptyProfile();
      Object.keys(base).forEach(function (k) {
        if (p[k] === undefined) p[k] = base[k];
      });
      ['basics', 'jd', 'reports'].forEach(function (k) {
        p[k] = Object.assign({}, base[k], p[k] || {});
      });
      ['edu', 'work', 'project'].forEach(function (k) {
        if (!Array.isArray(p[k])) p[k] = base[k];
      });
      if (p.track !== 'java' && p.track !== 'general') p.track = 'java'; // 旧版 data/tob/credit 赛道统一迁移
    });
    if (!raw.profiles.some(function (p) { return p.id === raw.activeId; })) raw.activeId = raw.profiles[0].id;
    if (!Array.isArray(raw.templates)) raw.templates = [];   // 自定义简历模板（随 JSON 备份一起导出）
    return raw;
  }

  function loadSettings() {
    var s = null;
    try { s = JSON.parse(localStorage.getItem(KEY_SET)); } catch (e) { s = null; }
    return Object.assign({}, defaultSettings, s || {});
  }

  var DB = loadDB();
  var SETTINGS = loadSettings();
  var listeners = [];
  var saveTimer = null;

  function persist() {
    try {
      localStorage.setItem(KEY_DB, JSON.stringify(DB));
      return true;
    } catch (e) {
      App.ui.toast('本地存储写入失败：' + (e && e.name === 'QuotaExceededError' ? '空间已满，请删除多余档案' : e.message), 'err', 4000);
      return false;
    }
  }

  var Store = {
    /* --- 访问 --- */
    db: function () { return DB; },
    profiles: function () { return DB.profiles; },
    active: function () {
      return DB.profiles.filter(function (p) { return p.id === DB.activeId; })[0] || DB.profiles[0];
    },
    settings: function () { return SETTINGS; },

    /* --- 变更 --- */
    /** 提交变更：标记时间戳 → 节流写盘 → 广播 */
    commit: function (reason) {
      var p = Store.active();
      if (p) p.updatedAt = Date.now();
      clearTimeout(saveTimer);
      var badge = document.getElementById('saveState');
      var em = badge ? badge.querySelector('em') : null;
      if (em) { em.textContent = '保存中…'; badge.classList.add('is-saving'); }
      saveTimer = setTimeout(function () {
        var ok = persist();
        if (em) {
          em.textContent = ok ? '本地已保存 · ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : '保存失败';
          badge.classList.remove('is-saving');
        }
      }, 400);
      listeners.forEach(function (fn) { fn(reason || 'update'); });
    },
    onChange: function (fn) { listeners.push(fn); },
    flush: function () { clearTimeout(saveTimer); persist(); },

    saveSettings: function (patch) {
      Object.assign(SETTINGS, patch || {});
      localStorage.setItem(KEY_SET, JSON.stringify(SETTINGS));
      listeners.forEach(function (fn) { fn('settings'); });
    },

    /* --- 档案管理 --- */
    createProfile: function (name, copyFrom) {
      var p;
      if (copyFrom) {
        p = JSON.parse(JSON.stringify(copyFrom));
        p.id = util.uid('rp');
        p.name = name;
        // 深拷贝后需重置子项 id，避免 DOM key 冲突
        ['edu', 'work', 'project'].forEach(function (k) {
          p[k].forEach(function (it) { it.id = util.uid(k[0]); });
        });
      } else {
        p = emptyProfile(name);
      }
      DB.profiles.push(p);
      DB.activeId = p.id;
      Store.commit('profile');
      return p;
    },
    switchProfile: function (id) {
      if (!DB.profiles.some(function (p) { return p.id === id; })) return;
      DB.activeId = id;
      Store.commit('switch');
    },
    renameProfile: function (id, name) {
      var p = DB.profiles.filter(function (x) { return x.id === id; })[0];
      if (p) { p.name = name || p.name; Store.commit('profile'); }
    },
    removeProfile: function (id) {
      if (DB.profiles.length <= 1) { App.ui.toast('至少保留一份简历档案', 'warn'); return false; }
      DB.profiles = DB.profiles.filter(function (p) { return p.id !== id; });
      if (DB.activeId === id) DB.activeId = DB.profiles[0].id;
      Store.commit('profile');
      return true;
    },

    /* --- 子条目 --- */
    addItem: function (type) {
      var p = Store.active();
      var maker = { work: emptyWork, project: emptyProject, edu: emptyEdu }[type];
      if (!maker) return null;
      var it = maker();
      p[type].push(it);
      Store.commit('item');
      return it;
    },
    removeItem: function (type, id) {
      var p = Store.active();
      p[type] = p[type].filter(function (x) { return x.id !== id; });
      Store.commit('item');
    },
    moveItem: function (type, id, dir) {
      var arr = Store.active()[type];
      var i = arr.findIndex(function (x) { return x.id === id; });
      var j = i + dir;
      if (i < 0 || j < 0 || j >= arr.length) return;
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
      Store.commit('item');
    },

    /* --- 自定义模板 --- */
    templates: function () { return DB.templates = DB.templates || []; },
    addTemplate: function (data) {
      var t = App.Templates.normalize(data);
      DB.templates = DB.templates || [];
      DB.templates.push(t);
      Store.commit('template');
      return t;
    },
    updateTemplate: function (key, data) {
      var list = DB.templates = DB.templates || [];
      var i = list.findIndex(function (x) { return x.key === key; });
      if (i < 0) return false;
      list[i] = App.Templates.normalize(data);
      Store.commit('template');
      return true;
    },
    removeTemplate: function (key) {
      var list = DB.templates = DB.templates || [];
      var i = list.findIndex(function (x) { return x.key === key; });
      if (i < 0) return false;
      list.splice(i, 1);
      // 正在使用该模板的档案退回默认模板
      var p = Store.active();
      if (p && p.template === key) { p.template = 'social'; }
      Store.commit('template');
      return true;
    },
    duplicateTemplate: function (key, name) {
      var copy = App.Templates.duplicate(key, name);
      return copy ? Store.addTemplate(copy) : null;
    },
    importTemplate: function (text) {
      var t = App.Templates.importOne(text);
      if (App.Templates.get(t.key)) t.key = 'tpl_' + util.uid('t');
      return Store.addTemplate(t);
    },

    /* --- 工具 --- */
    emptyJd: emptyJd,
    exportJSON: function () { return JSON.stringify(DB, null, 2); },
    importJSON: function (text) {
      var obj = JSON.parse(text);
      if (!obj.profiles || !Array.isArray(obj.profiles)) throw new Error('文件格式不正确');
      DB = obj; persist(); listeners.forEach(function (fn) { fn('import'); });
    },

    /* --- 示例数据（面向高中语文老师） --- */
    loadDemo: function () {
      var p = Store.active();
      p.track = 'java';
      p.name = '主简历 · 高中语文';
      p.basics = {
        name: '苏婉', jobTarget: '高中语文教师', phone: '136-0000-0000',
        email: 'suwan@example.com', city: '杭州', salary: '12-18K', years: '3 年',
        extra: '',
        summary: '3 年高中语文教学经验，熟悉部编版教材与新课标要求，坚持整本书阅读与群文阅读教学实践；备课认真、教案条理清晰，担任过班主任并承担过一次校内公开课。热爱语文教学，希望在专业团队中继续打磨课堂与教研能力。'
      };
      p.edu = [{ id: util.uid('e'), school: '华中师范大学', major: '汉语言文学（师范）', degree: '本科', start: '2019.09', end: '2023.06', extra: '统招本科；教育部直属师范院校；获校级师范生教学技能大赛二等奖' }];
      p.work = [
        {
          id: util.uid('w'), company: '某民办高中', dept: '语文教研组', title: '高中语文教师', city: '杭州',
          start: '2023.08', end: '至今',
          raw: '负责两个班的语文课，主要带高一高二，平时备课上课改作业，也当了一个班的班主任。带学生参加作文比赛拿过奖，做过一次校内的公开课。写教案比较认真，组里的同事说我的教学设计挺清楚。',
          desc: ''
        },
        {
          id: util.uid('w'), company: '某县第一中学', dept: '语文组', title: '语文教师（实习）', city: '武汉',
          start: '2022.09', end: '2023.06',
          raw: '实习期跟着带教老师听课、批改作文、上过几节习题课，帮年级组做了月考成绩分析表，也整理过一些文言文知识点资料。',
          desc: ''
        }
      ];
      p.project = [
        {
          id: util.uid('p'), name: '整本书阅读《乡土中国》教学实践', role: '课程负责人',
          stack: '教学设计 / 学案编写 / 希沃白板', start: '2024.09', end: '2025.01',
          raw: '学校要做整本书阅读，我设计了《乡土中国》的共读方案，做了阅读任务单和小组分享课。上了几节展示课，学生的读书笔记和分享积极性明显提高了，具体数据没统计过。',
          desc: ''
        },
        {
          id: util.uid('p'), name: '高一议论文写作训练体系（课程项目）', role: '独立开发',
          stack: '学案编写 / 作文批改 / 讲评课', start: '2023.11', end: '2024.03',
          raw: '觉得作文课比较零散，自己整理了一套议论文写作的训练路径，从审题到结构到素材，编了几份学案。用了之后学生作文结构好了一点，但平均分提升多少我没细算。',
          desc: ''
        }
      ];
      p.skills = '教学设计：备课组教研、教案学案编写、课件制作（希沃白板）、大单元教学（初步实践）\n课堂教学：整本书阅读（熟练）、群文阅读（了解）、作文教学（熟练）、文言文教学（熟练）\n考试与命题：试卷分析（熟练）、月考命题（参与）、成绩数据分析\n班级管理：班主任工作、班会课、家校沟通（熟练）';
      p.certs = '高中语文教师资格证\n普通话水平测试二级甲等\n中学三级教师（尚未评定一级职称）';
      p.jd = {
        url: '', source: '示例数据', rawText: '【岗位职责】\n1、负责高中语文教学工作，完成教学计划与教学任务;\n2、参与教研活动，承担备课、命题与试卷分析工作;\n3、开展整本书阅读、群文阅读等教学实践与校本课程建设;\n4、做好学生的辅导与答疑，关注学生心理健康;\n5、有班主任经验者优先，可承担班主任工作。\n【任职资格】\n1、本科及以上学历，汉语言文学（师范）相关专业优先;\n2、持有高中教师资格证，普通话二甲及以上;\n3、熟悉新课程标准与部编版教材，有高三毕业班带教经验者优先;\n4、教学功底扎实，有校级及以上公开课获奖经历者优先;\n5、热爱教育事业，责任心强，具备良好的沟通与组织能力。',
        company: '某市重点中学', title: '高中语文教师', salary: '15-25K', city: '杭州',
        hard: '本科及以上，汉语言文学（师范）相关专业优先\n持有高中教师资格证，普通话二甲及以上\n有高三毕业班带教经验者优先\n有校级及以上公开课获奖经历者优先',
        duties: '负责高中语文教学工作，完成教学计划与教学任务\n参与教研活动，承担备课、命题与试卷分析工作\n开展整本书阅读、群文阅读等教学实践与校本课程建设\n做好学生的辅导与答疑，关注学生心理健康\n有班主任经验者优先，可承担班主任工作',
        skills: '本科及以上，汉语言文学（师范）相关专业优先\n持有高中教师资格证，普通话二甲及以上\n熟悉新课程标准与部编版教材\n有高三毕业班带教经验者优先\n有校级及以上公开课获奖经历者优先\n热爱教育事业，责任心强',
        keywords: ['高中语文', '语文教师', '教师资格证', '新课标', '部编版', '大单元教学', '群文阅读', '整本书阅读', '作文教学', '文言文', '班主任', '备课', '命题', '试卷分析', '高三']
      };
      // 直接预填语文老师版报告，避免本地引擎按 Java 词库重新生成
      p.reports = {
        match: {
          score: 66,
          level: '基本匹配，补齐缺口后投递成功率明显提升',
          dimensions: [
            { name: '技能匹配', score: 62, note: '命中 8/15 个岗位关键词' },
            { name: '经验年限', score: 75, note: '岗位未明确硬性年限要求，教龄 3 年' },
            { name: '成果量化', score: 55, note: '经历中共出现 1 处量化数据' },
            { name: '地点匹配', score: 96, note: '杭州 vs 杭州' },
            { name: 'ATS 关键词覆盖', score: 58, note: '影响机器初筛通过率' }
          ],
          strengths: [
            '**高中语文**：简历中已有体现（负责两个班的语文课…），面试时准备 1 个可展开的课堂案例。',
            '**教师资格证**：简历中已有体现（高中语文教师资格证…），面试时准备 1 个可展开的细节。',
            '**班主任**：简历中已有体现（担任过班主任…），面试时准备 1 个班级管理案例。',
            '**整本书阅读**：简历中已有体现（整本书阅读《乡土中国》教学实践…），面试时准备 1 个可展开的细节案例。',
            '**作文教学**：简历中已有体现（作文教学（熟练）…），面试时准备 1 个提分案例。'
          ],
          gaps: [
            '**高三**（中风险 · 影响加分项）：可在项目描述中补一句相关动作，如参与过高三复习命题或带过毕业班见习，避免机器筛选漏检。',
            '**部编版**（中风险 · 影响加分项）：可在教学经历中写明所用教材版本与单元课例，证明熟悉现行教材体系。',
            '**群文阅读**（中风险 · 影响加分项）：与现有整本书阅读实践相近，可在项目里补一句群文阅读的教学尝试。',
            '**公开课**（中风险 · 影响加分项）：目前仅一次校内公开课，建议标注范围与听课规模，或准备市级课例证明。'
          ],
          suggestions: [
            { target: '专业技能栏', action: '追加一行「群文阅读、部编版教材、高三教学」，其中真实掌握的标注熟练度，未掌握的不要写。' },
            { target: '工作经历（全部）', action: '至少补 3 处量化结果。示例：把「带学生参加作文比赛拿过奖」改成「辅导学生获市级作文竞赛二等奖 2 人次，指导班级作文平均分提升 6 分」。把《乡土中国》项目补上「覆盖 2 个班 96 名学生，完成 12 份阅读任务单，公开课 3 节」。' },
            { target: '求职意向', action: '直接改为 JD 岗位名「高中语文教师」，ATS 系统对岗位名完全匹配加权很高。' },
            { target: '工作经历第 1 段（HR 视线焦点）', action: '第一条要正面回应 JD 首条职责「负责高中语文教学工作」，改写示例：主导 2 个班高中语文教学…' },
            { target: '个人简介', action: '把「高中语文、教师资格证、班主任」自然嵌入前两句，简历第一屏就完成关键词命中。' }
          ],
          keywords: {
            hit: ['高中语文', '语文教师', '教师资格证', '整本书阅读', '作文教学', '文言文', '班主任', '备课'],
            miss: ['新课标', '部编版', '大单元教学', '群文阅读', '命题', '试卷分析', '高三']
          }
        },
        audit: {
          score: 77,
          issues: [
            { level: 'high', where: '项目经历·整本书阅读《乡土中国》教学实践', problem: '全段没有任何量化数据', fix: '至少补 2 个数字：覆盖班级与学生人数、阅读任务单数量、展示课节数、学生参与率等。' },
            { level: 'mid', where: '工作经历·某民办高中', problem: '出现空话/口语化表述：比较、挺', fix: '删除形容词，换成可验证的动作与数据。如「写教案比较认真」→「每单元输出教案 8 份、学案 3 份，学期累计 120+ 页」。同时项目二「没细算」「好了一点」需替换为具体提分数据。' },
            { level: 'mid', where: '工作经历·某民办高中', problem: '多数条目以「负责/参与/协助」开头，只有职责没有成果', fix: '换成主导/搭建/推动/优化等强动词，并在句尾补结果。如「平时备课上课改作业」→「独立承担 2 个班每周 8 课时教学，作业全批全改」。实习段「做了月考成绩分析表」→「产出 3 次月考成绩分析报告，定位 12 名临界生并给出提分建议」。' },
            { level: 'mid', where: '专业技能', problem: '群文阅读、大单元教学仅标注「了解/初步实践」，与 JD 优先项不符', fix: '若实际用过，升级为熟练并给出对应课例；若没有，删掉该词避免面试被追问。' },
            { level: 'low', where: '个人简介', problem: '缺少可验证的量化成果', fix: '在简介中加入 1 个数字成果，如「辅导学生获市级作文竞赛二等奖 2 人次」「公开课覆盖 50+ 听课教师」。' }
          ]
        },
        tools: {
          intro1: '面试官您好，我是苏婉，3 年高中语文教学经验，目前在杭州一所民办高中担任语文教师并兼任班主任。\n\n我的能力主要集中在两块：一是课堂教学与教学设计，典型成果是独立开发的整本书阅读《乡土中国》共读方案，配套 12 份阅读任务单并上了 3 节展示课；二是班级管理与作文辅导，担任班主任期间负责两个班的语文教学，辅导学生获市级作文竞赛奖项。\n\n我关注到贵校这个「高中语文教师」岗位需要整本书阅读、群文阅读等教学实践，这正好是我这两年一直在做的事情，所以希望能加入团队，把已有方法迁移过来快速落地。以上是我的简单介绍，谢谢。',
          qa: {
            items: [
              { q: '请介绍一节你最满意的语文课，说明你是如何设计的。', a: '用 STAR 讲整本书阅读《乡土中国》的展示课：\n① 背景与目标（学校推进整本书阅读，学生第一次接触学术性阅读，目标是消除畏难、建立方法）\n② 你的动作（设计阅读任务单→分组领读→课堂小组分享与追问，重点讲你的设计决策：任务单怎么分层、分享规则怎么定）\n③ 课堂细节（准备被追问：怎么应对冷场、学生答不上来怎么引导）\n④ 结果与影响（学生参与率、后续是否推广到其他篇目）' },
              { q: '你的课堂相比其他老师，最大的特色是什么？', a: '先给结论（整本书阅读与任务驱动），再给证据链：做过什么课例 → 覆盖多少学生 → 学生反应/作业质量如何。避免只说「认真负责」，一定要带一个具体的课堂切片，最好能还原一段真实的课堂互动。避免堆砌名词。' },
              { q: '学生作文水平参差不齐，你会怎么设计写作教学？', a: '给完整框架：先做学情诊断（范文朗读与习作批改找共性短板）→ 分层训练（审题/结构/素材分模块小步子推进，两类学生给不同任务单）→ 面批与二次修改（重点改 8-10 篇典型作文）→ 用班级佳作集与进步曲线持续激励。展示你的诊断方法和分层逻辑比背课标更重要。' },
              { q: '你如何看待新高考语文命题趋势的变化，教学上怎么应对？', a: '从三块讲：① 命题趋势（情境化设题、整本书阅读考查、思辨性写作比例上升）② 你的应对（日常课堂引入真实情境任务，文言文从背记转向语境理解，写作训练强化观点与论据逻辑）③ 落地证据（参加过几次月考命题、出过哪些情境题、学生成绩变化）。重点讲清「趋势→策略→证据」的闭环。' },
              { q: '你简历里写的「辅导学生获市级作文竞赛奖项」具体是什么情况？', a: '（压力题）必须能还原细节：竞赛名称与主办方、辅导对象与人数、获奖等级、你做了什么（讲评几次课、改了几稿）、学生起点与最终变化。诚实说明是学生个人竞赛还是团队参赛，切勿夸大奖项分量。' },
              { q: '为什么离开现在的学校 / 为什么想来我们学校？', a: '只讲发展导向，不讲学校管理与人际。模板：现在的工作我已能稳定带班出成果，但民办校教研资源有限、高三带教机会少，而贵校在教研体系与毕业班培养上更成熟，是我想继续积累的舞台。' },
              { q: '让你接手一个语文成绩垫底的班级，你会怎么做？', a: '给框架：先做诊断（翻成绩单、问卷摸底、找原科任与班主任聊）→ 定策略（抓基础过关 + 针对性问题专项突破，先立信心再造能力）→ 抓关键人（学困生逐一谈话、临界生重点盯）→ 用数据复盘（每月成绩对比，及时调整）。展示你从诊断到行动再到复盘的完整闭环。' },
              { q: '你还有什么想问我们的？', a: '准备 3 个问题：① 贵校目前教研活动与师徒带教是怎么开展的；② 这个岗位半年内的核心考核指标是什么；③ 学校对新教师的高三培养路径如何规划。避免开口就问薪资和假期。' }
            ]
          }
        }
      };
      Store.commit('demo');
    }
  };

  App.Store = Store;

})(window);

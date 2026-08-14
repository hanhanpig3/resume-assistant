/* =========================================================
 * ai.js —— 大模型统一调用入口
 * 设计目标：换模型只改一处
 *   1. PROVIDERS 声明各家 OpenAI 兼容接口的 baseURL / 默认模型
 *   2. AI.chat() 统一负责鉴权、超时、错误归一化
 *   3. TASKS 注册表：每个 AI 能力 = 提示词构造 + 结果解析 + 离线 mock
 *   4. provider = mock 时，全部走 js/mock.js 的本地启发式引擎（无需 Key 即可演示）
 *
 * 【接入真实 API 指引】
 *   打开页面右上角「设置」→ 选择服务商 → 填 API Key / 模型名 → 保存即可。
 *   也可以直接改下面 PROVIDERS 里的默认值。
 * ========================================================= */
(function (global) {
  'use strict';

  var App = global.JD2CV;
  var util = App.util;

  /* ---------------- 服务商配置 ---------------- */
  var PROVIDERS = {
    mock: {
      label: '本地模拟（无需 Key，可离线演示）',
      base: '', model: 'local-heuristic'
    },
    deepseek: {
      label: 'DeepSeek',
      base: 'https://api.deepseek.com/v1/chat/completions',
      model: 'deepseek-chat',
      docs: 'https://platform.deepseek.com/'
    },
    openrouter: {
      label: 'OpenRouter',
      base: 'https://openrouter.ai/api/v1/chat/completions',
      model: 'deepseek/deepseek-chat',
      docs: 'https://openrouter.ai/keys'
    },
    custom: {
      label: '自定义（任意 OpenAI 兼容接口）',
      base: 'https://your-endpoint/v1/chat/completions',
      model: 'gpt-4o-mini'
    }
  };

  /* ---------------- 底层调用 ---------------- */
  /**
   * 统一对话接口
   * @param {Array} messages [{role:'system'|'user',content}]
   * @param {object} opt {json:Boolean, temperature, maxTokens}
   * @returns {Promise<string>} 模型原始文本
   */
  function chat(messages, opt) {
    opt = opt || {};
    var s = App.Store.settings();
    var conf = PROVIDERS[s.provider] || PROVIDERS.custom;
    var url = (s.apiBase || conf.base || '').trim();
    var model = (s.model || conf.model || '').trim();

    if (!url) return Promise.reject(new Error('未配置接口地址，请在「设置」中填写'));
    if (!s.apiKey && s.provider !== 'custom') return Promise.reject(new Error('未配置 API Key，请在「设置」中填写'));

    var headers = { 'Content-Type': 'application/json' };
    if (s.apiKey) headers['Authorization'] = 'Bearer ' + s.apiKey;
    if (s.provider === 'openrouter') {
      headers['HTTP-Referer'] = location.origin || 'https://jd2cv.local';
      headers['X-Title'] = 'ResuMate Resume Workbench';
    }

    var body = {
      model: model,
      messages: messages,
      temperature: opt.temperature != null ? opt.temperature : Number(s.temperature) || 0.5,
      stream: false
    };
    if (opt.maxTokens) body.max_tokens = opt.maxTokens;
    if (opt.json) body.response_format = { type: 'json_object' };

    return util.fetchWithTimeout(url, {
      method: 'POST', headers: headers, body: JSON.stringify(body)
    }, opt.timeout || 60000).then(function (r) {
      return r.text().then(function (txt) {
        if (!r.ok) {
          var detail = txt;
          try { detail = JSON.parse(txt).error.message; } catch (e) { /* 保留原文 */ }
          throw new Error('模型接口 ' + r.status + '：' + String(detail).slice(0, 180));
        }
        var data = JSON.parse(txt);
        var content = data && data.choices && data.choices[0] &&
          (data.choices[0].message ? data.choices[0].message.content : data.choices[0].text);
        if (!content) throw new Error('模型返回内容为空');
        return content;
      });
    }).catch(function (e) {
      if (e.name === 'AbortError') throw new Error('模型请求超时，请检查网络或稍后重试');
      if (e instanceof TypeError) throw new Error('无法连接模型接口（可能是跨域或网络问题）：' + e.message);
      throw e;
    });
  }

  /** 尝试修复常见 JSON 小毛病（尾逗号、多余空白、BOM），失败返回 null */
  function repairJSON(t) {
    if (!t) return null;
    var r = t
      .replace(/^\uFEFF/, '')
      .replace(/,\s*([}\]])/g, '$1');               // 去掉对象/数组末位的尾逗号
    try { return JSON.parse(r); } catch (e) { /* 继续 */ }
    var s = r.indexOf('{'), e2 = r.lastIndexOf('}');
    if (s >= 0 && e2 > s) {
      var cut = r.slice(s, e2 + 1).replace(/,\s*([}\]])/g, '$1');
      try { return JSON.parse(cut); } catch (e3) { /* 仍失败 */ }
    }
    return null;
  }

  /** 从模型输出里稳健地抠出 JSON */
  function parseJSON(text) {
    if (!text) throw new Error('空响应');
    var t = String(text).trim()
      .replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    try { return JSON.parse(t); } catch (e) { /* 继续尝试 */ }
    var fixed = repairJSON(t);
    if (fixed) return fixed;
    var s = t.indexOf('{'), e2 = t.lastIndexOf('}');
    if (s >= 0 && e2 > s) {
      try { return JSON.parse(t.slice(s, e2 + 1)); } catch (e3) { /* fallthrough */ }
    }
    throw new Error('模型未按 JSON 返回，请重试或降低温度');
  }

  /* ---------------- 提示词工厂 ---------------- */
  var TRACK_WORDS = {
    java: 'Java 后端 / 微服务（关键词：Spring Boot、Spring Cloud、MySQL、Redis、Kafka、分布式、高并发、消息队列、性能调优、设计模式）',
    general: '通用职场'
  };

  var RESUME_SYS = '你是一名资深 HR 与简历顾问，服务过大量互联网与金融行业候选人。'
    + '你的输出必须：使用中文书面语；动词开头、结构化；遵循 STAR 法则（情境-任务-行动-结果）；'
    + '所有结论都要落到可量化数据；禁止空话套话（如"认真负责""积极主动"）；禁止编造不存在的公司或项目名称。'
    + '若原文缺少数据，用【补充数据：xx】占位提醒候选人填写，不要虚构具体数字。';

  function resumeDigest(p) {
    var L = [];
    L.push('求职意向：' + (p.basics.jobTarget || '未填写') + '；城市：' + (p.basics.city || '-') + '；经验：' + (p.basics.years || '-'));
    if (p.basics.summary) L.push('个人简介：' + p.basics.summary);
    if (p.work && p.work.length) {
      L.push('工作经历：');
      p.work.forEach(function (w) {
        if (!w.company && !w.title) return;
        L.push('- ' + [w.company, w.title, w.start + '-' + w.end].filter(Boolean).join(' | '));
        var d = w.desc || w.raw; if (d) L.push('  ' + d.replace(/\n/g, ' '));
      });
    }
    if (p.project && p.project.length) {
      L.push('项目经历：');
      p.project.forEach(function (x) {
        if (!x.name) return;
        L.push('- ' + [x.name, x.role, x.stack].filter(Boolean).join(' | '));
        var d = x.desc || x.raw; if (d) L.push('  ' + d.replace(/\n/g, ' '));
      });
    }
    if (p.edu && p.edu.length) {
      L.push('教育：' + p.edu.map(function (e) { return [e.school, e.major, e.degree, e.end].filter(Boolean).join(' '); }).join('；'));
    }
    if (p.skills) L.push('技能：' + p.skills.replace(/\n/g, '；'));
    if (p.certs) L.push('证书：' + p.certs.replace(/\n/g, '、'));
    return L.join('\n');
  }

  function jdDigest(jd) {
    if (!jd) return '（未提供岗位 JD）';
    return [
      '岗位：' + (jd.title || '-'),
      '公司：' + (jd.company || '-'),
      '薪资：' + (jd.salary || '-') + '；地点：' + (jd.city || '-'),
      '硬性门槛：' + (jd.hard || '-'),
      '岗位职责：\n' + (jd.duties || '-'),
      '技能要求：\n' + (jd.skills || '-')
    ].join('\n');
  }

  /* ---------------- 任务注册表 ---------------- */
  /* 每个任务：{ build(payload) -> {messages, json}, mock: 'Mock 函数名' } */
  var TASKS = {

    /* 1. 网页正文 → 结构化 JD */
    jdExtract: {
      mock: 'jdExtract',
      build: function (p) {
        return {
          json: true,
          messages: [
            {
              role: 'system',
              content: '你是招聘 JD 结构化解析器。输入是用户从招聘平台复制的岗位 JD 文本（可能含平台导航、推荐岗位、广告等噪音）。'
                + '任务：只保留【目标岗位】本身的信息，剔除一切无关内容（其他推荐职位、公司广告、App 下载提示、备案信息等）。'
                + '严格输出 JSON，不要任何解释文字。字段：'
                + '{"title":"岗位名称","company":"公司名","salary":"薪资范围","city":"工作城市/地址",'
                + '"hard":"硬性门槛，学历/年限/专业/证书，多条用换行","duties":"岗位职责，每条一行，行首不要序号",'
                + '"skills":"技能与能力要求，每条一行","keywords":["最多16个岗位核心关键词，用于简历ATS匹配"]}'
                + '若某字段网页中没有，填空字符串或空数组，不要编造。'
            },
            { role: 'user', content: '网页文本如下：\n"""\n' + String(p.text).slice(0, 12000) + '\n"""' }
          ]
        };
      }
    },

    /* 2. 单段经历 STAR 重构 */
    rewrite: {
      mock: 'rewrite',
      build: function (p) {
        var modeText = p.mode === 'detail'
          ? '输出【详实深度版】：4-6 条，每条 40-70 字，补充背景规模、方法路径、协作对象与结果影响。'
          : '输出【精简版】：3-4 条，每条 25-45 字，动词开头，一条一个成果，不写废话。';
        return {
          json: false,
          messages: [
            { role: 'system', content: RESUME_SYS },
            {
              role: 'user', content: '请把下面这段口语化的工作/项目描述，重写成简历可直接使用的条目。\n'
                + '目标赛道：' + (TRACK_WORDS[p.track] || TRACK_WORDS.general) + '\n'
                + '任职信息：' + (p.title || '') + '\n'
                + (p.jd ? ('目标岗位 JD 摘要（请自然植入其中的关键词，不要堆砌）：\n' + jdDigest(p.jd).slice(0, 1200) + '\n') : '')
                + modeText + '\n'
                + '格式要求：每行以「- 」开头，不要标题、不要总结、不要解释。\n\n'
                + '原始描述：\n"""\n' + p.raw + '\n"""'
            }
          ]
        };
      }
    },

    /* 3. 个人简介 */
    summary: {
      mock: 'summary',
      build: function (p) {
        return {
          json: false,
          messages: [
            { role: 'system', content: RESUME_SYS },
            {
              role: 'user', content: '根据以下简历信息，写一段 3-4 句的个人简介（求职宣言），'
                + '结构：经验年限+行业 → 核心能力标签 → 代表性量化成果 → 与目标岗位的契合点。'
                + '直接输出正文，不要标题。\n目标赛道：' + (TRACK_WORDS[p.track] || TRACK_WORDS.general)
                + '\n\n【简历】\n' + resumeDigest(p.profile) + '\n\n【目标岗位】\n' + jdDigest(p.jd)
            }
          ]
        };
      }
    },

    /* 4. 技能关键词补齐 */
    skills: {
      mock: 'skills',
      build: function (p) {
        return {
          json: false,
          messages: [
            { role: 'system', content: RESUME_SYS },
            {
              role: 'user', content: '对照目标岗位 JD，重写候选人的「专业技能」板块。'
                + '要求：分 3 类（工具/方法/业务），每类一行，格式「分类：技能A、技能B」；'
                + '只保留候选人简历中有依据的技能，JD 要求但候选人未体现的，单独另起一行以「待补充：」开头列出，不要伪装成已掌握。\n\n'
                + '【现有技能】\n' + (p.profile.skills || '（空）')
                + '\n\n【简历其他信息】\n' + resumeDigest(p.profile).slice(0, 1500)
                + '\n\n【岗位 JD】\n' + jdDigest(p.jd)
            }
          ]
        };
      }
    },

    /* 5. 匹配度分析 */
    match: {
      mock: 'match',
      build: function (p) {
        return {
          json: true,
          messages: [
            {
              role: 'system', content: RESUME_SYS + ' 现在你是 ATS（简历筛选系统）+ 面试官双重视角的评估者。'
                + '严格输出 JSON：{"score":0-100整数,"level":"一句话结论","dimensions":[{"name":"维度名","score":0-100,"note":"简评"}],'
                + '"strengths":["简历已具备且JD需要的能力点，需引用简历中的具体证据"],'
                + '"gaps":["JD要求但简历未体现的点，说明风险等级"],'
                + '"suggestions":[{"target":"要改的位置，如：工作经历第1段","action":"具体怎么改，给出可直接抄的改写示例"}],'
                + '"keywords":{"hit":["已命中的JD关键词"],"miss":["缺失的JD关键词"]}}'
            },
            { role: 'user', content: '【候选人简历】\n' + resumeDigest(p.profile) + '\n\n【岗位 JD】\n' + jdDigest(p.jd) }
          ]
        };
      }
    },

    /* 6. 风险自检 */
    audit: {
      mock: 'audit',
      build: function (p) {
        return {
          json: true,
          messages: [
            {
              role: 'system', content: RESUME_SYS + ' 现在做简历体检。重点识别：空洞无信息量的描述、缺少量化数据、'
                + '口语化/流水账、职责罗列而无成果、时间线断层或格式不统一、与岗位无关的冗余内容、夸大风险表述。'
                + '严格输出 JSON：{"score":0-100整数,"issues":[{"level":"high|mid|low","where":"位置","problem":"问题","fix":"修改建议，给出改写示例"}]}'
            },
            { role: 'user', content: '【简历全文】\n' + resumeDigest(p.profile) }
          ]
        };
      }
    },

    /* 7. 面试辅助 */
    interview: {
      mock: 'interview',
      build: function (p) {
        var ask = {
          intro1: '写一段【1 分钟自我介绍】口语稿，约 300 字，结构：一句话定位 → 2 个匹配岗位的核心能力+数据 → 为什么投这个岗位。直接输出正文。',
          intro3: '写一段【3 分钟自我介绍】口语稿，约 800 字，结构：定位 → 职业主线（按时间讲 2-3 段经历，每段带量化成果）→ 能力总结 → 求职动机与岗位契合。用口语表达，可分小段。直接输出正文。',
          qa: '输出【8 道高频面试题 + 答题思路】。必须结合该候选人经历与该岗位 JD，包含至少 2 道压力/追问题（如学历、跳槽、数据真实性）。'
            + '严格输出 JSON：{"items":[{"q":"问题","a":"答题思路，给出结构与要点，可含示例话术"}]}'
        }[p.kind];
        return {
          json: p.kind === 'qa',
          messages: [
            { role: 'system', content: RESUME_SYS + ' 你同时是这个岗位的面试官。' },
            { role: 'user', content: ask + '\n\n【候选人简历】\n' + resumeDigest(p.profile) + '\n\n【岗位 JD】\n' + jdDigest(p.jd) }
          ]
        };
      }
    }
  };

  /* ---------------- 对外：任务执行 ---------------- */
  /**
   * 执行一个 AI 任务
   * @param {string} name TASKS 中的任务名
   * @param {object} payload 任务入参
   * @returns {Promise<any>} JSON 任务返回对象；文本任务返回字符串
   */
  function run(name, payload) {
    var task = TASKS[name];
    if (!task) return Promise.reject(new Error('未知 AI 任务：' + name));
    var s = App.Store.settings();

    // 离线模拟：走本地启发式引擎，保证无 Key 也能完整跑通全流程
    if (s.provider === 'mock') {
      return new Promise(function (resolve, reject) {
        setTimeout(function () {
          try { resolve(App.Mock[task.mock](payload)); }
          catch (e) { reject(e); }
        }, 350 + Math.random() * 500);
      });
    }

    var built = task.build(payload);
    return chat(built.messages, { json: built.json })
      .then(function (text) { return built.json ? parseJSON(text) : text.trim(); });
  }

  /** 模型是否支持图片输入（多模态视觉）。设置里可显式覆盖，否则按服务商推断 */
  function supportsVision() {
    var s = App.Store.settings();
    if (s.multimodal === true) return true;
    if (s.multimodal === false) return false;
    // 自动推断：DeepSeek 文本接口 / 本地模拟 不支持图片
    return !(s.provider === 'mock' || s.provider === 'deepseek');
  }

  App.AI = {
    PROVIDERS: PROVIDERS,
    chat: chat,
    run: run,
    parseJSON: parseJSON,
    isMock: function () { return App.Store.settings().provider === 'mock'; },
    supportsVision: supportsVision,
    resumeDigest: resumeDigest,
    jdDigest: jdDigest,
    trackWords: TRACK_WORDS
  };

})(window);

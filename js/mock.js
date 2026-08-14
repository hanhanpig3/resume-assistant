/* =========================================================
 * mock.js —— 本地启发式引擎（开发期 / 无 Key 演示用）
 * 说明：这不是"假数据"，而是一套可离线运行的规则引擎：
 *   - JD 抽取：分节识别 + 正则 + 词库命中
 *   - 匹配分析：关键词覆盖率 + 维度加权打分 + 证据定位
 *   - 风险自检：12 条规则扫描
 *   - 面试话术：模板填充
 * 接入真实模型后（设置里切换服务商），本文件自动不再参与调用。
 * ========================================================= */
(function (global) {
  'use strict';

  var App = global.JD2CV;
  var util = App.util;

  /* ---------------- 词库 ---------------- */
  var DICT = {
    tool: ['Java', 'Spring Boot', 'Spring', 'Spring Cloud', 'SpringCloud', 'MyBatis', 'MyBatis-Plus', 'MyBatisPlus',
      'MySQL', 'Redis', 'Kafka', 'RabbitMQ', 'Elasticsearch', 'Nacos', 'Dubbo', 'RocketMQ', 'Netty', 'JVM',
      'Maven', 'Gradle', 'Git', 'Linux', 'Docker', 'Kubernetes', 'K8s', 'Nginx', 'Tomcat', 'ZooKeeper', 'xxl-job',
      'ShardingSphere', 'Gateway'],
    method: ['微服务', '分布式', '高并发', '多线程', '线程池', '并发编程', '消息队列', '缓存', '分布式事务', '幂等性',
      '秒杀', '限流', '熔断', '降级', '分库分表', '读写分离', '索引优化', 'SQL优化', '性能调优', '设计模式',
      '接口设计', 'RESTful', '单元测试', '集成测试', 'CI/CD', '代码评审', '重构', '领域驱动', 'DDD', '状态机',
      '灰度发布', '链路追踪'],
    biz_java: ['订单', '下单', '支付', '库存', '商品', '优惠券', '促销', '秒杀', '购物车', '会员', '积分', '对账',
      '结算', '网关', '鉴权', '权限', '定时任务', '导出', '报表系统', '用户中心'],
    soft: ['跨部门', '需求分析', '技术方案', '架构设计', '技术文档', '团队协作', '项目推进', '沟通协调', '排期', '代码走查', '复盘']
  };
  var ALL_WORDS = [].concat(DICT.tool, DICT.method, DICT.biz_java, DICT.soft);

  var CITIES = ['北京', '上海', '广州', '深圳', '杭州', '成都', '南京', '武汉', '苏州', '西安', '长沙', '重庆',
    '天津', '青岛', '郑州', '合肥', '福州', '厦门', '东莞', '佛山', '宁波', '无锡', '济南', '大连', '珠海'];

  var TRACK_DICT = { java: DICT.biz_java, general: DICT.soft };

  /* ---------------- 通用小工具 ---------------- */
  function norm(t) {
    return String(t || '')
      .replace(/\r/g, '')
      .replace(/[ \t\u00a0]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  function hasWord(text, w) {
    return text.toLowerCase().indexOf(String(w).toLowerCase()) >= 0;
  }
  function pickWords(text) {
    var out = [];
    ALL_WORDS.forEach(function (w) { if (hasWord(text, w) && out.indexOf(w) < 0) out.push(w); });
    return out;
  }
  function sentenceOf(text, word) {
    var parts = String(text).split(/[\n。；;]/);
    for (var i = 0; i < parts.length; i++) {
      if (hasWord(parts[i], word) && parts[i].trim().length > 4) return parts[i].trim().slice(0, 46);
    }
    return '';
  }

  /* ============================================================
   * 1. JD 结构化抽取
   * ============================================================ */
  var SEC_DUTY = /(岗位职责|工作职责|工作内容|职位描述|职责描述|你将负责|主要工作|Responsibilities)/i;
  var SEC_REQ = /(任职要求|岗位要求|任职资格|职位要求|应聘条件|我们期待|你需要具备|技能要求|Requirements|Qualifications)/i;
  var SEC_END = /(公司简介|关于我们|福利待遇|工作时间|薪资福利|简历投递|联系方式|温馨提示|举报|该职位|相似职位|猜你喜欢|更多岗位)/;

  /* ---- 标题：去平台前缀/薪资尾巴/噪声，保留（方向）括号 ---- */
  var PLATFORM_WORDS = /(BOSS直聘|智联招聘|前程无忧|猎聘|拉勾|脉脉|看准|实习僧|牛客)/;
  var NOISE_HEAD = /(双休|单休|五险|六险|节假日|团建|下午茶|年终奖|绩效|股票|期权|弹性工作|上市公司|外企)/;
  var TITLE_RE = /(工程师|开发|架构师|研发|后端|Java|运营|经理|专员|主管|总监|顾问|助理|实习生|策划|设计师|产品|BP|专家|负责人|算法|测试|风控|销售|客服|教研|课程|财务|人事)/;

  function cleanTitleToken(s) {
    var t = String(s || '');
    // 去【急招】【BOSS直聘】这类噪声前缀
    t = t.replace(/(^|\s)[【\[]\s*[^】\]\s]*[】\]]\s*/g, function (m, lead) {
      return /(招|聘|急|直聘|社招|校招|猎聘|智联|无忧)/.test(m) ? lead : m;
    });
    t = t.replace(/^[\s:：|·\-—]*/, '');
    // 去薪资尾巴：月薪30-60K / 30-50K·15薪 / 30-60K
    t = t.replace(/月薪\s*[\d.]+.*$/g, '')
      .replace(/\s*\d+[\d.]*\s*[-–~至]\s*[\d.]+[\d.]*\s*[kK千wW万].*$/g, '')
      .replace(/\s*\d+\s*薪.*$/g, '');
    var n = t.search(NOISE_HEAD);
    if (n > 0) t = t.slice(0, n);
    return t.trim();
  }

  function extractTitle(ls) {
    var head = ls.slice(0, 14);
    var best = '';
    head.forEach(function (s) {
      var t = cleanTitleToken(s);
      if (t.length >= 2 && t.length <= 32 && TITLE_RE.test(t) && !PLATFORM_WORDS.test(t)) {
        if (!best || t.length < best.length) best = t;
      }
    });
    if (!best) {
      head.forEach(function (s) {
        var t = cleanTitleToken(s);
        if (t.length >= 2 && t.length <= 40 && !PLATFORM_WORDS.test(t)
          && !/^(岗位|职位|任职|工作|职责|职位描述|职责描述|招聘|急招)/.test(t)) {
          if (!best || t.length < best.length) best = t;
        }
      });
    }
    return best || (head[0] || '').slice(0, 26);
  }

  /* ---- 公司：只在头部区域找，跳过句子中间/公司简介里的误命中 ---- */
  function extractCompany(text) {
    var head = text.slice(0, 600);
    function cleanCtx(idx) {
      var before = head.slice(Math.max(0, idx - 7), idx);
      if (/(，|。|；|、|！|？|：|负责|做|进行|开展|参与|跟踪|推动)/.test(before)) return false;
      if (/(是一家|我们|成立于|致力于|专注|位于|旗下)/.test(before)) return false;
      return true;
    }
    function cleanName(name) {
      // 贪婪匹配可能把「我们是一家专注于…」吞进结果，直接内部排除
      return !/(我们|是一家|成立于|致力于|专注|位于|旗下|目前|期待|加入|欢迎|招聘|急招|高成长|员工)/.test(name);
    }
    var strongRe = /([\u4e00-\u9fa5A-Za-z0-9（）()]{2,22}(?:股份有限公司|有限公司|集团|银行|证券|事务所))/g;
    var m;
    while ((m = strongRe.exec(head)) !== null) { if (cleanCtx(m.index) && cleanName(m[1])) return m[1]; }
    var weakRe = /([\u4e00-\u9fa5A-Za-z0-9（）()]{2,20}(?:科技|网络|信息|技术|数据|咨询|传媒|电商|金融|智能|互联|实业))\s*(公司)?/g;
    while ((m = weakRe.exec(head)) !== null) {
      if (!cleanCtx(m.index) || !cleanName(m[1]) || PLATFORM_WORDS.test(m[1])) continue;
      // 后面紧跟岗位词说明是标题片段而非公司名（如「某科技公司Java高级开发工程师」）
      var after = head.slice(m.index + m[0].length, m.index + m[0].length + 2);
      if (/^(分析|主管|经理|工程师|总监|专员|专家|设计师|运营|开发|算法|测试|顾问|助理|实习生|负责人|产品|策划|风控|销售|数据|金融)/.test(after)) continue;
      return m[1] + (m[2] || '');
    }
    return '';
  }

  /* ---- 硬性门槛：优先只在“任职要求”分节里取（含标题行内联内容） ---- */
  var HARD_RE = /(本科|硕士|博士|大专|学历|专业|统招|应届|\d\s*年以上|证书|持证|CPA|CFA|FRM|CDA|英语|四六级|CET)/;
  var HARD_NOISE = /(月薪|\d+\s*[-–~至]\s*\d+\s*[kK千]|薪·|·\d+\s*薪|岗位职责|任职要求|工作职责|工作内容|职位描述|职责描述|福利待遇|公司简介|工作地|办公地|薪资|联系方式|简历投递)/;
  var ADDR_RE = /(省|市|区|大厦|写字楼|地铁|号线|大道|街道)/;

  function extractHard(ls, reqIdx) {
    var src = reqIdx >= 0 ? ls.slice(reqIdx + 1, reqIdx + 16) : [];
    var inline = reqIdx >= 0 ? sectionHeadContent(ls[reqIdx]) : '';
    if (inline && inline.length > 3) src.unshift(inline);
    if (!src.length) src = ls;
    var out = [];
    src.forEach(function (s0) {
      var s = s0.replace(/^[\s（(]*[一二三四五六七八九十0-9]+\s*[)）、．.]+/, '').replace(/^[\s：:、.．]*/, '').trim();
      if (!HARD_RE.test(s) || HARD_NOISE.test(s)) return;
      if (ADDR_RE.test(s) && !/(学历|专业|证书|统招|CET|四六级)/.test(s)) return;
      if (s.length < 4 || s.length >= 90 || out.indexOf(s) >= 0 || out.length >= 6) return;
      out.push(s);
    });
    return out;
  }

  /* ---- 职责 / 技能分节 ---- */
  var DUTY_WORD = /(负责|主导|搭建|推动|制定|优化|设计|分析|维护|支持|带教|输出|参与|落地|统筹|规划|提升|跟踪|执行|管理|运营|监控|调研|梳理|协调|交付|复盘|沉淀)/;
  var REQ_WORD = /(学历|专业|经验|熟练|精通|熟悉|掌握|优先|及以上|年以上|沟通|抗压|自驱|责任心|逻辑|证书|英语)/;

  function sectionHeadContent(line) {
    return line.replace(SEC_DUTY, '').replace(SEC_REQ, '')
      .replace(/^[\s：:、.．]*/, '')
      .replace(/^\d+\s*[、.)．]\s*/, '')
      .replace(/^[一二三四五六七八九十]+\s*[、.)．]\s*/, '')
      .trim();
  }

  function jdExtract(payload) {
    var text = norm(payload.text);
    if (text.length < 30) throw new Error('文本内容过短，无法识别岗位信息');
    var ls = util.lines(text);

    // 定位分节标题行
    var dutyIdx = -1, reqIdx = -1;
    for (var i = 0; i < ls.length; i++) {
      if (dutyIdx < 0 && SEC_DUTY.test(ls[i])) dutyIdx = i;
      if (reqIdx < 0 && SEC_REQ.test(ls[i])) reqIdx = i;
      if (dutyIdx >= 0 && reqIdx >= 0) break;
    }

    // 职责：有标题 → 标题后到任职要求之间；只有任职要求 → 其前含动作词的正文
    var dutiesArr = [];
    if (dutyIdx >= 0) {
      var end = reqIdx > dutyIdx ? reqIdx : ls.length;
      var dh = sectionHeadContent(ls[dutyIdx]);
      for (var j = dutyIdx + 1; j < end && dutiesArr.length < 40; j++) {
        var dl = ls[j];
        if (SEC_REQ.test(dl) || SEC_END.test(dl)) break;
        if (dl.length > 3 && dl.length < 200 && (DUTY_WORD.test(dl) || /^[\d]/.test(dl) || /^[一二三四五六七八九十][、.]/.test(dl))) {
          dutiesArr.push(dl.replace(/\s+/g, ' '));
        }
      }
      if (!dutiesArr.length && dh) dutiesArr.push(dh);
    } else if (reqIdx >= 0) {
      for (var j2 = 0; j2 < reqIdx; j2++) {
        var pl = ls[j2];
        if (pl.length < 8 || PLATFORM_WORDS.test(pl)) continue;
        if (/(\d+\s*[-–~至]\s*\d+\s*[kK千]|薪·|·\d+\s*薪)/.test(pl)) continue;
        if (DUTY_WORD.test(pl) && !SEC_END.test(pl) && !/^(岗位亮点|公司|工作地|薪资|福利|标签|亮点)/.test(pl)) {
          dutiesArr.push(pl.replace(/\s+/g, ' '));
        }
      }
    }
    var duties = dutiesArr.join('\n');

    // 技能：任职要求分节（含标题行内联内容）
    var skillsArr = [];
    if (reqIdx >= 0) {
      var inline = sectionHeadContent(ls[reqIdx]);
      if (inline && inline.length > 3) skillsArr.push(inline);
      for (var k = reqIdx + 1; k < ls.length && skillsArr.length < 40; k++) {
        var sl = ls[k];
        if (SEC_DUTY.test(sl) || SEC_END.test(sl)) break;
        if (sl.length > 3 && sl.length < 200 && !/^(岗位亮点|相似职位|猜你喜欢|公司简介|福利待遇|工作时间)/.test(sl)) {
          skillsArr.push(sl.replace(/^[\s：:、.．]*/, '').replace(/\s+/g, ' '));
        }
      }
    }
    var skills = skillsArr.join('\n');
    // 两个分节都没有 → 按动作词/要求词启发式归类
    if (dutyIdx < 0 && reqIdx < 0) {
      var d = [], r = [];
      ls.forEach(function (s) {
        if (s.length < 8 || s.length > 160) return;
        if (REQ_WORD.test(s) && !DUTY_WORD.test(s)) r.push(s);
        else d.push(s);
      });
      if (!r.length && d.length) r = d.splice(Math.ceil(d.length / 2));
      duties = d.join('\n');
      skills = r.join('\n');
    }

    // 薪资
    var salary = '';
    var m = text.match(/(\d{1,3})\s*[-–~至]\s*(\d{1,3})\s*[kK千]\s*[·\s]*(\d{1,2}\s*薪)?/);
    if (m) salary = m[1] + '-' + m[2] + 'K' + (m[3] ? ' · ' + m[3].replace(/\s/g, '') : '');
    if (!salary) {
      var m2 = text.match(/(\d{4,6})\s*[-–~至]\s*(\d{4,6})\s*元/);
      if (m2) salary = m2[1] + '-' + m2[2] + '元/月';
    }

    // 城市
    var city = '';
    for (var c = 0; c < CITIES.length; c++) { if (text.indexOf(CITIES[c]) >= 0) { city = CITIES[c]; break; } }
    var addr = text.match(/(工作地[点址]|办公地[点址])[：: ]\s*([^\n]{2,30})/);
    if (addr) city = addr[2].trim();

    var hardArr = extractHard(ls, reqIdx);
    var keywords = pickWords(text).slice(0, 16);

    return {
      title: extractTitle(ls),
      company: extractCompany(text),
      salary: salary, city: city,
      hard: hardArr.join('\n'),
      duties: duties, skills: skills, keywords: keywords
    };
  }

  /* ============================================================
   * 2. 经历重写（STAR）
   * ============================================================ */
  var ORAL = [
    [/(负责了?|主要负责|主要是|帮忙|协助着?|配合着?|参与了?一?些?)/g, ''],
    [/(还有就是|然后就是|另外还有|之类的|等等|什么的|balabala)/g, ''],
    [/(比较|还不错|挺好的|不错|一些|大概|差不多|基本上|大约)/g, ''],
    [/(领导比较满意|效果还可以|反响不错|大家都说好)/g, '获得业务方认可']
  ];
  var VERBS = ['主导', '搭建', '推动', '设计', '优化', '拆解', '沉淀', '牵头', '复盘', '落地'];

  function rewrite(payload) {
    var raw = norm(payload.raw);
    if (!raw) throw new Error('原始描述为空，先写几句流水账再交给 AI');
    var detail = payload.mode === 'detail';
    var track = payload.track || 'general';
    var jdWords = payload.jd ? pickWords([payload.jd.duties, payload.jd.skills, payload.jd.title].join('\n')) : [];
    var trackWords = TRACK_DICT[track] || DICT.soft;

    // 拆句 → 清洗口语
    var segs = raw.split(/[。；;\n]/).map(function (s) {
      ORAL.forEach(function (r) { s = s.replace(r[0], r[1]); });
      return s.trim();
    }).filter(function (s) { return s.length > 3; });

    if (!segs.length) segs = [raw];

    var out = [];
    segs.forEach(function (s, i) {
      var verb = VERBS[i % VERBS.length];
      var hasNum = /\d/.test(s);
      var kw = jdWords[i % Math.max(jdWords.length, 1)] || trackWords[i % trackWords.length];
      var line;
      if (detail) {
        line = verb + s.replace(/^(我|本人)/, '') +
          '：明确需求与边界后，拆解为可执行的技术落地路径，联合' + ['业务方', '产品与研发', '测试与运维', '技术负责人'][i % 4] + '推进；'
          + (hasNum ? '最终' + s.match(/\d+[^，,。；;]*/)[0] + '，' : '最终【补充数据：如接口耗时降低 xx%、QPS 提升 xx】，')
          + '相关方法沉淀为' + (kw ? kw + '相关' : '') + '标准流程复用。';
      } else {
        line = verb + s.replace(/^(我|本人)/, '')
          + (hasNum ? '' : '，【补充数据：量化结果】')
          + (kw && !hasWord(s, kw) ? '（涉及' + kw + '）' : '');
      }
      out.push('- ' + line.replace(/，，/g, '，').replace(/：\s*：/g, '：'));
    });

    var limit = detail ? 6 : 4;
    if (out.length > limit) out = out.slice(0, limit);
    if (detail && out.length < 4) {
      out.push('- 复盘项目全过程，输出方法论文档并在团队内分享，推动【补充数据：如 x 个同类场景】复用。');
    }
    return out.join('\n');
  }

  /* ============================================================
   * 3. 个人简介 / 技能
   * ============================================================ */
  function summary(payload) {
    var p = payload.profile, jd = payload.jd || {};
    var years = p.basics.years || '多';
    var target = jd.title || p.basics.jobTarget || '目标岗位';
    var resumeText = App.AI.resumeDigest(p);
    var words = pickWords(resumeText).slice(0, 6);
    var nums = resumeText.match(/\d+(\.\d+)?\s*(%|pt|万|亿|倍|人|个|天|小时)/g) || [];
    return years + '经验的' + (p.basics.jobTarget || 'Java 后端开发') + '从业者，'
      + '核心能力覆盖 ' + (words.slice(0, 4).join('、') || '【补充：核心能力标签】') + '。'
      + '曾' + (nums.length ? '交付 ' + nums.slice(0, 2).join('、') + ' 级别的量化成果' : '主导多个从 0 到 1 的项目落地（【补充数据：量化成果】）')
      + '，习惯把复杂需求拆成清晰的模块与可验证的技术方案。'
      + '目标岗位「' + target + '」所要求的 ' + (jd.keywords && jd.keywords.length ? jd.keywords.slice(0, 3).join('、') : words.slice(0, 3).join('、'))
      + ' 均有实战积累，可快速上手承接业务需求。';
  }

  function skills(payload) {
    var p = payload.profile, jd = payload.jd || {};
    var mine = pickWords((p.skills || '') + '\n' + App.AI.resumeDigest(p));
    var need = jd.keywords && jd.keywords.length ? jd.keywords : pickWords([jd.duties, jd.skills].join('\n'));
    var miss = need.filter(function (w) { return mine.indexOf(w) < 0; });
    function group(list) { return list.filter(function (w) { return mine.indexOf(w) >= 0; }); }
    var out = [];
    out.push('技术栈：' + (group(DICT.tool).join('、') || '【补充：Java / Spring Boot / MySQL / Redis 及熟练度】'));
    out.push('架构方法：' + (group(DICT.method).join('、') || '【补充：微服务 / 高并发 / 性能调优等实践】'));
    var bizAll = DICT.biz_java;
    out.push('业务理解：' + (group(bizAll).join('、') || '【补充：所在业务的订单 / 支付 / 库存等核心链路】'));
    if (miss.length) out.push('待补充（JD 要求但简历未体现，建议补足或删去）：' + miss.slice(0, 10).join('、'));
    return out.join('\n');
  }

  /* ============================================================
   * 4. 匹配度分析
   * ============================================================ */
  function match(payload) {
    var p = payload.profile, jd = payload.jd || {};
    var resumeText = App.AI.resumeDigest(p);
    var jdText = [jd.title, jd.hard, jd.duties, jd.skills].join('\n');
    var need = (jd.keywords && jd.keywords.length ? jd.keywords : pickWords(jdText));
    if (!need.length) need = pickWords(jdText).concat(['Java']);

    var hit = [], miss = [];
    need.forEach(function (w) { (hasWord(resumeText, w) ? hit : miss).push(w); });

    var cover = need.length ? hit.length / need.length : 0;

    // 维度评分
    var descText = (p.work || []).concat(p.project || []).map(function (x) { return x.desc || x.raw || ''; }).join('\n');
    var numCount = (descText.match(/\d+(\.\d+)?\s*(%|pt|万|亿|倍|人|个|天|小时|K)/g) || []).length;
    var quantScore = util.clamp(35 + numCount * 12, 30, 96);

    var yearNeed = (jdText.match(/(\d)\s*年以上/) || [])[1];
    var yearHave = (String(p.basics.years).match(/\d+/) || [])[0];
    var expScore = 70;
    if (yearNeed && yearHave) expScore = Number(yearHave) >= Number(yearNeed) ? 92 : util.clamp(50 + (yearHave / yearNeed) * 35, 40, 85);
    else if (yearHave) expScore = 78;

    var cityScore = (!jd.city || !p.basics.city) ? 75 : (jd.city.indexOf(p.basics.city) >= 0 || p.basics.city.indexOf(jd.city) >= 0 ? 96 : 55);

    var skillScore = util.clamp(Math.round(cover * 100), 20, 98);
    var atsScore = util.clamp(Math.round(cover * 85 + (p.basics.jobTarget && jd.title && hasWord(p.basics.jobTarget, jd.title.slice(0, 4)) ? 15 : 5)), 20, 98);

    var dims = [
      { name: '技能匹配', score: skillScore, note: '命中 ' + hit.length + '/' + need.length + ' 个岗位关键词' },
      { name: '经验年限', score: Math.round(expScore), note: yearNeed ? ('JD 要求 ' + yearNeed + ' 年，简历为 ' + (yearHave || '未填') + ' 年') : '岗位未明确年限要求' },
      { name: '成果量化', score: quantScore, note: '经历中共出现 ' + numCount + ' 处量化数据' },
      { name: '地点匹配', score: cityScore, note: (jd.city || '未知') + ' vs ' + (p.basics.city || '未填') },
      { name: 'ATS 关键词覆盖', score: atsScore, note: '影响机器初筛通过率' }
    ];
    var score = Math.round(dims.reduce(function (a, d, i) { return a + d.score * [0.32, 0.16, 0.22, 0.1, 0.2][i]; }, 0));

    var level = score >= 80 ? '高度匹配，建议立即投递，重点强化前 3 条建议'
      : score >= 65 ? '基本匹配，补齐缺口后投递成功率明显提升'
        : score >= 50 ? '部分匹配，需针对性改写简历并补充相关项目经历'
          : '匹配度偏低，建议调整投递方向或先补足硬性缺口';

    var strengths = hit.slice(0, 8).map(function (w) {
      var ev = sentenceOf(resumeText, w);
      return '**' + w + '**：简历中已有体现' + (ev ? '（"' + ev + '…"）' : '') + '，面试时准备 1 个可展开的细节案例。';
    });
    if (!strengths.length) strengths.push('暂未识别到与 JD 直接对应的能力点，建议先补充经历描述。');

    var gaps = miss.slice(0, 8).map(function (w) {
      var high = DICT.tool.indexOf(w) >= 0 || (jd.hard && hasWord(jd.hard, w));
      return '**' + w + '**（' + (high ? '高风险 · 可能被硬性筛掉' : '中风险 · 影响加分项') + '）：'
        + (high ? '若实际具备，务必在技能栏与经历中各出现一次；若不具备，准备替代能力的说服话术。'
          : '可在项目描述中补一句相关动作，避免机器筛选漏检。');
    });
    if (!gaps.length) gaps.push('未发现明显关键词缺口，重点转向成果量化与表达优化。');

    var sug = [];
    if (miss.length) sug.push({ target: '专业技能栏', action: '追加一行「' + miss.slice(0, 5).join('、') + '」，其中真实掌握的标注熟练度，未掌握的不要写。' });
    if (numCount < 4) sug.push({ target: '工作经历（全部）', action: '至少补 ' + (4 - numCount) + ' 处量化结果。示例：把"优化了下单接口"改成"重构下单链路缓存与限流逻辑，接口 P99 延迟由 380ms 降至 120ms"。' });
    if (jd.title && p.basics.jobTarget && !hasWord(p.basics.jobTarget, jd.title.slice(0, 3))) {
      sug.push({ target: '求职意向', action: '直接改为 JD 岗位名「' + jd.title + '」，ATS 系统对岗位名完全匹配加权很高。' });
    }
    if (jd.duties) {
      var firstDuty = util.lines(jd.duties)[0] || '';
      if (firstDuty) sug.push({ target: '工作经历第 1 段（HR 视线焦点）', action: '第一条要正面回应 JD 首条职责「' + firstDuty.slice(0, 30) + '…」，改写示例：主导' + firstDuty.slice(0, 18) + '相关工作，覆盖【补充：规模】，实现【补充：结果】。' });
    }
    sug.push({ target: '个人简介', action: '把「' + (jd.keywords || need).slice(0, 3).join('、') + '」自然嵌入前两句，简历第一屏就完成关键词命中。' });

    return {
      score: score, level: level, dimensions: dims,
      strengths: strengths, gaps: gaps, suggestions: sug,
      keywords: { hit: hit, miss: miss }
    };
  }

  /* ============================================================
   * 5. 风险自检（规则扫描）
   * ============================================================ */
  var BAD_WORDS = ['认真负责', '积极主动', '吃苦耐劳', '团队精神', '抗压能力强', '良好的沟通能力', '熟悉办公软件',
    '有责任心', '学习能力强', '性格开朗', '一些', '大概', '差不多', '还不错', '帮忙', '打杂'];
  var WEAK_START = /^(负责|参与|协助|配合|做了|从事)/;

  function audit(payload) {
    var p = payload.profile;
    var issues = [];
    function add(level, where, problem, fix) { issues.push({ level: level, where: where, problem: problem, fix: fix }); }

    // 基础信息
    if (!p.basics.name) add('high', '基础信息', '缺少姓名', '补齐姓名、手机号、邮箱三项，HR 无法联系等于白投。');
    if (!p.basics.phone || !p.basics.email) add('high', '基础信息', '联系方式不完整', '手机号与邮箱必须同时提供，邮箱建议用 姓名拼音@gmail/163，避免 QQ 号昵称邮箱。');
    if (!p.basics.jobTarget) add('mid', '求职意向', '未写明求职岗位', '写成与 JD 完全一致的岗位名，便于 ATS 命中。');
    if (!p.basics.summary) add('mid', '个人简介', '缺少个人简介', '用 3-4 句写清：经验年限 + 能力标签 + 代表成果 + 岗位契合点。');
    else if (p.basics.summary.length < 40) add('low', '个人简介', '个人简介过短，信息量不足', '扩写到 100-160 字，至少包含 1 个量化成果。');

    // 经历
    var expList = (p.work || []).map(function (x) { return { t: '工作经历', name: x.company || '未命名公司', d: x.desc || x.raw, o: x }; })
      .concat((p.project || []).map(function (x) { return { t: '项目经历', name: x.name || '未命名项目', d: x.desc || x.raw, o: x }; }));

    var totalNum = 0;
    expList.forEach(function (e, i) {
      var where = e.t + '·' + e.name;
      if (!e.d || e.d.trim().length < 15) {
        add('high', where, '经历描述为空或过短', '至少写 3 条：做了什么（动作）→ 怎么做（方法）→ 结果如何（数据）。');
        return;
      }
      var nums = (e.d.match(/\d+(\.\d+)?\s*(%|pt|万|亿|倍|人|个|天|小时|K)/g) || []);
      totalNum += nums.length;
      if (!nums.length) add('high', where, '全段没有任何量化数据', '每段至少 2 个数字：规模（多少用户/多少张表）、效率（时间缩短多少）、结果（指标提升多少）。');
      var bad = BAD_WORDS.filter(function (w) { return hasWord(e.d, w); });
      if (bad.length) add('mid', where, '出现空话/口语化表述：' + bad.join('、'), '删除形容词，换成可验证的动作与数据。如"认真负责"→"独立维护 20+ 张日报，连续 12 个月零差错"。');
      var ls = util.lines(e.d);
      var weak = ls.filter(function (s) { return WEAK_START.test(s); });
      if (weak.length >= Math.max(2, ls.length * 0.6)) add('mid', where, '多数条目以"负责/参与/协助"开头，只有职责没有成果', '换成主导/搭建/推动/优化等强动词，并在句尾补结果。');
      var longLine = ls.filter(function (s) { return s.length > 85; });
      if (longLine.length) add('low', where, '存在超长句（' + longLine.length + ' 处），HR 6 秒扫描读不完', '拆成两条，每条控制在 25-45 字。');
      if (!e.o.start || !e.o.end) add('low', where, '起止时间不完整', '统一使用 YYYY.MM 格式，如 2023.03-至今。');
    });
    if (!expList.length) add('high', '经历', '没有任何工作或项目经历', '应届生可用课程项目、竞赛、实习替代，至少写 1 段完整 STAR。');

    // 技能与证书
    if (!p.skills) add('mid', '专业技能', '未填写技能栏', '按「工具 / 方法 / 业务」三类书写，并标注熟练度（了解/熟练/精通）。');
    else if (!/熟练|精通|掌握|了解/.test(p.skills)) add('low', '专业技能', '技能未标注掌握程度', '给核心技能加熟练度标注，避免面试官逐项试探。');
    if (p.skills && /熟悉办公软件|会用电脑/.test(p.skills)) add('low', '专业技能', '存在无区分度的技能项', '删掉 Office 这类默认技能，把位置留给 Spring Boot、Redis、MySQL 等核心技能。');

    // 时间线
    var years = (p.work || []).map(function (w) { return w.start; }).filter(Boolean);
    if (years.length >= 2) {
      var sorted = years.slice().sort().reverse();
      if (sorted.join() !== years.join()) add('low', '工作经历顺序', '经历未按时间倒序排列', '最近的经历放最上面，HR 默认从上往下读。');
    }

    var high = issues.filter(function (i) { return i.level === 'high'; }).length;
    var mid = issues.filter(function (i) { return i.level === 'mid'; }).length;
    var low = issues.length - high - mid;
    var score = util.clamp(100 - high * 11 - mid * 5 - low * 2 + (totalNum >= 6 ? 5 : 0), 20, 99);
    if (!issues.length) issues.push({ level: 'low', where: '整体', problem: '未发现明显问题', fix: '可进一步找目标岗位在职者做定向 Review。' });
    return { score: score, issues: issues };
  }

  /* ============================================================
   * 6. 面试工具
   * ============================================================ */
  function interview(payload) {
    var p = payload.profile, jd = payload.jd || {}, kind = payload.kind;
    var name = p.basics.name || '我';
    var years = p.basics.years || '若干';
    var target = jd.title || p.basics.jobTarget || '这个岗位';
    var resumeText = App.AI.resumeDigest(p);
    var words = pickWords(resumeText);
    var nums = resumeText.match(/[^，。；\n]{0,18}\d+(\.\d+)?\s*(%|pt|万|亿|倍)[^，。；\n]{0,12}/g) || [];
    var w0 = (p.work || [])[0] || {}, w1 = (p.work || [])[1] || {};

    if (kind === 'intro1') {
      return '面试官您好，我是' + name + '，' + years + '的' + (p.basics.jobTarget || '相关方向') + '经验，目前在' + (w0.company || '【补充公司】') + '担任' + (w0.title || '【补充职位】') + '。\n\n'
        + '我的能力主要集中在两块：一是' + (words[0] || '【能力一】') + '，' + (nums[0] ? '典型成果是' + nums[0].trim() : '【补充：一个量化成果】') + '；'
        + '二是' + (words[1] || '【能力二】') + '，' + (nums[1] ? '例如' + nums[1].trim() : '【补充：一个量化成果】') + '。\n\n'
        + '我关注到贵司这个「' + target + '」岗位需要' + ((jd.keywords || words).slice(0, 2).join('和') || '【JD 核心要求】')
        + '，这正好是我这两年一直在做的事情，所以希望能加入团队，把过往的方法论迁移过来快速产出。以上是我的简单介绍，谢谢。';
    }

    if (kind === 'intro3') {
      return '面试官您好，我是' + name + '，先用三分钟简单介绍一下自己。\n\n'
        + '【一句话定位】我是一名' + years + '经验的' + (p.basics.jobTarget || '业务分析') + '从业者，擅长把模糊的业务问题拆成可量化的指标和可执行的方案。\n\n'
        + '【职业主线】\n'
        + '第一段是' + (w1.company || w0.company || '【公司A】') + '，做' + (w1.title || w0.title || '【职位】') + '。这个阶段主要打基础，'
        + (w1.desc || w1.raw || w0.desc || w0.raw || '【补充：这段经历做的事情】').split('\n')[0].slice(0, 60) + '。\n'
        + '第二段是现在的' + (w0.company || '【公司B】') + '，角色从执行转向主导。代表性的工作是'
        + ((p.project || [])[0] ? (p.project[0].name + '，' + String(p.project[0].desc || p.project[0].raw || '').split('\n')[0].slice(0, 70)) : '【补充：主导的项目 + 结果】')
        + '，' + (nums[0] ? '最终' + nums[0].trim() : '【补充：量化结果】') + '。\n\n'
        + '【能力总结】沉淀下来三个能力：' + (words.slice(0, 3).join('、') || '【能力标签】') + '。'
        + '工具层面' + (pickWords(p.skills || '').slice(0, 4).join('、') || '【工具】') + '都可以独立完成从取数到输出结论的闭环。\n\n'
        + '【为什么是这个岗位】看 JD 里提到' + ((jd.keywords || words).slice(0, 3).join('、') || '【JD 要求】')
        + '，和我现在做的事情重合度很高；同时贵司在' + (jd.city || '【城市】') + '这块业务的体量更大，对我来说是能力可以继续放大的平台。这是我的介绍，谢谢。';
    }

    // qa
    var kw = (jd.keywords && jd.keywords.length ? jd.keywords : words);
    var items = [
      { q: '请介绍一个你最有成就感的项目，说明你在其中的具体作用。', a: '用 STAR 讲' + ((p.project || [])[0] ? (p.project[0].name) : '你最强的项目') + '：\n① 背景与目标（业务当时的痛点、性能/稳定性问题、你要解决什么）\n② 你的动作（重点讲你个人的设计决策，不要说"我们"）\n③ 技术细节（准备被追问：架构怎么拆、QPS/数据量多少、遇到什么坑怎么排）\n④ 结果与影响（量化 + 后续是否复用沉淀）' },
      { q: '这个岗位要求' + (kw[0] || '核心技能') + '，你的实际水平如何？', a: '先给结论（熟练/精通），再给证据链：做过什么系统 → 承载多大并发/数据量 → 解决了什么问题。避免只说"熟练"，一定要带一个具体案例，最好能讲清底层原理。' },
      { q: '线上接口突然变慢了，你会怎么排查？', a: '给完整排查链路：看监控与告警 → 确认是单机还是全局 → 查慢日志 / 链路追踪 → 分 CPU / 内存 / IO / GC / 依赖下游 逐层定位 → 给出临时降级与根治方案，并沉淀复盘。展示排查方法论比背八股更重要。' },
      { q: '你设计一个高并发下单接口，主要考虑哪些点？', a: '从四层讲：① 接口层（参数校验、幂等、限流）② 服务层（本地缓存/分布式锁、事务边界、异步削峰）③ 存储层（分库分表、读写分离、热点 key）④ 兜底（重试、降级、对账补偿）。重点讲清楚每个决策的 trade-off。' },
      { q: '你简历里写的「' + (nums[0] ? nums[0].trim() : '某项性能提升数据') + '」是怎么测出来的？', a: '（压力题）必须能还原口径：压测工具与场景、并发模型、基线是什么、硬件/环境、你的改动前后对比、是否有其他变量。诚实说明团队协作部分，切勿夸大。' },
      { q: '为什么从上一家离职 / 为什么想换工作？', a: '只讲发展导向，不讲人际与抱怨。模板：现在的工作我已经能稳定产出，但业务体量/技术深度上升空间有限，而贵司这个岗位在' + (kw[2] || '目标方向') + '上更深入，是我想继续积累的。' },
      { q: '如果让你从 0 接手一个陌生的老系统，你会怎么做？', a: '给框架：先摸清业务与流量 → 看架构与代码结构、数据库表设计 → 梳理接口清单与依赖 → 用监控补齐可观测性 → 从风险最高的模块（慢接口/不稳定依赖）逐个治理 → 沉淀架构文档与交接清单。' },
      { q: '你还有什么想问我们的？', a: '准备 3 个问题：① 团队当前最想解决的一个技术问题是什么；② 这个岗位半年内的核心考核指标；③ 研发/测试/运维的协作机制。避免开口就问薪资和加班。' }
    ];
    return { items: items };
  }

  App.Mock = {
    jdExtract: jdExtract, rewrite: rewrite, summary: summary, skills: skills,
    match: match, audit: audit, interview: interview,
    DICT: DICT, pickWords: pickWords
  };

})(window);

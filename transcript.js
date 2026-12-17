(function (global) {
  "use strict";
  const missingStates = ["未问到", "不记得", "不愿透露", "不适用"];
  const timestamp = /\[?(\d{1,2}:\d{2}(?::\d{2})?(?:\.\d{1,3})?)\]?/u;
  const standaloneSpeaker = /^(?:受访者|受访用户|用户|客户|顾客|访谈人|主持人|客服|运营|采访者|采访人|提问者|说话人\s*\d+|发言人\s*\d+|Speaker\s*\d+)$/iu;
  const questionRules = [
    [/最近.*(?:玩|打).*什么游戏|主要.*玩.*(?:什么|哪些)游戏|买回来.*玩.*什么/u, "主要游戏"],
    [/(?:主要|平时).*(?:什么|哪个).*设备|用.*(?:什么|哪个).*设备.*玩/u, "主要游戏设备"],
    [/每周.*(?:玩|游戏).*(?:多久|几小时|多少小时)|(?:多久|几小时|多少小时).*每周.*游戏/u, "每周游戏时长"],
    [/这次.*(?:为什么|怎么).*看.*(?:新)?手柄|为什么.*(?:换|买).*手柄/u, "换新触发事件"],
    [/原来.*(?:手柄|设备).*(?:问题|不满意)|旧手柄.*(?:改善|问题)/u, "旧设备问题与改善"],
    [/(?:这次|买手柄).*预算|预算.*(?:多少|大概)/u, "预算原始表述"],
    [/从.*(?:平台|商品|店铺).*后来.*(?:怎么|如何).*挑|从.*浏览.*(?:下单|购买).*过程/u, "购物路径步骤"],
    [/怎么.*(?:跟|向).*朋友.*介绍|朋友.*问.*(?:什么样|怎么样).*手柄/u, "朋友介绍原话"],
    [/(?:最|主要).*吸引.*(?:点|地方)|为什么.*(?:继续了解|点进商品)/u, "最吸引点"],
    [/与.*(?:其他|竞品|别的).*产品.*(?:比较|对比)|比较过.*(?:哪些|什么).*手柄/u, "竞品比较记录"],
    [/选购时.*(?:最想|想).*弄明白|买之前.*(?:最想|想).*知道/u, "关键购物信息问题"],
    [/图片.*视频.*(?:看到|帮助|信息)|商品.*(?:图片|视频).*怎么看/u, "图片视频信息"],
    [/商品.*(?:详细介绍|详情页).*怎么看|详细介绍.*(?:解答|看懂)/u, "详细介绍信息"],
    [/商品评价|测评|玩家讨论/u, "评价测评讨论信息"],
    [/客服.*(?:问|答|解答|帮)|问过客服/u, "客服信息"],
    [/价格.*(?:活动|保障|权益)|活动.*(?:价格|保障)/u, "价格活动保障信息"],
    [/最影响.*(?:决定买不买|购买)|现在.*最大.*(?:顾虑|障碍)/u, "购前最大障碍"],
    [/不买.*(?:怎么选|会选|选择)|不买本品.*(?:选|买)/u, "访谈替代选择"],
    [/用下来.*(?:期待|一样|怎么样)|买之前.*期待.*现在/u, "购后买前看法"],
    [/最认可.*(?:一点|地方|体验)|最满意.*(?:一点|地方|体验)/u, "最认可体验"],
    [/设置.*(?:遇到|问题|阻碍)|操作.*(?:遇到|问题|阻碍)/u, "设置操作阻碍"],
    [/售后.*(?:过程|结果|处理)|申请售后.*(?:怎么样|经历)/u, "售后实际过程结果"],
    [/最希望.*产品.*(?:改善|改进)|产品.*最.*(?:改善|改进)/u, "产品改善期待"],
    [/最希望.*(?:购物信息|服务|页面).*改善/u, "购物信息服务改善"],
    [/振动反馈.*(?:用下来|感觉|体验)/u, "振动购后体验"],
    [/振动反馈.*(?:关注|了解|期待)/u, "振动买前认知"],
  ];

  function segments(text) {
    const result = [];
    const lines = String(text || "").split(/\r\n?|\n/u);
    let current = { speaker: "", time: "", line: 1, text: "" };
    const flush = () => { if (current.text.trim()) result.push({ ...current, text: current.text.trim() }); };
    lines.forEach((raw, index) => {
      const line = raw.trim();
      if (!line) return;
      const time = line.match(timestamp);
      if (time && line.replace(time[0], "").trim() === "") {
        if (current.text.trim()) flush();
        current = { ...current, time: time[1], line: index + 1, text: "" };
        return;
      }
      let speaker = "";
      let content = "";
      if (time) {
        const prefix = line.slice(0, time.index).trim().replace(/[：:\s]+$/u, "");
        const suffix = line.slice(time.index + time[0].length).trim().replace(/^[：:\s]+/u, "");
        if (prefix && prefix.length <= 40) {
          speaker = prefix;
          content = suffix;
        } else if (!prefix) {
          const match = suffix.match(/^([^：:]{1,30})[：:]\s*(.*)$/u) || suffix.match(/^((?:受访者|受访用户|用户|客户|顾客|访谈人|主持人|客服|运营|采访者|采访人|提问者|说话人\s*\d+|发言人\s*\d+|Speaker\s*\d+))\s*$/iu);
          if (match) { speaker = match[1].trim(); content = match[2] || ""; }
        }
      }
      if (!speaker) {
        const match = line.match(/^((?:受访者|受访用户|用户|客户|顾客|访谈人|主持人|客服|运营|采访者|采访人|提问者|说话人\s*\d+|发言人\s*\d+|Speaker\s*\d+))[：:]\s*(.*)$/iu);
        if (match) { speaker = match[1].trim(); content = match[2]; }
        else if (standaloneSpeaker.test(line)) { speaker = line; content = ""; }
      }
      if (speaker) {
        flush();
        current = { speaker, time: time?.[1] || "", line: index + 1, text: content };
      } else {
        if (!current.text) current.line = index + 1;
        current.text += (current.text ? "\n" : "") + line;
      }
    });
    flush();
    return result;
  }

  function speakers(text) {
    return [...new Set(segments(text).map((part) => part.speaker).filter(Boolean))];
  }

  function extract(text, options = {}) {
    const all = segments(text);
    if (!options.speaker && !options.entireTextIsRespondent) throw new Error("请先选择逐字稿中的受访者。没有说话人标记时，需确认全文仅包含受访者发言。");
    if (options.entireTextIsRespondent && all.some((part) => part.speaker)) throw new Error("逐字稿已包含说话人，请选择受访者，不能把所有发言作为用户原声。");
    const selected = options.speaker ? all.filter((part) => part.speaker === options.speaker) : all;
    if (!selected.length) throw new Error("找不到所选受访者的发言，请检查说话人或逐字稿格式。");
    const schema = global.INTERVIEW_CARD_SCHEMA || [];
    const definitions = new Map(schema.flatMap((section) => section.fields).map((field) => [field.key, field]));
    const candidates = [];
    const seen = new Set();
    const add = (key, value, segment, quote, question = "") => {
      const clean = String(value ?? "").trim();
      if (!clean || !definitions.has(key)) return;
      const identity = key + "\n" + clean;
      if (seen.has(identity)) return;
      seen.add(identity);
      candidates.push({ field: key, value: clean, quote: quote.trim(), question, speaker: segment.speaker || "受访者（已确认全文）", time: segment.time, line: segment.line });
    };
    // Only a respondent's immediately following turn can answer an interviewer question.
    if (options.speaker) {
      let asked = [];
      let question = "";
      for (const part of all) {
        if (part.speaker !== options.speaker) {
          asked = part.speaker ? questionRules.filter(([pattern]) => pattern.test(part.text)).map(([, field]) => field) : [];
          question = asked.length ? part.text.trim().slice(0, 300) : "";
          continue;
        }
        if (asked.length !== 1) { asked = []; continue; }
        const answer = part.text.trim().slice(0, 800);
        if (answer && !/^(?:不知道|不记得|没问过|不清楚)[。！!]?$/u.test(answer)) {
          for (const field of asked) {
            if (field === "每周游戏时长") {
              const number = answer.match(/(\d+(?:\.\d+)?)\s*(?:个)?小时/u);
              if (number && !/\d\s*(?:—|-|~|～|到|至)\s*\d|至少|最多|不到|超过/u.test(answer)) add(field, number[1], part, answer, question);
            } else if (field === "预算原始表述") {
              add(field, answer, part, answer, question);
              const number = answer.match(/(\d+(?:\.\d+)?)\s*(?:元|块)/u);
              if (number && !/\d\s*(?:—|-|~|～|到|至)\s*\d|至少|最多|不到|超过|以内|以下|左右/u.test(answer)) add("本次预算", number[1], part, answer, question);
            } else add(field, answer, part, answer, question);
          }
        }
        asked = [];
      }
    }
    const labels = [...definitions.values()].filter((field) => !field.key.startsWith("目标") && !["原声证据", "关键原话", "一句话画像", "主需求", "次需求", "核心吸引对照"].includes(field.key));
    for (const segment of selected) {
      for (const raw of segment.text.split(/[。！？\n]+/u)) {
        const sentence = raw.trim();
        if (!sentence || /[?？]/u.test(sentence)) continue;
        // Only exact labels and explicit first-person facts produce candidates.
        const labeled = sentence.match(/^([^：:]{1,45})[：:]\s*(.+)$/u);
        if (labeled) {
          const definition = labels.find((field) => field.key === labeled[1].trim() || field.label === labeled[1].trim());
          if (definition) {
            const value = labeled[2].trim();
            if (!/[_＿]{2,}|□|______|\[.*?\]/u.test(value)) {
              if (definition.type === "number") {
                if (/^\d+(?:\.\d+)?$/u.test(value)) add(definition.key, value, segment, sentence);
              } else if (definition.type === "select") {
                if (definition.options.includes(value) || missingStates.includes(value)) add(definition.key, value, segment, sentence);
              } else if (definition.type === "multiselect") {
                const values = value.split(/[、,，]/u).map((item) => item.trim());
                if (values.every((item) => definition.options.includes(item))) add(definition.key, values.join("、"), segment, sentence);
              } else {
                add(definition.key, value, segment, sentence);
              }
            }
          }
        }
        let match = sentence.match(/(?:我|本人)(?:今年|现在)?\s*(\d{1,2})\s*(?:岁|周岁)/u);
        if (match) {
          const age = Number(match[1]);
          add("实际年龄", age, segment, sentence);
          add("年龄段", age < 18 ? "18岁以下" : age < 25 ? "18—24岁" : age < 35 ? "25—34岁" : age < 45 ? "35—44岁" : "45岁及以上", segment, sentence);
        }
        match = sentence.match(/(?:我|本人)(?:现在|目前)?(?:是|在做|从事)([^，,；;。！？]{2,35})/u);
        if (match && /学生|工程师|程序员|教师|设计|运营|销售|医生|职员|自由职业|在读|上班|工作/u.test(match[1])) add("职业学生阶段", match[1], segment, sentence);
        match = sentence.match(/(?:我)?(?:最近|主要|平时)(?:在玩|玩的是|玩)([^，,；;。！？]{2,70})/u);
        if (match && !/什么|哪些|多久|多长|多少/u.test(match[1])) add("主要游戏", match[1], segment, sentence);
        match = sentence.match(/(?:我)?(?:主要|平时)(?:用|在|使用)(电脑|PC|手机|Switch|PS5|Xbox|Steam\s*Deck)(?:玩|上|连接|打游戏)/iu);
        if (match) add("主要游戏设备", match[1].toUpperCase() === "PC" ? "电脑" : match[1], segment, sentence);
        match = sentence.match(/每周(?:大概|约|差不多|通常|一般)?\s*(\d+(?:\.\d+)?)\s*(?:个)?小时/u);
        if (match && !/\d\s*(?:—|-|~|～|到|至)\s*\d|至少|最多|不到|超过/u.test(sentence)) add("每周游戏时长", match[1], segment, sentence);
        match = sentence.match(/(?:我)?(?:这次|买手柄)?(?:的)?预算(?:是|为|大概|约)?\s*(\d+(?:\.\d+)?)\s*(?:元|块)/u);
        if (match) {
          add("预算原始表述", sentence, segment, sentence);
          if (!/\d\s*(?:—|-|~|～|到|至)\s*\d|至少|最多|不到|超过|以内|以下|左右/u.test(sentence)) add("本次预算", match[1], segment, sentence);
        }
        if (/(?:我|本人).*(?:担心|犹豫|顾虑)/u.test(sentence)) add("购前最大障碍", sentence, segment, sentence);
        if (/(?:我|本人).*(?:最吸引|最看重|最喜欢)/u.test(sentence)) add("最吸引点", sentence, segment, sentence);
        if (/(?:我|本人).*(?:最后|最终).*(?:决定买|决定下单)/u.test(sentence)) add("真正决定购买原因", sentence, segment, sentence);
        if (/(?:我|本人).*(?:希望|期待).*(?:改善|改进|下一版)/u.test(sentence)) add("产品改善期待", sentence, segment, sentence);
      }
    }
    return { candidates, speaker: options.speaker || "受访者（已确认全文）", segmentCount: selected.length };
  }

  global.InterviewTranscript = { segments, speakers, extract };
})(typeof window === "undefined" ? globalThis : window);

(function (global) {
  "use strict";

  const schema = global.INTERVIEW_CARD_SCHEMA || [];
  const definitions = new Map(schema.flatMap((section) => section.fields).map((field) => [field.key, field]));
  const blocks = global.INTERVIEW_READING_BLOCKS || [];
  const missing = new Set([...(global.INTERVIEW_MISSING_STATES || []), "未问清", "尚未聊到", "未填写", "尚不清楚", "证据不足"]);
  const text = (value) => String(value ?? "").trim();
  const hasValue = (value) => text(value) !== "";
  const isFinding = (value) => hasValue(value) && !missing.has(text(value));
  const escape = (value) => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
  const sectionKeys = (id) => (schema.find((section) => section.id === id)?.fields || []).map((field) => field.key);
  const profileSummary = sectionKeys("summary").filter((key) => key.startsWith("目标") || ["一句话画像", "主需求", "次需求", "需求支撑原话"].includes(key));
  const decisionExtra = ["购前最大障碍", "障碍产生与影响", "已得到解释仍缺条件", "访谈替代选择", "最终没选本品原因", "用户自发产品定位", "核心吸引对照", "核心吸引对照依据", "竞品最强点"];
  const informationExtra = ["购物信息服务改善", "最值得改善电商环节", "具体问题链"];
  const keyGroups = {
    profile: [...sectionKeys("profile"), ...profileSummary],
    decision: [...sectionKeys("path"), ...sectionKeys("product"), ...decisionExtra],
    information: [...sectionKeys("commerce"), ...informationExtra],
    experience: [...sectionKeys("obstacle").filter((key) => ![...decisionExtra, ...informationExtra].includes(key)), "建议先做动作", "需先核实", "产品期待待讨论", "证据不足待补"],
  };
  const interpretation = (key) => key.startsWith("目标") || ["一句话画像", "主需求", "次需求", "用户自发产品定位", "核心吸引对照", "核心吸引对照依据", "竞品最强点", "最值得改善电商环节", "具体问题链", "建议先做动作", "需先核实", "产品期待待讨论", "证据不足待补"].includes(key);
  const compactLabels = {
    "一句话画像": "用户画像", "主需求": "主要需求", "换新触发事件": "换新起因", "主要游戏": "主要游戏", "主要游戏设备": "游戏设备", "主要使用手柄": "在用手柄", "本次预算": "本次预算",
    "真正决定购买原因": "购买理由", "购前最大障碍": "主要顾虑", "决定性那件事": "决定性事件", "最终没选本品原因": "未选本品原因", "最吸引点": "核心吸引", "最后行动或停留点": "最后行动", "竞品比较记录": "比较与取舍",
    "具体问题链": "信息问题链", "关键购物信息问题": "想弄清的问题", "希望提前得到": "希望提前知道", "最值得改善电商环节": "优先改善环节", "购物信息服务改善": "信息服务期待", "信息缺口分类": "信息缺口",
    "最大落差不满意": "体验落差", "最认可体验": "认可体验", "产品改善期待": "产品改进", "售后最需改善": "售后改进", "体验游戏设备场景": "发生场景", "售后实际过程结果": "售后过程与结果", "建议先做动作": "建议动作",
  };
  const displayValue = (item) => {
    const definition = definitions.get(item.key);
    return definition?.type === "number" && definition.unit && Number.isFinite(Number(item.value)) ? `${item.value} ${definition.unit}` : item.value;
  };
  const safeLink = (value) => {
    try { const url = new URL(text(value)); return url.protocol === "https:" && !url.username && !url.password ? url.href : ""; }
    catch { return ""; }
  };

  function entry(record, key) {
    const source = record.fieldSources?.[key] || record.pendingReview?.[key] || {};
    return { key, label: definitions.get(key)?.label || key, value: text(record[key]), source, pending: source.status === "pending" || Boolean(record.pendingReview?.[key]), kind: missing.has(text(record[key])) ? "记录状态" : interpretation(key) ? "研究者判断" : "访谈记录" };
  }

  function build(record) {
    return blocks.map((block) => {
      const ownKeys = [...definitions.keys()].filter((key) => key.startsWith(block.prefix));
      const entries = (keyGroups[block.id] || []).filter((key) => hasValue(record[key])).map((key) => entry(record, key));
      const finding = entry(record, `${block.prefix}核心发现`);
      const coverage = text(record[`${block.prefix}覆盖情况`]);
      const unavailable = ["未问到", "不适用"].includes(coverage);
      const meaningful = entries.filter((item) => isFinding(item.value));
      const priority = [...new Set([...block.highlights, ...entries.map((item) => item.key)])];
      const highlights = unavailable ? [] : priority.map((key) => meaningful.find((item) => item.key === key)).filter(Boolean).slice(0, isFinding(finding.value) ? 2 : 3);
      const grouped = new Map();
      for (const item of entries) {
        if (!isFinding(item.value) || !hasValue(item.source.quote)) continue;
        const source = item.source;
        const identity = JSON.stringify([source.quote, source.question, source.speaker, source.time, source.line, source.sourceName]);
        if (!grouped.has(identity)) grouped.set(identity, { ...source, supports: [], pending: false });
        const evidence = grouped.get(identity);
        evidence.supports.push(item.label); evidence.pending ||= item.pending;
      }
      const quoteKey = `${block.prefix}关键原话`;
      const contextKey = `${block.prefix}佐证上下文`, sourceKey = `${block.prefix}来源定位`;
      if ([quoteKey, contextKey, sourceKey].some((key) => isFinding(record[key]))) grouped.set("manual", {
        quote: isFinding(record[quoteKey]) ? text(record[quoteKey]) : "", question: text(record[contextKey]), sourceName: text(record[sourceKey]),
        manual: true, pending: entry(record, quoteKey).pending, supports: [isFinding(finding.value) ? "本板块核心发现" : "本板块补充原声"],
      });
      const evidence = [...grouped.values()];
      const pending = [...new Set([...entries.map((item) => item.key), ...ownKeys])].filter((key) => hasValue(record[key]) && entry(record, key).pending).map((key) => entry(record, key));
      const hasFinding = isFinding(finding.value) && !unavailable;
      // Explicit coverage is authoritative, but contradictory older records remain accessible.
      const conflict = unavailable && (isFinding(finding.value) || meaningful.length > 0 || evidence.length > 0);
      return { ...block, entries, finding, coverage, unavailable, highlights, evidence, pending, ownKeys, keys: keyGroups[block.id] || [], hasFinding, conflict, hasContent: hasFinding || meaningful.length > 0 || evidence.length > 0 };
    });
  }

  function renderField(key, value = "", pending = false) {
    const definition = definitions.get(key);
    if (!definition) return "";
    const label = definition.label.replace(/^[^：]+：(?=核心发现|发现性质|覆盖情况|关键原话|佐证上下文|来源与定位)/u, "");
    const attrs = `data-card-field="${escape(key)}"`;
    let control;
    if (["select", "multiselect"].includes(definition.type)) {
      const selected = new Set(text(value).split(/[、,\n]/u).map((item) => item.trim()).filter(Boolean));
      // Keep imported/custom values visible so opening an editor cannot silently clear them.
      const choices = [...new Set([...(definition.options || []), ...selected])];
      control = `<select ${attrs}${definition.type === "multiselect" ? " multiple size=3" : ""}><option value="">${definition.type === "multiselect" ? "按 Ctrl／⌘ 可多选" : "未标记"}</option>${choices.map((option) => `<option value="${escape(option)}"${selected.has(option) ? " selected" : ""}>${escape(option)}</option>`).join("")}</select>`;
    } else if (["number", "date"].includes(definition.type)) {
      control = `<input type="${definition.type}" ${attrs} value="${escape(value)}"${definition.min !== undefined ? ` min="${definition.min}"` : ""} placeholder="${escape(definition.unit || "")}" />`;
    } else {
      control = `<textarea ${attrs} rows="2" placeholder="${escape(definition.placeholder || "可留空")}">${escape(value)}</textarea>`;
    }
    return `<label class="reading-editor-field">${escape(label)}${pending ? '<span class="reading-pending">待核对</span>' : ""}${control}</label>`;
  }

  function renderSource(source, record) {
    const name = text(source.sourceName);
    const position = [source.speaker, source.time, source.line ? `第 ${source.line} 行` : ""].filter(Boolean).join(" · ");
    const matches = (record.attachments || []).map((item, index) => ({ ...item, index })).filter((item) => item.kind === "file" && name && item.name === name);
    const link = safeLink(name);
    let action = "";
    if (matches.length === 1) action = `<button type="button" class="result-open" data-open-file="${matches[0].index}">打开来源文件 ↗</button>`;
    else if (link) action = `<a class="result-open" href="${escape(link)}" target="_blank" rel="noopener noreferrer">打开来源 ↗</a>`;
    return `<div class="reading-source"><span>${escape([name, position].filter(Boolean).join(" · ") || "未标注来源定位")}</span>${action}</div>`;
  }

  function renderEvidence(source, record, preview = false) {
    return `<figure class="reading-evidence${preview ? " reading-evidence-preview" : ""}">${(!preview || !source.quote) && source.question ? `<div class="reading-context">上下文：${escape(source.question)}</div>` : ""}${source.quote ? `<blockquote>${escape(source.quote)}</blockquote>` : '<p class="reading-evidence-gap">尚未补充可引用的原话。</p>'}<figcaption>${source.manual ? `<span class="reading-kind">${source.quote ? "人工补录原声" : "人工补录佐证"}</span>` : ""}${source.pending ? '<span class="reading-pending">待核对</span>' : ""}${source.supports?.length ? `<span class="reading-supports">对应记录：${escape(source.supports.join("；"))}</span>` : ""}${renderSource(source, record)}</figcaption></figure>`;
  }

  function renderEditor(record, block) {
    const fields = block.entries.map((item) => item.key);
    const remaining = block.keys.filter((key) => !fields.includes(key));
    return `<details class="compact-disclosure reading-editor" data-card-editor data-disclosure-id="edit-${block.id}"><summary>编辑本板块</summary><div class="disclosure-body"><p class="local-hint">按本次聊到的内容填写，可留空。发现为研究者整理，原话请保留原意和出处。</p><div class="reading-editor-grid">${block.ownKeys.map((key) => renderField(key, record[key], entry(record, key).pending)).join("")}</div><div class="reading-extra-fields">${fields.map((key) => renderField(key, record[key], entry(record, key).pending)).join("")}</div>${remaining.length ? `<label>补充一项访谈事实<select data-add-card-field><option value="">选择本次聊到的细项…</option>${remaining.map((key) => `<option value="${escape(key)}">${escape(definitions.get(key)?.label || key)}</option>`).join("")}</select></label>` : ""}<div class="reading-editor-actions"><span class="local-hint">修改后自动保存在当前浏览器。</span><button type="button" class="button button-small button-primary" data-card-done>完成编辑</button></div></div></details>`;
  }

  function renderBlock(record, block, index) {
    let content = "";
    if (block.hasFinding) content += `<div class="reading-finding"><span class="reading-kind">${escape(record[`${block.prefix}发现性质`] || "研究者归纳")}</span>${block.finding.pending ? '<span class="reading-pending">待核对</span>' : ""}<p>${escape(block.finding.value)}</p></div>`;
    if (block.highlights.length) content += `<dl class="reading-highlights">${block.highlights.map((item) => `<div><dt>${escape(compactLabels[item.key] || item.label)}${item.pending ? '<span class="reading-pending">待核对</span>' : item.kind === "研究者判断" ? '<span class="reading-kind">研究者判断</span>' : ""}</dt><dd>${escape(displayValue(item))}</dd></div>`).join("")}</dl>`;
    if (!content) content = `<p class="reading-empty">${block.coverage === "未问到" ? "本次未问到。" : block.coverage === "不适用" ? "本次不适用。" : "暂无记录，可只补充本次聊到的重点。"}</p>`;
    if (block.conflict) content += '<p class="reading-caution">覆盖标记与已有记录不一致，请在下方核对。</p>';
    if (!block.unavailable && block.evidence.length) content += renderEvidence(block.evidence.find((source) => source.manual) || block.evidence[0], record, true);
    else if (block.hasContent && !block.unavailable) content += '<p class="reading-evidence-gap">暂无可定位的原声佐证，可在编辑时补充。</p>';
    const supporting = block.entries.length || block.evidence.length || block.pending.length ? `<details class="compact-disclosure reading-support" data-disclosure-id="support-${block.id}"><summary>查看详细记录与佐证${block.pending.length ? ` <span class="reading-pending">${block.pending.length} 项待核对</span>` : ""}</summary><div class="disclosure-body">${block.entries.length ? `<dl class="reading-fact-list">${block.entries.map((item) => `<div><dt>${escape(item.label)} <span class="reading-kind">${escape(item.kind)}</span>${item.pending ? ' <span class="reading-pending">待核对</span>' : ""}</dt><dd>${escape(item.value)}</dd></div>`).join("")}</dl>` : ""}${block.evidence.map((source) => renderEvidence(source, record)).join("")}${block.pending.length ? `<div class="reading-verification"><p class="local-hint">核对解析记录与对应原声，确认后才计入访谈统计；也可编辑修正。</p>${block.pending.map((item) => `<div><span>${escape(item.label)}：${escape(item.value)}</span><button type="button" class="button button-small button-ghost" data-confirm-field="${escape(item.key)}">已核对</button></div>`).join("")}</div>` : ""}</div></details>` : "";
    return `<article class="reading-block" data-reading-block="${block.id}"><header class="reading-block-heading"><span class="reading-number">0${index + 1}</span><div><h5>${escape(block.title)}</h5><p>${escape(block.objective)}</p></div>${block.coverage ? `<span class="reading-coverage">${escape(block.coverage)}</span>` : ""}</header>${content}<div class="reading-block-tools">${supporting}${renderEditor(record, block)}</div></article>`;
  }

  function renderMetadata(record) {
    const keys = sectionKeys("call");
    const initial = ["访谈人", "访谈日期", "访谈时长分钟", "本次提纲", "当前实际状态"];
    const shown = keys.filter((key) => initial.includes(key) || hasValue(record[key]));
    return `<details class="compact-disclosure reading-metadata" data-card-editor data-disclosure-id="interview-metadata"><summary>访谈背景（选填）</summary><div class="disclosure-body"><div class="reading-editor-grid">${shown.map((key) => renderField(key, record[key], entry(record, key).pending)).join("")}</div><div class="reading-extra-fields"></div><label>补充背景<select data-add-card-field><option value="">选择一项…</option>${keys.filter((key) => !shown.includes(key)).map((key) => `<option value="${escape(key)}">${escape(definitions.get(key)?.label || key)}</option>`).join("")}</select></label>${shown.filter((key) => entry(record, key).pending).map((key) => `<div class="reading-verification"><p>${escape(definitions.get(key).label)}：${escape(record[key])}</p>${hasValue(entry(record, key).source.quote) ? renderEvidence(entry(record, key).source, record) : '<p class="local-hint">请与原逐字稿核对。</p>'}<button type="button" class="button button-small button-ghost" data-confirm-field="${escape(key)}">已核对本项</button></div>`).join("")}<button type="button" class="button button-small button-ghost" data-card-done>完成编辑</button></div></details>`;
  }

  function renderSupplement(record) {
    const keys = ["原声证据", "关键原话"];
    const displayed = keys.filter((key, index) => hasValue(record[key]) && !(index && text(record[keys[0]]).includes(text(record[key]))));
    return `<details class="compact-disclosure" data-disclosure-id="interview-extra-quotes"><summary>补充原声与历史摘录</summary><div class="disclosure-body"><p class="local-hint">未关联具体发现的原声保留在这里；可在对应板块补充上下文和来源。</p>${displayed.map((key) => `<div class="reading-legacy-quote"><h5>${escape(key)}</h5><blockquote>${escape(record[key])}</blockquote>${renderSource(entry(record, key).source, record)}</div>`).join("")}${keys.filter((key) => entry(record, key).pending).map((key) => `<button type="button" class="button button-small button-ghost" data-confirm-field="${escape(key)}">核对「${escape(key)}」</button>`).join("")}<details data-card-editor data-disclosure-id="edit-extra-quotes"><summary>编辑补充原声</summary><div class="reading-extra-fields">${keys.map((key) => renderField(key, record[key], entry(record, key).pending)).join("")}</div><button type="button" class="button button-small button-ghost" data-card-done>完成编辑</button></details></div></details>`;
  }

  function render(record) {
    const metadata = ["访谈日期", "访谈人", "访谈时长分钟", "当前实际状态"].filter((key) => isFinding(record[key])).map((key) => `${key === "访谈人" ? "访谈人 " : ""}${displayValue(entry(record, key))}${entry(record, key).pending ? "（待核对）" : ""}`);
    return `<div class="interview-card-heading"><div><p class="eyebrow">研究记录</p><h4>访谈卡</h4></div>${metadata.length ? `<p class="reading-meta-line">${escape(metadata.join(" · "))}</p>` : ""}</div><p class="reading-intro">先读核心发现，再展开记录与原声。仅记录本次聊到的内容；留空表示暂无记录。</p><div class="reading-blocks">${build(record).map((block, index) => renderBlock(record, block, index)).join("")}</div><div class="reading-utilities">${renderMetadata(record)}${renderSupplement(record)}</div>`;
  }

  global.InterviewCard = { build, render, renderField };
})(typeof window === "undefined" ? globalThis : window);

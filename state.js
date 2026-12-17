(function (global) {
  "use strict";

  const STORAGE_KEY = "demo-interview-workspace-v1";
  const STATUSES = ["待分配", "进行中", "已完成", "终止"];
  const DIRECTIONS = ["待判定", "产品深度访谈", "购买决策访谈"];
  const CONTACT_OUTCOMES = ["已触达", "未接通", "已预约", "已完成访谈", "用户明确拒绝", "补录历史联系"];
  const CARD_SCHEMA = Array.isArray(global.INTERVIEW_CARD_SCHEMA) ? global.INTERVIEW_CARD_SCHEMA : [];
  const CARD_FIELDS = CARD_SCHEMA.flatMap((section) => (section.fields || []).map((field) => field.key));
  const EDITABLE_FIELDS = new Set([
    "访谈方向", "指派接收人", "当前跟进状态", "访谈预约时间", "人口学信息", "历史购买习惯", ...CARD_FIELDS,
  ]);
  const STORED_FIELDS = new Set([...EDITABLE_FIELDS, "用户资源组", "联系限制"]);
  const recordKey = (record) => `${record["问卷ID"]}:${record["记录ID"]}`;
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const normalizeStatus = (status) => {
    if (STATUSES.includes(status)) return status;
    if (status === "已上传妙记") return "已完成";
    if (["联系不上", "缺少联系方式", "不接受访谈"].includes(status)) return "终止";
    if (["已分配", "已触达", "已预约", "访谈完成待上传"].includes(status)) return "进行中";
    return "待分配";
  };
  const normalizeContact = (value) => {
    const raw = String(value || "").trim().toLocaleLowerCase();
    const phone = raw.replace(/[\s()（）-]/gu, "").replace(/^\+?86(?=1\d{10}$)/u, "");
    return /^1\d{10}$/u.test(phone) ? `phone:${phone}` : raw ? `text:${raw}` : "";
  };
  const normalizeSourceRecord = (record) => ({
    ...record,
    "问卷ID": String(record["问卷ID"] || "").trim(),
    "记录ID": String(record["记录ID"] || "").trim(),
    "问卷名称": String(record["问卷名称"] || "未命名问卷").trim(),
    "当前跟进状态": normalizeStatus(record["当前跟进状态"]),
    "用户资源组": String(record["用户资源组"] || "未分组").trim() || "未分组",
    "联系限制": String(record["联系限制"] || "未限制").trim() || "未限制",
  });

  class InterviewStore {
    constructor(source, storage) {
      this.source = source.map((record) => {
        const status = normalizeStatus(record["当前跟进状态"]);
        return { ...record, "当前跟进状态": status, "用户资源组": record["用户资源组"] || "未分组", "联系限制": record["联系限制"] || "未限制",
          "跟进记录": [record["跟进记录"], record["当前跟进状态"] && record["当前跟进状态"] !== status ? `历史阶段：${record["当前跟进状态"]}（已归并为${status}）` : ""].filter(Boolean).join("\n") };
      });
      this.storage = storage;
      this.patches = {};
      this.loadError = "";
      try {
        const saved = storage.getItem(STORAGE_KEY);
        if (saved) {
          const value = JSON.parse(saved);
          if (value.version !== 1 || !value.records || Array.isArray(value.records) || typeof value.records !== "object") throw new Error("保存的数据格式无法读取");
          this.patches = value.records;
          if (Array.isArray(value.sourceRecords)) {
            const known = new Set(this.source.map(recordKey));
            for (const record of value.sourceRecords.map(normalizeSourceRecord)) if (record["问卷ID"] && record["记录ID"] && !known.has(recordKey(record))) { this.source.push(record); known.add(recordKey(record)); }
          }
          for (const patch of Object.values(this.patches)) {
            const oldStatus = patch?.fields?.["当前跟进状态"];
            if (oldStatus && !STATUSES.includes(oldStatus)) {
              patch.fields["当前跟进状态"] = normalizeStatus(oldStatus);
              patch.followups = Array.isArray(patch.followups) ? patch.followups : [];
              patch.followups.push({ time: new Date().toISOString(), text: `历史阶段：${oldStatus}（已归并为${normalizeStatus(oldStatus)}）`, kind: "migration" });
            }
            // Earlier local versions saved parsed fields without a review state.
            // Preserve their values, but review them before including them in metrics.
            if (!patch.fieldSources && patch.followups?.some((event) => event.kind === "parse")) {
              patch.fieldSources = {};
              for (const field of CARD_FIELDS) if (patch.fields?.[field]) patch.fieldSources[field] = { status: "pending", origin: "旧版解析记录，来源待复核", value: patch.fields[field] };
            }
          }
        }
      } catch (error) { this.loadError = `本地记录读取失败：${error.message}。请勿覆盖原有记录。`; }
    }

    records() {
      return this.source.map((record) => {
        const saved = this.patches[recordKey(record)];
        const fields = {};
        for (const field of STORED_FIELDS) if (typeof saved?.fields?.[field] === "string") fields[field] = saved.fields[field];
        const contactEvents = Array.isArray(saved?.contactEvents) ? copy(saved.contactEvents) : [];
        const latest = [...contactEvents].sort((a, b) => String(b.time).localeCompare(String(a.time)))[0];
        const fieldSources = saved?.fieldSources && typeof saved.fieldSources === "object" ? copy(saved.fieldSources) : {};
        return { ...record, ...fields, "当前跟进状态": normalizeStatus(fields["当前跟进状态"] || record["当前跟进状态"]),
          "联系状态": latest ? "已联系" : "未标记", "最后联系时间": latest?.time || "", "最后联系结果": latest?.outcome || "", "联系操作者": latest?.operator || "",
          "用户资源组": fields["用户资源组"] || record["用户资源组"] || "未分组", "联系限制": fields["联系限制"] || record["联系限制"] || "未限制",
          followups: Array.isArray(saved?.followups) ? copy(saved.followups) : [], attachments: Array.isArray(saved?.attachments) ? copy(saved.attachments) : [],
          contactEvents, fieldSources, pendingReview: Object.fromEntries(Object.entries(fieldSources).filter(([, source]) => source.status === "pending")) };
      });
    }

    get(key) { return this.records().find((record) => recordKey(record) === key); }

    commit(key, mutate) {
      if (this.loadError) throw new Error(this.loadError);
      if (!this.get(key)) throw new Error("找不到这条用户记录");
      const next = copy(this.patches);
      const patch = next[key] || {};
      patch.fields ||= {}; patch.followups ||= []; patch.attachments ||= []; patch.contactEvents ||= []; patch.fieldSources ||= {};
      mutate(patch); next[key] = patch;
      try { this.storage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, sourceRecords: this.source, records: next })); }
      catch { throw new Error("本地保存失败，请检查浏览器存储权限或剩余空间。本次修改未保存。"); }
      this.patches = next;
      return this.get(key);
    }

    appendRecords(records) {
      if (this.loadError) throw new Error(this.loadError);
      if (!Array.isArray(records) || !records.length) return { addedCount: 0, duplicateCount: 0, invalidCount: 0 };
      const known = new Set(this.source.map(recordKey));
      const additions = [], invalid = [];
      for (const raw of records) {
        const record = normalizeSourceRecord(raw);
        if (!record["问卷ID"] || !record["记录ID"]) { invalid.push(raw); continue; }
        const key = recordKey(record);
        if (known.has(key)) continue;
        known.add(key); additions.push(record);
      }
      if (!additions.length) return { addedCount: 0, duplicateCount: records.length - invalid.length, invalidCount: invalid.length };
      const previous = this.source;
      this.source = [...this.source, ...additions];
      try { this.storage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, sourceRecords: this.source, records: this.patches })); }
      catch { this.source = previous; throw new Error("新增答卷保存失败，本次未写入表格。请检查浏览器存储权限或剩余空间。"); }
      return { addedCount: additions.length, duplicateCount: records.length - invalid.length - additions.length, invalidCount: invalid.length, records: additions };
    }

    update(key, fields) {
      const before = this.get(key);
      if (!before) throw new Error("找不到这条用户记录");
      const nextFields = {};
      for (const [name, value] of Object.entries(fields)) {
        if (!EDITABLE_FIELDS.has(name) || typeof value !== "string") throw new Error("不支持修改此字段");
        nextFields[name] = value.trim();
      }
      if ("当前跟进状态" in nextFields && !STATUSES.includes(nextFields["当前跟进状态"])) throw new Error("请选择有效的跟进状态");
      if ("访谈方向" in nextFields && !DIRECTIONS.includes(nextFields["访谈方向"])) throw new Error("请选择有效的访谈方向");
      if ("指派接收人" in nextFields && !("当前跟进状态" in nextFields)) {
        if (before["当前跟进状态"] === "待分配" && nextFields["指派接收人"]) nextFields["当前跟进状态"] = "进行中";
        if (before["当前跟进状态"] === "进行中" && !nextFields["指派接收人"]) nextFields["当前跟进状态"] = "待分配";
      }
      const changed = Object.entries(nextFields).filter(([name, value]) => String(before[name] || "") !== value);
      if (!changed.length) return before;
      return this.commit(key, (patch) => {
        Object.assign(patch.fields, Object.fromEntries(changed));
        for (const [name, value] of changed) if (CARD_FIELDS.includes(name)) patch.fieldSources[name] = { ...patch.fieldSources[name], origin: "人工填写", status: "confirmed", value, reviewedAt: new Date().toISOString() };
        patch.followups.push({ time: new Date().toISOString(), text: changed.map(([name, value]) => `${name}：${value || "已清空"}`).join("；"), kind: "change" });
      });
    }

    contactMatches(key) {
      const normalized = normalizeContact(this.get(key)?.["联系方式"]);
      return normalized ? this.records().filter((record) => recordKey(record) !== key && normalizeContact(record["联系方式"]) === normalized) : [];
    }

    recordContact(key, details = {}) {
      const before = this.get(key);
      if (!before) throw new Error("找不到这条用户记录");
      const outcome = String(details.outcome || "").trim(), note = String(details.note || "").trim(), operator = String(details.operator || "").trim();
      if (!CONTACT_OUTCOMES.includes(outcome)) throw new Error("请选择本次联系结果");
      if (!operator) throw new Error("请填写本次记录人");
      if (!String(before["联系方式"] || "").trim() && outcome !== "补录历史联系") throw new Error("这条答卷没有联系方式，先补充联系方式或记录为补录历史联系。");
      if (note.length > 5000) throw new Error("触达备注最多 5000 字");
      const related = this.contactMatches(key);
      if ((before.contactEvents.length || before["联系限制"] !== "未限制" || related.length) && !details.reviewedHistory) throw new Error("请先核对已有联系、勿扰提醒和同联系方式记录，再勾选确认，避免重复打扰。");
      const time = details.time || new Date().toISOString();
      if (!Number.isFinite(new Date(time).getTime()) || new Date(time).getTime() > Date.now() + 60000) throw new Error("联系时间无效或晚于当前时间");
      const event = { time: new Date(time).toISOString(), operator, outcome, note, kind: "contact" };
      return this.commit(key, (patch) => {
        patch.contactEvents.push(event);
        patch.followups.push({ time: event.time, text: `${operator} · ${outcome}${note ? `；${note}` : ""}`, kind: "contact" });
        if (outcome === "用户明确拒绝") {
          patch.fields["当前跟进状态"] = "终止"; patch.fields["联系限制"] = "勿扰";
          patch.followups.push({ time: event.time, text: "用户明确拒绝，自动标记终止和勿扰", kind: "auto" });
        }
      });
    }

    addFollowup(key, text, kind = "note") {
      const note = text.trim();
      if (!note) throw new Error("请先填写跟进内容");
      if (note.length > 5000) throw new Error("单条跟进记录最多 5000 字");
      return this.commit(key, (patch) => patch.followups.push({ time: new Date().toISOString(), text: note, kind: kind === "interview" ? "interview" : "note" }));
    }

    confirmPending(key, fields = []) {
      const before = this.get(key);
      if (!before) throw new Error("找不到这条用户记录");
      const names = fields.length ? fields : Object.keys(before.pendingReview);
      const confirmed = names.filter((name) => before.pendingReview[name]);
      if (!confirmed.length) return before;
      return this.commit(key, (patch) => {
        for (const name of confirmed) patch.fieldSources[name] = { ...patch.fieldSources[name], status: "confirmed", reviewedAt: new Date().toISOString() };
        patch.followups.push({ time: new Date().toISOString(), text: `人工核对并确认解析字段：${confirmed.join("、")}`, kind: "review" });
      });
    }

    parseTranscript(key, transcript, options = {}) {
      const text = String(transcript || "").trim();
      if (!text) throw new Error("请先粘贴或导入访谈逐字稿");
      if (text.length > 200000) throw new Error("逐字稿超过 200000 字，请拆分后再解析");
      const before = this.get(key);
      if (!before) throw new Error("找不到这条用户记录");
      if (!global.InterviewTranscript?.extract) throw new Error("逐字稿解析器未加载，请刷新后重试");
      const analysis = global.InterviewTranscript.extract(text, options);
      const updates = {}, sources = {};
      const isBlank = (value) => !String(value || "").trim();
      for (const candidate of analysis.candidates) {
        if (isBlank(before[candidate.field]) && !(candidate.field in updates)) {
          updates[candidate.field] = String(candidate.value);
          sources[candidate.field] = { ...candidate, sourceName: String(options.sourceName || ""), origin: "逐字稿规则解析", status: "pending" };
        }
      }
      const quotes = [...new Set(analysis.candidates.map((candidate) => `${candidate.question ? `问：${candidate.question}\n` : ""}${candidate.speaker}${candidate.time ? ` ${candidate.time}` : ` 第${candidate.line}行`}：${candidate.quote}`))].slice(0, 8);
      for (const name of ["原声证据", "关键原话"]) if (quotes.length && isBlank(before[name])) {
        updates[name] = (name === "原声证据" ? quotes : quotes.slice(0, 2)).join("\n");
        sources[name] = { origin: "逐字稿规则解析", sourceName: String(options.sourceName || ""), status: "pending", quote: updates[name] };
      }
      const filled = Object.keys(updates);
      if (!filled.length) return { record: before, filled: [], quotes };
      const record = this.commit(key, (patch) => {
        Object.assign(patch.fields, updates); Object.assign(patch.fieldSources, sources);
        patch.followups.push({ time: new Date().toISOString(), text: `逐字稿规则解析填入 ${filled.length} 项，待人工核对后计入访谈统计`, kind: "parse" });
      });
      return { record, filled, quotes };
    }

    addAttachment(key, attachment) { return this.addAttachments(key, [attachment]).record; }

    addLinks(key, field, text) {
      const urls = text.split(/\r\n?|\n/u).map((line) => line.trim()).filter(Boolean);
      if (!urls.length) throw new Error("请至少填写一个链接，每行一个");
      return this.addAttachments(key, urls.map((url) => ({ field, kind: "link", name: field + "链接", url, addedAt: new Date().toISOString() })));
    }

    addAttachments(key, attachments) {
      const before = this.get(key);
      if (!before) throw new Error("找不到这条用户记录");
      const validated = attachments.map((attachment, index) => {
        if (!["飞书妙记文件", "分析报告文件"].includes(attachment.field)) throw new Error("请选择有效的文件类别");
        if (attachment.kind === "link") {
          let url;
          try { url = new URL(attachment.url); } catch { throw new Error(`第 ${index + 1} 条链接格式有误，请填写完整的 HTTPS 链接。本次未保存任何链接。`); }
          if (url.protocol !== "https:" || url.username || url.password) throw new Error(`第 ${index + 1} 条链接必须使用 HTTPS 且不包含账号密码。本次未保存任何链接。`);
          return { ...attachment, url: url.href };
        }
        if (attachment.kind !== "file" || !attachment.id) throw new Error("文件信息不完整");
        return { ...attachment };
      });
      const knownLinks = new Set(before.attachments.filter((item) => item.kind === "link").map((item) => `${item.field}\n${item.url}`));
      let duplicateCount = 0;
      const additions = validated.filter((item) => {
        if (item.kind !== "link") return true;
        const identity = `${item.field}\n${item.url}`;
        if (knownLinks.has(identity)) { duplicateCount++; return false; }
        knownLinks.add(identity); return true;
      });
      if (!additions.length) return { record: before, addedCount: 0, duplicateCount };
      const record = this.commit(key, (patch) => {
        patch.attachments.push(...additions);
        for (const item of additions) patch.followups.push({ time: new Date().toISOString(), text: `添加${item.field}：${item.url || item.name}`, kind: "change" });
        if (additions.some((item) => item.field === "飞书妙记文件") && ["待分配", "进行中"].includes(before["当前跟进状态"])) {
          patch.fields["当前跟进状态"] = "已完成";
          patch.followups.push({ time: new Date().toISOString(), text: "已保存飞书妙记结果，状态自动更新为已完成", kind: "auto" });
        }
      });
      return { record, addedCount: additions.length, duplicateCount };
    }
  }

  function filterRecords(records, filters) {
    const query = (filters.search || "").trim().toLocaleLowerCase();
    return records.filter((record) => {
      if (filters.view === "tasks" && record["愿意参加访谈"] !== "是") return false;
      if (filters.survey && record["问卷ID"] !== filters.survey) return false;
      if (filters.status && record["当前跟进状态"] !== filters.status) return false;
      if (filters.direction && record["访谈方向"] !== filters.direction) return false;
      if (filters.willingness && record["愿意参加访谈"] !== filters.willingness) return false;
      const assignee = String(record["指派接收人"] || "").trim();
      if (filters.assignee === "__unassigned__" ? Boolean(assignee) : filters.assignee && assignee !== filters.assignee) return false;
      return !query || ["记录ID", "问卷名称", "购买计划", "首次获知渠道", "主要使用设备", "指派接收人", "联系状态"].some((field) => String(record[field] || "").toLocaleLowerCase().includes(query));
    });
  }

  function toCsv(records) {
    const headers = ["问卷ID", "问卷名称", "记录ID", "提交答卷时间", "购买计划", "首次获知渠道", "主要使用设备", "进一步了解原因", "购买犹豫原因", "不购买替代选择", "愿意参加访谈", "联系方式", "联系状态", "访谈方向", "指派接收人", "当前跟进状态", "访谈预约时间", "最后联系时间", "最后联系结果", "联系操作者", "人口学信息", "历史购买习惯", "跟进记录", "飞书妙记文件", "分析报告文件", "待核对字段", ...CARD_FIELDS];
    const escape = (value) => { let text = String(value ?? ""); if (/^[\s\uFEFF]*[=+@-]/u.test(text)) text = "'" + text; return `"${text.replaceAll('"', '""')}"`; };
    const lines = records.map((record) => headers.map((name) => {
      if (name === "跟进记录") return [record[name], ...record.followups.map((event) => `${event.time} ${event.text}`)].filter(Boolean).join("\n");
      if (name === "待核对字段") return Object.keys(record.pendingReview).join("、");
      if (["飞书妙记文件", "分析报告文件"].includes(name)) return [record[name], ...record.attachments.filter((file) => file.field === name).map((file) => file.url || file.name)].filter(Boolean).join("\n");
      return record[name];
    }).map(escape).join(","));
    return "\uFEFF" + [headers.map(escape).join(","), ...lines].join("\r\n");
  }

  global.InterviewWorkspace = { InterviewStore, recordKey, filterRecords, toCsv, STATUSES, DIRECTIONS, CONTACT_OUTCOMES, CARD_SCHEMA };
})(typeof window === "undefined" ? globalThis : window);

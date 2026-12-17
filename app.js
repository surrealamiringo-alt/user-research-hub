"use strict";

const { InterviewStore, recordKey, filterRecords, toCsv, STATUSES, DIRECTIONS, CONTACT_OUTCOMES, CARD_SCHEMA } = window.InterviewWorkspace;
const sourceRecords = window.INTERVIEW_RECORDS || [];
const surveys = window.INTERVIEW_SURVEY_CATALOG || [];
window.INTERVIEW_DOCUMENTS = [{ category: "演示说明", title: "访谈流程和数据说明", description: "了解合成数据和访谈记录的保存方式。", path: "README.md" }];
const store = new InterviewStore(sourceRecords, {
  getItem: (key) => window.localStorage.getItem(key),
  setItem: (key, value) => window.localStorage.setItem(key, value),
});
const state = { view: "overview", survey: "", status: "", direction: "", willingness: "", assignee: "", search: "", selectedKey: null, detailTab: "overview" };
const detailDrafts = new Map();
const transcriptDrafts = new Map();
const transcriptSpeakerDrafts = new Map();
const transcriptAllRespondent = new Map();
const viewNames = { overview: "概览", users: "用户记录", tasks: "访谈任务", analysis: "分析看板", surveys: "问卷目录" };
const $ = (id) => document.getElementById(id);
let toastTimer;
let fileDatabase;
let returnFocusKey = null;

function escapeHtml(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
}

function toast(message, isError = false) {
  clearTimeout(toastTimer);
  $("toast").textContent = message;
  $("toast").className = `toast visible${isError ? " error" : ""}`;
  toastTimer = setTimeout(() => $("toast").classList.remove("visible"), isError ? 8000 : 4500);
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try { copied = document.execCommand("copy"); } catch {}
  area.remove();
  return copied;
}

function statusClass(status) {
  if (status === "已完成") return "badge-complete";
  if (status === "进行中") return "badge-amber";
  if (status === "终止") return "badge-red";
  return "badge-muted";
}

function options(values, selected) {
  return values.map((value) => `<option value="${escapeHtml(value)}"${selected === value ? " selected" : ""}>${escapeHtml(value)}</option>`).join("");
}

function visibleRecords() {
  return filterRecords(store.records(), state);
}

function formatTime(value) {
  if (!value) return "";
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) return String(value);
  return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(time);
}

function renderStats() {
  const records = store.records();
  const pending = records.filter((record) => ["待分配", "进行中"].includes(record["当前跟进状态"])).length;
  $("stats").innerHTML = [["答卷总数", records.length], ["需要跟进", pending]]
    .map(([label, value]) => `<div class="stat"><div class="stat-label">${label}</div><div class="stat-value">${value}</div></div>`).join("");
  document.querySelector('[data-view="users"] .nav-count').textContent = records.length;
  document.querySelector('[data-view="tasks"] .nav-count').textContent = records.filter((record) => record["愿意参加访谈"] === "是").length;
}

function renderContactCell(record) {
  const contact = String(record["联系方式"] || "").trim();
  const willing = record["愿意参加访谈"] === "是";
  if (!contact) {
    return willing
      ? '<span class="contact-missing" title="问卷中选择愿意参加访谈，但没有留下联系方式">愿访谈 · 未留</span>'
      : '<span class="contact-empty" title="未留联系方式">—</span>';
  }
  const isPhone = record["联系方式状态"] === "手机号";
  return `<div class="contact-value${willing ? " is-willing" : ""}">${willing ? '<span class="contact-willing" title="愿意参加访谈" aria-label="愿意参加访谈"></span>' : ""}<button type="button" class="contact-copy" data-copy-contact="${escapeHtml(contact)}" title="点击复制${isPhone ? "手机号" : "联系方式"}：${escapeHtml(contact)}">${escapeHtml(contact)}</button><span class="contact-type">${isPhone ? "手机" : "其他"}</span></div>`;
}

function renderRows() {
  const records = visibleRecords();
  renderAssigneeFilter();
  $("resultCount").textContent = `${records.length} 条记录 · 点联系方式可复制，状态和指派可直接修改`;
  const owners = [...new Set(store.records().map((record) => record["指派接收人"]).filter(Boolean))];
  $("assigneeSuggestions").innerHTML = owners.map((owner) => `<option value="${escapeHtml(owner)}"></option>`).join("");
  $("recordRows").innerHTML = records.length ? records.map((record) => {
    const key = recordKey(record);
    return `<tr class="${state.selectedKey === key ? "active" : ""}" data-key="${escapeHtml(key)}">
      <td><button type="button" class="record-link" aria-label="打开答卷 ${escapeHtml(record["记录ID"])} 的用户卡片">${escapeHtml(record["记录ID"])}</button></td>
      <td>${escapeHtml(record["购买计划"] || "未采集")}</td>
      <td>${renderContactCell(record)}</td>
      <td>${escapeHtml(record["主要使用设备"] || "未采集")}</td>
      <td><span class="inline-select-wrap direction-select"><select class="inline-select" data-field="访谈方向" aria-label="答卷 ${escapeHtml(record["记录ID"])} 的访谈方向">${options(DIRECTIONS, record["访谈方向"])}</select></span></td>
      <td><span class="inline-select-wrap status-select ${statusClass(record["当前跟进状态"])}"><select class="inline-select" data-field="当前跟进状态" aria-label="答卷 ${escapeHtml(record["记录ID"])} 的跟进状态">${options(STATUSES, record["当前跟进状态"])}</select></span></td>
      <td class="assignee-cell"><form class="assignee-form"><input type="text" class="assignee-input" data-field="指派接收人" aria-label="答卷 ${escapeHtml(record["记录ID"])} 的接收人" placeholder="指派接收人" value="${escapeHtml(record["指派接收人"])}" list="assigneeSuggestions" maxlength="80" autocomplete="off" /><button class="assign-button" type="submit" title="保存指派" aria-label="保存答卷 ${escapeHtml(record["记录ID"])} 的指派">↵</button></form></td>
    </tr>`;
  }).join("") : '<tr class="empty-row"><td colspan="7">当前条件下暂无记录。其他问卷的答卷尚未导入，可切换问卷或重置筛选。</td></tr>';
}

function renderAssigneeFilter() {
  const owners = new Set(store.records().map((record) => String(record["指派接收人"] || "").trim()).filter(Boolean));
  if (state.assignee && state.assignee !== "__unassigned__") owners.add(state.assignee);
  const names = [...owners].sort((a, b) => a.localeCompare(b, "zh-CN"));
  $("assigneeFilter").innerHTML = '<option value="">全部接收人</option><option value="__unassigned__">未指派</option>' + options(names, state.assignee);
  $("assigneeFilter").value = state.assignee;
}

function field(label, value) {
  return `<div class="field"><div class="field-label">${escapeHtml(label)}</div><div class="field-value">${escapeHtml(value || "待补充")}</div></div>`;
}

function renderInterviewCard(record, key) {
  const transcript = transcriptDrafts.get(key) || "";
  const speaker = transcriptSpeakerDrafts.get(key) || "";
  const allRespondent = transcriptAllRespondent.get(key) === true;
  const speakerOptions = globalThis.InterviewTranscript ? globalThis.InterviewTranscript.speakers(transcript) : [];
  return `<section class="detail-section interview-card-section">${window.InterviewCard.render(record)}
    <details class="compact-disclosure" data-transcript-disclosure data-disclosure-id="interview-transcript"><summary>逐字稿导入与解析</summary><div class="disclosure-body transcript-parser"><label>逐字稿文字<textarea id="transcriptInput" rows="5" placeholder="上传 .txt／.md／.docx 妙记文件后会自动读取；也可在这里粘贴文字。">${escapeHtml(transcript)}</textarea></label><div class="transcript-source-row"><label>受访者说话人<select id="transcriptSpeaker"><option value="">请选择受访者</option>${speakerOptions.map((name) => `<option value="${escapeHtml(name)}"${speaker === name ? " selected" : ""}>${escapeHtml(name)}</option>`).join("")}</select></label><label class="respondent-toggle"><input id="transcriptAllRespondent" type="checkbox"${allRespondent ? " checked" : ""} /> 全文仅受访者发言</label></div><div class="transcript-actions"><span class="local-hint">多位说话人时先选客户；链接本身不读取正文。</span><button type="button" class="button button-small button-primary" data-parse-transcript>解析并填入卡片</button></div><p class="local-hint">只提取明确提到的内容，不覆盖人工填写。原话、上下文与来源保留在对应板块，核对后才纳入分析。</p></div></details></section>`;
}

function renderContactWarning(record) {
  const related = store.contactMatches(recordKey(record));
  const messages = [];
  if (record["联系状态"] === "已联系") messages.push(`已联系 ${record.contactEvents.length} 次，最近：${formatTime(record["最后联系时间"])} · ${record["最后联系结果"]} · ${record["联系操作者"]}`);
  if (record["联系限制"] !== "未限制") messages.push(`此前已标记${record["联系限制"]}，请先核对原因。`);
  if (related.length) messages.push(`相同联系方式另有 ${related.length} 份答卷，请先查看关联记录与跟进。匹配只作提醒，不自动合并用户。`);
  return messages.length ? `<div class="contact-warning">${messages.map(escapeHtml).join("<br />")}</div>` : "";
}

function renderOverviewDetail(record) {
  const rawQuestions = window.SurveyAnalysis?.renderRecordQuestions(record);
  if (rawQuestions) return `<section class="record-section survey-section"><div class="record-section-heading"><span class="section-number">01</span><div><p class="eyebrow">问卷原始数据</p><h3>原始问题与答案</h3><p>完整保留原题、原答及跳过／空答标记。</p></div></div>${rawQuestions}<details class="compact-disclosure" data-disclosure-id="raw-metadata"><summary>答卷提交信息</summary><div class="disclosure-body"><div class="field-grid">${field("提交答卷时间", record["提交答卷时间"])}${field("所用时间", record["所用时间"])}${field("来源", record["来源"])}${field("来源详情", record["来源详情"])}</div></div></details></section>`;
  const choices = [
    ["购买计划", "购买计划"], ["主要设备", "主要使用设备"], ["访谈意愿", "愿意参加访谈"],
    ["首次获知渠道", "首次获知渠道"], ["进一步了解原因", "进一步了解原因"],
    ["购买犹豫原因", "购买犹豫原因"], ["不购买的替代选择", "不购买替代选择"],
  ].filter(([, key]) => String(record[key] || "").trim());
  const items = choices.map(([label, key]) => {
    const selected = String(record[key]).split("┋").map((value) => value.trim()).filter(Boolean);
    return `<div class="choice-item"><dt>${escapeHtml(label)}</dt><dd>${selected.length > 1 ? `<span class="choice-tags">${selected.map((value) => `<span>${escapeHtml(value)}</span>`).join("")}</span>` : escapeHtml(record[key])}</dd></div>`;
  }).join("");
  const related = store.contactMatches(recordKey(record));
  return `<section class="record-section survey-section"><div class="record-section-heading"><span class="section-number">01</span><div><p class="eyebrow">原始问卷</p><h3>问卷选择摘要</h3><p>仅展示这位用户在问卷中已填写的主要选项。</p></div></div><dl class="choice-grid">${items || `<div class="empty-state">这条答卷暂无可展示的选项。</div>`}</dl><details class="compact-disclosure"><summary>查看其余问卷信息</summary><div class="disclosure-body"><div class="field-grid">${field("京东看到位置", record["京东看到位置"])}${field("提交答卷时间", record["提交答卷时间"])}${field("来源", record["来源"])}${field("来源详情", record["来源详情"])}</div></div></details>${related.length ? `<p class="local-hint">相同联系方式还有 ${related.length} 份答卷，请核对身份后再跟进。</p>` : ""}</section>`;
}

function renderFollowupDetail(record, draft) {
  const caution = record.contactEvents.length || record["联系限制"] !== "未限制" || store.contactMatches(recordKey(record)).length;
  const history = [...record.followups].sort((a, b) => String(b.time).localeCompare(String(a.time))).map((event) => {
    const label = event.kind === "contact" ? "联系" : event.kind === "interview" ? "访谈" : event.kind === "note" ? "跟进" : "系统变更";
    return `<li><div class="timeline-meta"><time>${escapeHtml(formatTime(event.time))}</time><span>${label}</span></div><p>${escapeHtml(event.text)}</p></li>`;
  }).join("");
  return `<section class="record-section followup-section"><div class="record-section-heading"><span class="section-number">02</span><div><p class="eyebrow">协同追踪</p><h3>跟进记录</h3><p>查看已有沟通和状态变更记录。</p></div></div>
    <div class="followup-meta"><div class="field-grid">${field("联系方式", record["联系方式"] || "未填写")}<label>访谈方向<select data-detail-field="访谈方向">${options(DIRECTIONS, record["访谈方向"])}</select></label><label>跟进阶段<select data-detail-field="当前跟进状态">${options(STATUSES, record["当前跟进状态"])}</select></label><label>指派接收人<input data-detail-field="指派接收人" value="${escapeHtml(record["指派接收人"])}" list="assigneeSuggestions" maxlength="80" placeholder="填写同事姓名" /></label></div><p class="local-hint">指派只保存在本地，不会发送飞书提醒。</p></div>
    <div class="timeline-section"><h4>跟进时间线 <span>${record.followups.length}</span></h4>${record["跟进记录"] ? `<div class="imported-note">${field("导入时的跟进说明", record["跟进记录"])}</div>` : ""}<ol class="followup-list">${history || `<li class="no-history">暂无跟进记录。</li>`}</ol></div>
    <details class="compact-disclosure contact-disclosure"><summary>补录联系标记</summary><div class="disclosure-body"><form id="contactForm"><div class="field-grid"><label>联系结果<select name="contactOutcome">${options(CONTACT_OUTCOMES, draft.contactOutcome || "已触达")}</select></label><label>记录人<input name="contactOperator" maxlength="80" value="${escapeHtml(draft.contactOperator || record["指派接收人"])}" required placeholder="填写实际跟进同事" /></label><label>实际联系时间<input name="contactTime" type="datetime-local" value="${escapeHtml(draft.contactTime || "")}" /></label></div><label>联系备注<textarea name="contactNote" maxlength="5000" placeholder="本次联系结果或终止原因">${escapeHtml(draft.contactNote || "")}</textarea></label>${caution ? `<label class="check-label"><input name="reviewedHistory" type="checkbox" required /> 已核对已有联系、勿扰提醒与关联答卷</label>` : ""}<button class="button button-small button-ghost" type="submit">保存联系标记</button><p class="local-hint">明确拒绝会自动标记终止／勿扰；这项操作不会发出消息。</p></form></div></details></section>`;
}

function renderResultDetail(record, draft) {
  const attachments = record.attachments.map((attachment, index) => {
    const kind = attachment.field === "飞书妙记文件" ? "妙记" : "分析报告";
    const link = attachment.kind === "link" ? `<a href="${escapeHtml(attachment.url)}" target="_blank" rel="noopener noreferrer" class="result-open">打开飞书链接 ↗</a>` : `<button type="button" class="result-open" data-open-file="${index}">打开本地文件 ↗</button>`;
    const parse = attachment.kind === "file" && attachment.field === "飞书妙记文件" ? `<button type="button" class="result-open" data-parse-file="${index}">重新解析</button>` : "";
    return `<li class="result-link-item"><span class="result-type">${kind}</span><div><strong>${escapeHtml(attachment.kind === "link" ? attachment.url : attachment.name)}</strong><span>${escapeHtml(formatTime(attachment.addedAt))}</span></div><div class="result-file-actions">${parse}${link}</div></li>`;
  }).join("");
  const legacy = ["飞书妙记文件", "分析报告文件"].filter((name) => record[name]).map((name) => field(name, record[name])).join("");
  return `${renderInterviewCard(record, recordKey(record))}<section class="detail-section results-section">
    <details class="compact-disclosure result-attachments" data-disclosure-id="interview-attachments"><summary>访谈资料与链接 · ${record.attachments.length} 项</summary><div class="disclosure-body"><div class="result-existing">${legacy ? `<div class="legacy-results">${legacy}</div>` : ""}<ul class="result-link-list">${attachments || `<li class="empty-state">尚未关联文件或链接。</li>`}</ul></div>
    <form id="attachmentForm" class="result-link-form"><label>类别<select name="fileField">${options(["飞书妙记文件", "分析报告文件"], draft.fileField || "飞书妙记文件")}</select></label><label class="file-picker">上传本地文件（妙记逐字稿支持 .txt／.md／.docx）<input id="attachmentFile" type="file" accept="${draft.fileField === "分析报告文件" ? ".pdf,.docx,.txt,.md" : ".txt,.md,.docx"}" /></label><div class="file-feedback" id="fileFeedback" role="status" aria-live="polite"></div><label>或关联飞书链接（每行一个）<textarea name="fileUrl" rows="2" placeholder="https://your-team.feishu.cn/minutes/…" required>${escapeHtml(draft.fileUrl || "")}</textarea></label><div class="composer-actions"><span>上传文件仅保存在当前浏览器；链接不读取正文。</span><button class="button button-small button-primary" type="submit">关联链接</button></div></form></div></details>
    <p class="local-hint">妙记上传或关联后，待分配／进行中的记录更新为已完成；终止状态不变。</p></section>`;
}

function renderDetail() {
  const record = store.get(state.selectedKey);
  const overlay = $("recordOverlay");
  if (!record || !["overview", "users", "tasks", "analysis"].includes(state.view)) {
    overlay.hidden = true;
    document.body.classList.remove("record-open");
    document.querySelector(".app-shell").inert = false;
    return;
  }
  overlay.hidden = false;
  document.body.classList.add("record-open");
  document.querySelector(".app-shell").inert = true;
  const existingBody = $("detailPanel").querySelector(".detail-body");
  const sameTab = existingBody?.dataset.key === state.selectedKey && existingBody.dataset.tab === state.detailTab;
  const scrollTop = sameTab ? $("detailPanel").scrollTop : 0;
  const disclosures = new Map(sameTab ? [...existingBody.querySelectorAll("details")].map((element, index) => [element.dataset.disclosureId || `detail-${index}`, element.open]) : []);
  const draft = detailDrafts.get(recordKey(record)) || {};
  const tabs = [["overview", "问卷摘要"], ["followup", "跟进记录"], ["results", "访谈卡"]];
  let content = "";
  if (state.detailTab === "overview") content = renderOverviewDetail(record);
  if (state.detailTab === "followup") content = renderFollowupDetail(record, draft);
  if (state.detailTab === "results") content = renderResultDetail(record, draft);
  let records = visibleRecords();
  if (!records.some((item) => recordKey(item) === state.selectedKey)) records = store.records();
  const index = records.findIndex((item) => recordKey(item) === state.selectedKey);
  const preview = (item, direction) => item ? `<span class="preview-direction">${direction}</span><strong>用户记录 #${escapeHtml(item["记录ID"])}</strong><span class="preview-survey">${escapeHtml(item["问卷名称"])}</span><span class="preview-status">${escapeHtml(item["当前跟进状态"])}</span>` : "";
  for (const [selector, item, direction] of [[".record-preview-prev", records[index - 1], "上一条记录"], [".record-preview-next", records[index + 1], "下一条记录"]]) {
    const button = overlay.querySelector(selector);
    button.disabled = !item;
    button.innerHTML = preview(item, direction);
  }
  overlay.querySelector(".record-arrow-prev").disabled = index <= 0;
  overlay.querySelector(".record-arrow-next").disabled = index < 0 || index >= records.length - 1;
  $("detailPanel").setAttribute("aria-label", `用户记录 #${record["记录ID"]} 详情`);
  $("detailPanel").innerHTML = `<div class="detail-header"><div class="detail-topline"><span>用户记录 ${index + 1} / ${records.length}</span><button class="detail-close" type="button" data-close-detail aria-label="退出卡片，返回列表">返回列表 <span aria-hidden="true">×</span></button></div><div class="detail-header-row"><div><div class="eyebrow">答卷与访谈</div><div class="detail-title">用户记录 #${escapeHtml(record["记录ID"])}</div></div><span class="status-pill ${statusClass(record["当前跟进状态"])}">${escapeHtml(record["当前跟进状态"])}</span></div><p class="subtle">${escapeHtml(record["问卷名称"])}</p><div class="detail-tags"><span class="contact-badge ${record["联系状态"] === "已联系" ? "contacted" : ""}">${record["联系状态"] === "已联系" ? "已联系" : "未标记联系"}</span><span class="badge badge-muted">${escapeHtml(record["指派接收人"] || "未指派")}</span></div></div>
    <div class="detail-tabs" role="tablist" aria-label="用户记录内容">${tabs.map(([id, label]) => `<button type="button" role="tab" aria-selected="${state.detailTab === id}" data-detail-tab="${id}" class="${state.detailTab === id ? "active" : ""}">${label}</button>`).join("")}</div>
    <div class="detail-body" data-key="${escapeHtml(recordKey(record))}" data-tab="${state.detailTab}" role="tabpanel">${renderContactWarning(record)}${content}</div>`;
  $("detailPanel").scrollTop = scrollTop;
  if (sameTab) $("detailPanel").querySelectorAll(".detail-body details").forEach((element, index) => {
    const id = element.dataset.disclosureId || `detail-${index}`;
    if (disclosures.has(id)) element.open = disclosures.get(id);
  });
}

function closeDetail() {
  if ($("recordOverlay").hidden) return;
  const focusKey = visibleRecords().some((item) => recordKey(item) === state.selectedKey) ? state.selectedKey : returnFocusKey;
  state.selectedKey = null;
  renderRows();
  renderDetail();
  const row = [...$("recordRows").querySelectorAll("tr[data-key]")].find((item) => item.dataset.key === focusKey);
  row?.querySelector(".record-link")?.focus({ preventScroll: true });
  returnFocusKey = null;
}

function navigateRecord(step) {
  let records = visibleRecords();
  if (!records.some((item) => recordKey(item) === state.selectedKey)) records = store.records();
  const index = records.findIndex((item) => recordKey(item) === state.selectedKey);
  if (index < 0) return;
  const next = records[index + step];
  if (!next) return;
  state.selectedKey = recordKey(next);
  state.detailTab = "overview";
  renderRows();
  renderDetail();
  $("detailPanel").querySelector(".detail-close").focus({ preventScroll: true });
}

function renderAnalysis() {
  const records = visibleRecords();
  const rawContainer = $("rawQuestionAnalysis");
  const expanded = new Set([...rawContainer.querySelectorAll("details[open][data-analysis-disclosure]")].map((item) => item.dataset.analysisDisclosure));
  rawContainer.innerHTML = window.SurveyAnalysis.renderAnalysis(records, surveys);
  rawContainer.querySelectorAll("details[data-analysis-disclosure]").forEach((item) => { item.open = expanded.has(item.dataset.analysisDisclosure); });
  $("rawAnalysisScope").textContent = `${records.length} 份答卷 · 每份问卷独立统计`;
  const hasRaw = records.some((record) => record["原始答案"] && Object.keys(record["原始答案"]).length);
  $("presaleAnalysisGrid").hidden = hasRaw || !records.length;
  $("presaleDecisionGrid").hidden = hasRaw || !records.length;
  const otherValuePattern = /^(?:其他|其它)/u;
  const filledOtherValuePattern = /^(.*?)(?:〖([^〗]*)〗|【([^】]*)】|\[([^\]]*)\])$/u;
  const fillPromptPattern = /\s*[（(]\s*请填写[^）)]*[）)]\s*$/u;
  const normalizeChartOption = (value) => {
    const raw = String(value || "未填写").trim() || "未填写";
    if (!otherValuePattern.test(raw)) return { group: raw, detail: "", isOther: false };
    const filledMatch = raw.match(filledOtherValuePattern);
    const entered = filledMatch ? (filledMatch[2] || filledMatch[3] || filledMatch[4] || "").trim() : "";
    const base = (filledMatch ? filledMatch[1] : raw).replace(fillPromptPattern, "").trim() || "其他";
    // All fill-in variants belong to one compact first-level “其他” option.
    // Keep the original option context in the expanded details when it is useful.
    const detail = base === "其他" ? (entered || "未填写") : `${base}${entered ? `：${entered}` : ""}`;
    return { group: "其他", detail, isOther: true };
  };
  const countBy = (key) => {
    const groups = new Map();
    for (const record of records) {
      const values = new Set(String(record[key] || "未填写").split("┋").map((value) => value.trim()).filter(Boolean));
      const countedGroups = new Set();
      const countedDetails = new Set();
      for (const value of values) {
        const option = normalizeChartOption(value);
        let group = groups.get(option.group);
        if (!group) {
          group = { label: option.group, count: 0, isOther: option.isOther, details: new Map() };
          groups.set(option.group, group);
        }
        if (!countedGroups.has(option.group)) {
          group.count += 1;
          countedGroups.add(option.group);
        }
        if (option.isOther && option.detail && !countedDetails.has(`${option.group}\u0000${option.detail}`)) {
          const detailCount = group.details.get(option.detail) || 0;
          group.details.set(option.detail, detailCount + 1);
          countedDetails.add(`${option.group}\u0000${option.detail}`);
        }
      }
    }
    return [...groups.values()]
      .map((group) => ({ ...group, details: [...group.details.entries()].map(([label, count]) => ({ label, count })) }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "zh-CN"));
  };
  const chart = (id, title, groups, multiselect = false) => {
    const denominator = Math.max(records.length, 1);
    const renderBar = (group, summary = false) => {
      const width = Math.min(100, Math.max(0, group.count / denominator * 100));
      const label = `<span class="bar-label" title="${escapeHtml(group.label)}">${summary ? '<span class="bar-disclosure-icon" aria-hidden="true">›</span>' : ""}<span class="bar-label-text">${escapeHtml(group.label)}</span>${summary ? `<span class="bar-disclosure-hint">${group.details.length} 项明细</span>` : ""}</span>`;
      const track = `<span class="bar-track"><span class="bar-fill" style="width:${width}%"></span></span>`;
      const value = `<span class="bar-value">${group.count}</span>`;
      return `${label}${track}${value}`;
    };
    const renderGroup = (group) => {
      const hasDetails = group.isOther && group.details.some(({ label }) => label !== "未填写");
      if (!hasDetails) return `<div class="bar-row">${renderBar(group)}</div>`;
      const details = group.details
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "zh-CN"))
        .map(({ label, count }) => `<div class="bar-subrow"><span class="bar-sub-label" title="${escapeHtml(label)}">${escapeHtml(label)}</span><span class="bar-sub-value">${count}</span></div>`)
        .join("");
      return `<details class="bar-disclosure"><summary class="bar-row">${renderBar(group, true)}</summary><div class="bar-sublist">${details}</div></details>`;
    };
    $(id).innerHTML = `<h3>${escapeHtml(title)}</h3><p class="chart-basis">样本 ${records.length} 份${multiselect ? " · 多选题按人数计" : ""}</p>${groups.length ? groups.map(renderGroup).join("") : '<p class="local-hint">当前筛选条件下暂无答卷</p>'}`;
  };
  chart("channelChart", "首次获知渠道", countBy("首次获知渠道"));
  chart("planChart", "购买计划", countBy("购买计划"));
  chart("deviceChart", "主要使用设备", countBy("主要使用设备"), true);
  chart("obstacleChart", "初筛：购买犹豫原因", countBy("购买犹豫原因"), true);
  chart("appealChart", "初筛：继续了解的吸引点", countBy("进一步了解原因"), true);
  chart("alternativeChart", "初筛：不购买时的替代选择", countBy("不购买替代选择"));
  const metricFields = globalThis.INTERVIEW_QUANT_FIELDS || [];
  const missing = new Set(["", "未问到", "不记得", "不愿透露", "不适用", "未问清", "尚不清楚", "证据不足", "尚未聊到"]);
  const focus = `<div class="analysis-focus"><div><strong>购买障碍与信息缺口</strong><span>触点 → 想判断什么 → 实际得到什么 → 仍缺什么 → 行为影响</span></div><div><strong>用户画像与产品需求</strong><span>游戏、设备、经历、需求优先级与付费取舍</span></div><div><strong>购后体验与售后问题</strong><span>具体场景、体验落差、设置问题、售后处理与留用／退换</span></div></div>`;
  $("interviewMetrics").innerHTML = '<div class="interview-metrics-heading"><h3>深度访谈分析</h3><p>仅统计已填写或人工核对后的访谈字段，与上方问卷原答独立。</p></div>' + focus + metricFields.map((definition) => {
    const filled = records.filter((record) => !record.pendingReview[definition.key] && !missing.has(String(record[definition.key] || "").trim()));
    const pending = records.filter((record) => Boolean(record.pendingReview[definition.key])).length;
    const counts = new Map();
    filled.forEach((record) => [...new Set(String(record[definition.key]).split(/[、,\n]/u).map((value) => value.trim()).filter((value) => !missing.has(value)))].forEach((value) => counts.set(value, (counts.get(value) || 0) + 1)));
    const pairs = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    const max = Math.max(...pairs.map((pair) => pair[1]), 1);
    return `<article class="metric-card"><div class="metric-card-head"><h3>${escapeHtml(definition.label)}</h3><span>${filled.length}/${records.length} 已确认${pending ? ` · ${pending} 待核对` : ""}</span></div>${pairs.length ? pairs.map(([label, count]) => `<div class="metric-row"><div title="${escapeHtml(label)}">${escapeHtml(label)}</div><div class="bar-track"><div class="bar-fill" style="width:${count / max * 100}%"></div></div><strong>${count}</strong></div>`).join("") : '<p class="local-hint">尚无已确认的访谈字段</p>'}</article>`;
  }).join("");
}

function renderDocumentCards(surveyId = "", compact = false) {
  const resources = (window.INTERVIEW_DOCUMENTS || []).filter((resource) => !surveyId || !resource.surveyId || resource.surveyId === surveyId);
  const cards = resources.map((resource) => `<article class="document-card"><span class="badge badge-muted">${escapeHtml(resource.category)}</span><h3>${escapeHtml(resource.title)}</h3><p>${escapeHtml(resource.description)}</p><a class="document-open" href="${escapeHtml(resource.path)}" target="_blank" rel="noopener noreferrer">查看资料 ↗</a></article>`).join("");
  const missingQuestionnaire = "";
  return `${compact ? '<p class="local-hint">以下为本地演示资料。</p>' : ""}${cards}${missingQuestionnaire}`;
}

function renderCatalog() {
  $("surveyCatalog").innerHTML = surveys.map((survey) => {
    const loaded = store.records().filter((record) => record["问卷ID"] === survey.id).length;
    return `<article class="survey-card"><div class="survey-card-top"><span class="badge badge-blue">${escapeHtml(survey.product)}</span><span class="badge badge-muted">${escapeHtml(survey.stage)}</span></div><h3>${escapeHtml(survey.name)}</h3><p>ID ${escapeHtml(survey.id)}</p><dl><div><dt>后台截图答卷数</dt><dd>${survey.responseCount}</dd></div><div><dt>已有本地答卷</dt><dd>${loaded}</dd></div></dl>${loaded ? `<button type="button" class="button button-small button-primary" data-open-survey="${escapeHtml(survey.id)}">查看答卷</button>` : '<span class="badge badge-muted">暂无本地答卷</span>'}</article>`;
  }).join("");
}

function render() {
  document.querySelectorAll("[data-view]").forEach((button) => {
    const active = button.dataset.view === state.view;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page"); else button.removeAttribute("aria-current");
  });
  document.querySelector(".breadcrumb strong").textContent = viewNames[state.view];
  $("stats").hidden = state.view !== "overview";
  document.querySelector(".toolbar").hidden = state.view === "surveys";
  document.querySelector(".workspace").hidden = !["overview", "users", "tasks"].includes(state.view);
  $("analysisSection").hidden = !["overview", "analysis"].includes(state.view);
  $("surveyCatalogSection").hidden = state.view !== "surveys";
  renderStats();
  renderRows();
  renderDetail();
  renderAnalysis();
  renderCatalog();
}

function setView(view) {
  if (!viewNames[view]) return;
  state.view = view;
  if (!["overview", "users", "tasks"].includes(view)) state.selectedKey = null;
  render();
}

function saveField(key, fieldName, value, fromDetail = false) {
  try {
    const record = store.update(key, { [fieldName]: value });
    if (fromDetail) state.selectedKey = key;
    if (fromDetail) {
      renderStats(); renderRows(); renderAnalysis();
      if (!CARD_SCHEMA.some((section) => section.fields.some((definition) => definition.key === fieldName))) renderDetail();
    }
    else render();
    const assigned = fieldName === "指派接收人" && record["指派接收人"];
    toast(assigned ? `已指派给 ${record["指派接收人"]}，保存在当前浏览器` : "修改已保存在当前浏览器");
  } catch (error) {
    if (fromDetail) {
      const control = [...$("detailPanel").querySelectorAll("[data-detail-field], [data-card-field]")].find((node) => (node.dataset.detailField || node.dataset.cardField) === fieldName);
      if (control) control.value = store.get(key)?.[fieldName] || "";
    } else {
      render();
    }
    toast(error.message, true);
  }
}

function openFileDb() {
  if (!fileDatabase) fileDatabase = new Promise((resolve, reject) => {
    if (!window.indexedDB) { reject(new Error("当前浏览器不支持本地文件保存，请改用飞书链接")); return; }
    const request = window.indexedDB.open("demo-interview-files", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error("本地文件存储无法打开，请改用飞书链接"));
    request.onblocked = () => reject(new Error("本地文件存储被其他页面占用，请关闭其他看板标签后重试"));
  }).catch((error) => { fileDatabase = null; throw error; });
  return fileDatabase;
}

async function fileOperation(mode, action) {
  const db = await openFileDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("files", mode);
    const request = action(transaction.objectStore("files"));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () => reject(new Error("本地文件保存或读取失败，请检查浏览器存储空间"));
    transaction.onabort = () => reject(new Error("本地文件操作未完成"));
  });
}

function refreshAfterAttachment(key, previousStatus, savedRecord) {
  renderStats();
  renderRows();
  renderAnalysis();
  if (state.selectedKey === key) renderDetail();
  return previousStatus !== "已完成" && savedRecord["当前跟进状态"] === "已完成";
}

function chooseRespondent(text) {
  const speakers = globalThis.InterviewTranscript.speakers(text);
  const explicit = speakers.filter((name) => /^(?:受访者|受访用户|用户|客户|顾客)(?:\s*[A-Z0-9一二三四五六七八九十])?$/iu.test(name));
  if (explicit.length === 1) return explicit[0];
  if (speakers.length === 1 && !/主持|访谈|客服|运营|采访|提问|研究/u.test(speakers[0])) return speakers[0];
  return "";
}

function parseForCurrentCard(key, text, sourceName, reuseSelection = false) {
  transcriptDrafts.set(key, text);
  const names = globalThis.InterviewTranscript.speakers(text);
  let speaker = reuseSelection ? transcriptSpeakerDrafts.get(key) || "" : "";
  if (!names.includes(speaker)) speaker = chooseRespondent(text);
  transcriptSpeakerDrafts.set(key, speaker);
  if (!reuseSelection) transcriptAllRespondent.delete(key);
  const entireTextIsRespondent = !names.length && transcriptAllRespondent.get(key) === true;
  if (!speaker && !entireTextIsRespondent) return { needsSelection: true, names };
  const result = store.parseTranscript(key, text, { speaker, entireTextIsRespondent, sourceName });
  return { needsSelection: false, ...result };
}

function showTranscriptChoice() {
  const disclosure = $("detailPanel").querySelector("[data-transcript-disclosure]");
  if (disclosure) disclosure.open = true;
  const select = $("transcriptSpeaker");
  (select?.options.length > 1 ? select : $("transcriptAllRespondent"))?.focus({ preventScroll: true });
}

async function attachFile(input) {
  const key = input.closest("[data-key]")?.dataset.key;
  const file = input.files?.[0];
  if (!file || !key) return;
  const fieldName = input.closest("form").elements.fileField.value;
  const feedback = $("fileFeedback");
  feedback.textContent = `正在读取并保存：${file.name}`;
  input.disabled = true;
  const id = `file-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let stored = false;
  let attached = false;
  try {
    if (file.size > 20 * 1024 * 1024) throw new Error("本地文件不能超过 20 MB");
    const transcript = fieldName === "飞书妙记文件" ? await globalThis.InterviewTranscriptFile.read(file) : "";
    await fileOperation("readwrite", (files) => files.put(file, id));
    stored = true;
    const previousStatus = store.get(key)["当前跟进状态"];
    const savedRecord = store.addAttachment(key, { id, field: fieldName, kind: "file", name: file.name, size: file.size, addedAt: new Date().toISOString() });
    attached = true;
    let parsed;
    if (transcript) parsed = parseForCurrentCard(key, transcript, file.name);
    const completed = refreshAfterAttachment(key, previousStatus, savedRecord);
    if (parsed?.needsSelection) {
      if (state.selectedKey === key) showTranscriptChoice();
      toast(`已保存到用户记录 #${savedRecord["记录ID"]}；请指定受访者后解析`, true);
    } else if (parsed) {
      toast(`已保存到用户记录 #${savedRecord["记录ID"]}，自动填入 ${parsed.filled.length} 项待核对字段${completed ? "；状态更新为已完成" : ""}`);
    } else toast("文件已保存在当前浏览器，尚未上传到飞书云端");
  } catch (error) {
    if (stored && !attached) await fileOperation("readwrite", (files) => files.delete(id)).catch(() => {});
    if (attached) { renderStats(); renderRows(); renderAnalysis(); if (state.selectedKey === key) renderDetail(); }
    if (feedback.isConnected) feedback.textContent = error.message;
    toast(attached ? `文件已保存，但自动解析失败：${error.message}` : error.message, true);
  } finally {
    input.disabled = false;
    input.value = "";
  }
}

function wireEvents() {
  $("rawQuestionAnalysis").addEventListener("click", (event) => {
    const button = event.target.closest("[data-answer-record]");
    if (!button) return;
    state.selectedKey = button.dataset.answerRecord;
    returnFocusKey = state.selectedKey;
    state.detailTab = "overview";
    renderDetail();
    $("detailPanel").querySelector(".detail-close")?.focus({ preventScroll: true });
  });
  document.querySelectorAll("[data-view]").forEach((button) => button.addEventListener("click", () => setView(button.dataset.view)));
  $("openAnalysis").addEventListener("click", () => setView("analysis"));
  const applyFilters = () => {
    const result = visibleRecords();
    if (!result.some((record) => recordKey(record) === state.selectedKey)) state.selectedKey = null;
    renderRows(); renderDetail(); renderAnalysis();
  };
  for (const [id, key] of [["surveyFilter", "survey"], ["statusFilter", "status"], ["directionFilter", "direction"], ["willingnessFilter", "willingness"], ["assigneeFilter", "assignee"]]) {
    $(id).addEventListener("change", (event) => { state[key] = event.target.value; applyFilters(); });
  }
  $("resetFilters").addEventListener("click", () => {
    Object.assign(state, { survey: "", status: "", direction: "", willingness: "", assignee: "", search: "" });
    for (const id of ["surveyFilter", "statusFilter", "directionFilter", "willingnessFilter", "assigneeFilter"]) $(id).value = "";
    applyFilters();
  });
  $("recordRows").addEventListener("click", (event) => {
    const copyButton = event.target.closest("[data-copy-contact]");
    if (copyButton) {
      event.stopPropagation();
      const contact = copyButton.dataset.copyContact || "";
      void copyText(contact).then((copied) => toast(copied ? `已复制联系方式：${contact}` : "复制失败，请手动选中后复制", !copied));
      return;
    }
    if (event.target.closest("select, input, form")) return;
    const row = event.target.closest("[data-key]");
    if (!row) return;
    state.selectedKey = row.dataset.key;
    returnFocusKey = row.dataset.key;
    state.detailTab = "overview";
    renderRows(); renderDetail();
    $("detailPanel").querySelector(".detail-close").focus({ preventScroll: true });
  });
  $("recordOverlay").addEventListener("click", (event) => {
    if (event.target.closest("[data-close-detail]")) { closeDetail(); return; }
    const button = event.target.closest("[data-navigate-record]");
    if (button) navigateRecord(Number(button.dataset.navigateRecord));
  });
  document.addEventListener("keydown", (event) => {
    if ($("recordOverlay").hidden) return;
    if (event.key === "Escape") { event.preventDefault(); closeDetail(); return; }
    if (event.key === "Tab") {
      const controls = [...$("recordOverlay").querySelectorAll("button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])")].filter((node) => node.getClientRects().length);
      const first = controls[0], last = controls.at(-1);
      if (!controls.includes(document.activeElement)) { event.preventDefault(); (event.shiftKey ? last : first)?.focus(); }
      else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  });
  $("recordRows").addEventListener("change", (event) => {
    const control = event.target.closest("[data-field]");
    if (!control) return;
    saveField(control.closest("[data-key]").dataset.key, control.dataset.field, control.value);
  });
  $("recordRows").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = event.target.querySelector('[data-field="指派接收人"]');
    saveField(event.target.closest("[data-key]").dataset.key, "指派接收人", input.value);
  });
  $("detailPanel").addEventListener("change", (event) => {
    if (event.target.id === "attachmentFile") { void attachFile(event.target); return; }
    const extraField = event.target.closest("[data-add-card-field]");
    if (extraField && extraField.value) {
      const name = extraField.value;
      const fields = extraField.closest("[data-card-editor]").querySelector(".reading-extra-fields");
      fields.insertAdjacentHTML("beforeend", window.InterviewCard.renderField(name));
      extraField.selectedOptions[0].remove();
      extraField.value = "";
      fields.lastElementChild.querySelector("input, select, textarea")?.focus();
      return;
    }
    const control = event.target.closest("[data-detail-field]");
    if (control) saveField(control.closest("[data-key]").dataset.key, control.dataset.detailField, control.value, true);
    const cardControl = event.target.closest("[data-card-field]");
    if (cardControl) {
      const value = cardControl.multiple ? [...cardControl.selectedOptions].map((option) => option.value).filter(Boolean).join("、") : cardControl.value;
      saveField(cardControl.closest("[data-key]").dataset.key, cardControl.dataset.cardField, value, true);
    }
  });
  const captureDraft = (event) => {
    const control = event.target;
    const key = control.closest("[data-key]")?.dataset.key;
    if (!key) return;
    if (control.id === "transcriptInput") {
      transcriptDrafts.set(key, control.value);
      refreshSpeakerOptions(key, control.value);
      return;
    }
    if (control.id === "transcriptSpeaker") {
      transcriptSpeakerDrafts.set(key, control.value);
      return;
    }
    if (control.id === "transcriptAllRespondent") {
      transcriptAllRespondent.set(key, control.checked);
      return;
    }
    if (control.name === "fileField") {
      const fileInput = $("attachmentFile");
      if (fileInput) fileInput.accept = control.value === "分析报告文件" ? ".pdf,.docx,.txt,.md" : ".txt,.md,.docx";
    }
    if (!["fileUrl", "fileField", "contactNote", "contactTime", "contactOperator", "contactOutcome"].includes(control.name)) return;
    const draft = detailDrafts.get(key) || {};
    draft[control.name] = control.value;
    detailDrafts.set(key, draft);
  };
  $("detailPanel").addEventListener("input", captureDraft);
  $("detailPanel").addEventListener("change", captureDraft);
  $("detailPanel").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.target;
    const key = form.closest("[data-key]").dataset.key;
    try {
      if (form.id === "contactForm") {
        const result = store.recordContact(key, { outcome: form.elements.contactOutcome.value, operator: form.elements.contactOperator.value, note: form.elements.contactNote.value, time: form.elements.contactTime.value || undefined, reviewedHistory: Boolean(form.elements.reviewedHistory?.checked) });
        detailDrafts.set(key, { ...detailDrafts.get(key), contactNote: "", contactTime: "", contactOutcome: form.elements.contactOutcome.value, contactOperator: form.elements.contactOperator.value });
        renderStats(); renderRows(); renderDetail();
        toast(form.elements.contactOutcome.value === "用户明确拒绝" ? "已记录联系，状态自动更新为终止／勿扰" : "已联系标记保存在当前浏览器，尚未同步到团队云端");
      } else if (form.id === "attachmentForm") {
        const previousStatus = store.get(key)["当前跟进状态"];
        const result = store.addLinks(key, form.elements.fileField.value, form.elements.fileUrl.value);
        detailDrafts.set(key, { ...detailDrafts.get(key), fileUrl: "" });
        const completed = refreshAfterAttachment(key, previousStatus, result.record);
        const message = result.addedCount ? `已添加 ${result.addedCount} 个链接` : "没有新增链接";
        const skipped = result.duplicateCount ? `，跳过 ${result.duplicateCount} 个重复链接` : "";
        toast(message + skipped + (completed ? "，状态自动更新为已完成" : ""));
      }
    } catch (error) { toast(error.message, true); }
  });
  $("detailPanel").addEventListener("click", async (event) => {
    const done = event.target.closest("[data-card-done]");
    const closingEditor = event.target.closest("[data-card-editor] > summary");
    if (done || closingEditor?.parentElement.open) {
      event.preventDefault();
      const editor = (done || closingEditor).closest("[data-card-editor]");
      const editorId = editor.dataset.disclosureId;
      editor.open = false;
      renderDetail();
      [...$("detailPanel").querySelectorAll("[data-disclosure-id]")].find((element) => element.dataset.disclosureId === editorId)?.querySelector("summary")?.focus({ preventScroll: true });
      return;
    }
    const tabButton = event.target.closest("[data-detail-tab]");
    if (tabButton) { state.detailTab = tabButton.dataset.detailTab; renderDetail(); $("detailPanel").querySelector(`[data-detail-tab="${state.detailTab}"]`)?.focus({ preventScroll: true }); return; }
    const relatedButton = event.target.closest("[data-related-key]");
    if (relatedButton) { state.selectedKey = relatedButton.dataset.relatedKey; state.detailTab = "overview"; renderRows(); renderDetail(); $("detailPanel").querySelector(".detail-close")?.focus({ preventScroll: true }); return; }
    const confirmButton = event.target.closest("[data-confirm-field]");
    if (confirmButton) {
      try { store.confirmPending(confirmButton.closest("[data-key]").dataset.key, [confirmButton.dataset.confirmField]); renderDetail(); renderAnalysis(); toast("已确认该字段，纳入访谈统计"); }
      catch (error) { toast(error.message, true); }
      return;
    }
    const parseButton = event.target.closest("[data-parse-transcript]");
    if (parseButton) {
      const body = parseButton.closest("[data-key]");
      const key = body.dataset.key;
      try {
        const transcript = $("transcriptInput").value;
        const speaker = $("transcriptSpeaker").value;
        const entireTextIsRespondent = $("transcriptAllRespondent").checked;
        const result = store.parseTranscript(key, transcript, { speaker, entireTextIsRespondent });
        transcriptDrafts.set(key, $("transcriptInput").value);
        transcriptSpeakerDrafts.set(key, speaker);
        transcriptAllRespondent.set(key, entireTextIsRespondent);
        renderStats(); renderRows(); renderAnalysis(); renderDetail();
        toast(result.filled.length ? `已解析并填入 ${result.filled.length} 个字段，保留 ${result.quotes.length} 条原声证据` : "没有覆盖已有字段；请检查逐字稿或手动补充");
      } catch (error) { toast(error.message, true); }
      return;
    }
    const reparseButton = event.target.closest("[data-parse-file]");
    if (reparseButton) {
      const key = reparseButton.closest("[data-key]").dataset.key;
      const attachment = store.get(key)?.attachments[Number(reparseButton.dataset.parseFile)];
      if (!attachment || attachment.kind !== "file" || attachment.field !== "飞书妙记文件") return;
      try {
        const file = await fileOperation("readonly", (files) => files.get(attachment.id));
        if (!file) throw new Error("此文件在当前浏览器中已不存在，请重新上传");
        const parsed = parseForCurrentCard(key, await globalThis.InterviewTranscriptFile.read(file), attachment.name, true);
        if (state.selectedKey === key) { renderDetail(); if (parsed.needsSelection) showTranscriptChoice(); }
        renderAnalysis();
        toast(parsed.needsSelection ? "请指定受访者后解析" : `解析完成，新增 ${parsed.filled.length} 项待核对字段`, parsed.needsSelection);
      } catch (error) { toast(error.message, true); }
      return;
    }
    const button = event.target.closest("[data-open-file]");
    if (!button) return;
    const attachment = store.get(button.closest("[data-key]").dataset.key)?.attachments[Number(button.dataset.openFile)];
    if (!attachment) return;
    try {
      const file = await fileOperation("readonly", (files) => files.get(attachment.id));
      if (!file) throw new Error("此文件在当前浏览器中已不存在，请重新添加");
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url; link.download = attachment.name; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (error) { toast(error.message, true); }
  });
  $("surveyCatalog").addEventListener("click", (event) => {
    const button = event.target.closest("[data-open-survey]");
    if (!button) return;
    const id = button.dataset.openSurvey;
    Object.assign(state, { survey: id, status: "", direction: "", willingness: "", search: "", selectedKey: null });
    $("surveyFilter").value = id;
    for (const id of ["statusFilter", "directionFilter", "willingnessFilter"]) $(id).value = "";
    setView("users");
  });
  $("exportButton").addEventListener("click", () => {
    const rows = visibleRecords();
    if (!rows.length) { toast("当前筛选条件下没有可导出的记录"); return; }
    const file = new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url; link.download = "用户访谈记录.csv"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast(`已导出 ${rows.length} 条记录；本地附件导出文件名，飞书链接保留链接`);
  });
}

function refreshSpeakerOptions(key, text) {
  const select = $("transcriptSpeaker");
  if (!select || !globalThis.InterviewTranscript) return;
  const current = transcriptSpeakerDrafts.get(key) || select.value;
  const names = globalThis.InterviewTranscript.speakers(text);
  select.innerHTML = `<option value="">请选择受访者</option>${names.map((name) => `<option value="${escapeHtml(name)}"${current === name ? " selected" : ""}>${escapeHtml(name)}</option>`).join("")}`;
  const inferred = !current ? chooseRespondent(text) : "";
  if (inferred) {
    select.value = inferred;
    transcriptSpeakerDrafts.set(key, inferred);
  }
}

for (const survey of surveys) {
  const option = document.createElement("option");
  option.value = survey.id; option.textContent = survey.name; $("surveyFilter").appendChild(option);
}
$("statusFilter").insertAdjacentHTML("beforeend", options(STATUSES));
$("directionFilter").insertAdjacentHTML("beforeend", options(DIRECTIONS));
wireEvents();
render();
if (store.loadError) toast(store.loadError, true);


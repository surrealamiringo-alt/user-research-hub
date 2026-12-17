"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function workspace() {
  const context = vm.createContext({ window: {}, URL });
  for (const name of ["interview-schema.js", "transcript.js", "state.js", "interview-card.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, name), "utf8"), context);
  }
  const storage = { value: null, getItem() { return this.value; }, setItem(key, value) { this.value = value; } };
  const Store = context.window.InterviewWorkspace.InterviewStore;
  const seed = ["1", "2"].map((id) => ({ "问卷ID": "test", "记录ID": id, "当前跟进状态": "待分配" }));
  return { ...context.window, storage, Store, seed, store: new Store(seed, storage) };
}

test("sparse interviews show four research blocks without a completion checklist", () => {
  const { InterviewCard } = workspace();
  const record = { "主要游戏": "测试游戏", "最大落差不满意": "未问到", "购后实际使用状态": "不适用" };
  const blocks = InterviewCard.build(record);
  assert.equal(blocks.length, 4);
  assert.equal(blocks[0].highlights[0].value, "测试游戏");
  assert.equal(blocks[3].highlights.length, 0);
  assert.equal(blocks[3].hasContent, false);
  const html = InterviewCard.render(record);
  assert.equal((html.match(/data-reading-block=/gu) || []).length, 4);
  assert.doesNotMatch(html, /\d+\/\d+ 已填|\brequired\b/u);
  assert.doesNotMatch(html, /data-card-field="实际年龄"/u, "empty detailed fields are only offered on demand");
  assert.match(html, /购买决策与取舍/u);
  assert.match(html, /想知道什么、得到什么、还缺什么/u);
});

test("every original populated field remains assigned and editable", () => {
  const { InterviewCard, INTERVIEW_CARD_SCHEMA } = workspace();
  const fields = INTERVIEW_CARD_SCHEMA.filter((section) => section.id !== "reading").flatMap((section) => section.fields);
  const record = Object.fromEntries(fields.map((field) => [field.key, `记录-${field.key}`]));
  const html = InterviewCard.render(record);
  for (const field of fields) assert(html.includes(`data-card-field="${field.key}"`), `lost field ${field.key}`);
  const assigned = InterviewCard.build(record).flatMap((block) => block.keys);
  assert.equal(new Set(assigned).size, assigned.length, "no field is duplicated between research blocks");
});

test("quotes deduplicate within the relevant block and preserve speaker, question and source", () => {
  const { InterviewCard } = workspace();
  const source = { quote: "这是受访者的原话。", question: "当时在比较什么？", speaker: "受访者", time: "00:03:20", line: 12, sourceName: "测试妙记.txt", status: "pending" };
  const record = { "最吸引点": "操控", "真正决定购买原因": "操控", fieldSources: { "最吸引点": source, "真正决定购买原因": source }, attachments: [{ kind: "file", name: "测试妙记.txt", id: "test" }] };
  const blocks = InterviewCard.build(record);
  assert.equal(blocks[1].evidence.length, 1);
  assert.equal(blocks[1].evidence[0].supports.length, 2);
  assert.equal(blocks[0].evidence.length, 0);
  assert.equal(blocks[2].evidence.length, 0);
  assert.equal(blocks[1].pending.length, 2);
  const html = InterviewCard.render(record);
  for (const value of ["00:03:20", "第 12 行", "受访者", "当时在比较什么？", "测试妙记.txt"]) assert(html.includes(value));
  assert.match(html, /data-open-file="0"/u);
  assert.match(html, /data-confirm-field="最吸引点"/u);
});

test("explicit unasked coverage does not turn earlier content into a current finding", () => {
  const { InterviewCard } = workspace();
  const block = InterviewCard.build({ "卡片体验改进覆盖情况": "未问到", "卡片体验改进核心发现": "早期归纳", "最大落差不满意": "早期记录" })[3];
  assert.equal(block.hasFinding, false);
  assert.equal(block.highlights.length, 0);
  assert.equal(block.conflict, true);
  assert.equal(block.entries[0].value, "早期记录");
});

test("new summaries persist alongside old answers, evidence and quantitative field keys", () => {
  const { store, storage, Store, seed, InterviewCard, INTERVIEW_QUANT_FIELDS, InterviewWorkspace } = workspace();
  store.update("test:1", { "主要游戏": "人工记录", "卡片用户需求核心发现": "研究者整理的发现", "卡片用户需求发现性质": "待验证假设", "卡片用户需求关键原话": "用户原话", "卡片用户需求来源定位": "https://example.com/minutes/test" });
  store.parseTranscript("test:1", "访谈人：这次预算大概多少？\n用户：我预算500元。", { speaker: "用户", sourceName: "测试妙记.txt" });
  const restored = new Store(seed, storage);
  assert.equal(restored.get("test:1")["主要游戏"], "人工记录");
  assert.equal(restored.get("test:1")["卡片用户需求核心发现"], "研究者整理的发现");
  assert.equal(restored.get("test:2")["卡片用户需求核心发现"], undefined);
  assert.equal(restored.get("test:1").pendingReview["本次预算"].sourceName, "测试妙记.txt");
  restored.confirmPending("test:1", ["本次预算"]);
  assert.equal(restored.get("test:1").pendingReview["本次预算"], undefined);
  assert.equal(InterviewCard.build(restored.get("test:1"))[0].evidence.length, 2);
  assert(INTERVIEW_QUANT_FIELDS.some((item) => item.key === "主需求"));
  assert(InterviewWorkspace.toCsv(restored.records()).includes("研究者整理的发现"));
});

test("user text is escaped and evidence links only allow full safe HTTPS URLs", () => {
  const { InterviewCard } = workspace();
  const html = InterviewCard.render({ "卡片用户需求核心发现": '<img src=x onerror="alert(1)">', "卡片用户需求关键原话": "引用", "卡片用户需求来源定位": "javascript:alert(1)", "主要游戏": "<script>" });
  assert.doesNotMatch(html, /<img|<script>|href="javascript:/u);
  assert.match(html, /&lt;img/u);
  assert.match(InterviewCard.render({ "卡片用户需求关键原话": "引用", "卡片用户需求来源定位": "https://example.com/minutes/test" }), /href="https:\/\/example.com\/minutes\/test"/u);
});

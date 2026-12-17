"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, "survey-analysis.js"), "utf8"), context);
const api = context.SurveyAnalysis;
const row = (id, raw, survey = "survey-a") => ({ "问卷ID": survey, "记录ID": String(id), "问卷名称": survey, "原始答案": raw });
const plain = (value) => JSON.parse(JSON.stringify(value));

test("keeps survey-specific original questions and excludes system fields", () => {
  const rows = [row(1, { "序号": "1", "总分": "5", "售后最主要的原因?": "体验落差" }), row(1, { "购买计划?": "比较中" }, "survey-b")];
  const summaries = api.summarize(rows);
  assert.equal(summaries.length, 2);
  assert.equal(summaries[0].questions.length, 1);
  assert.equal(summaries[0].questions[0].question, "售后最主要的原因?");
  assert.equal(summaries[1].questions[0].question, "购买计划?");
  assert.doesNotMatch(api.renderAnalysis(rows), /首次获知渠道/u);
});

test("valid denominators distinguish empty, skip, no question and numeric zero", () => {
  const rows = [row(1, { "问题": "0" }), row(2, { "问题": "(空)" }), row(3, { "问题": "(跳过)" }), row(4, { "另一题": "无" }), row(5, { "问题": "" })];
  const summary = api.summarize(rows)[0].questions.find((question) => question.question === "问题");
  assert.equal(summary.total, 5);
  assert.equal(summary.valid, 1);
  assert.equal(summary.empty, 2);
  assert.equal(summary.skipped, 1);
  assert.equal(summary.notAsked, 1);
  assert.equal(summary.groups[0].label, "0");
  assert.match(api.renderAnalysis(rows), /100.0%/u);
});

test("multiselect counts unique people and preserves separators within other text", () => {
  const question = "您最不满意的是？";
  const rows = [row(1, { [question]: "手感┋手感┋其他〖连接┋延迟〗" }), row(2, { [question]: "手感┋其他〖重量〗┋其他〖按键〗" })];
  const summary = api.summarize([...rows, rows[0]])[0].questions[0];
  assert.equal(summary.total, 2);
  assert.equal(summary.kind, "multiple");
  assert.equal(summary.groups.find((group) => group.label === "手感").count, 2);
  assert.equal(summary.groups.find((group) => group.label === "其他").count, 2);
  assert.deepEqual(plain(api.splitOptions("手感┋其他〖连接┋延迟〗")), ["手感", "其他〖连接┋延迟〗"]);
});

test("rating counts zero, sorts numerically and does not assume a scale or NPS", () => {
  const rows = [0, 2, 10].map((number, index) => row(index, { "向朋友推荐的可能性?": String(number) }));
  const summary = api.summarize(rows)[0].questions[0];
  assert.equal(summary.kind, "rating");
  assert.equal(summary.average, 4);
  assert.deepEqual(plain(summary.groups.map((group) => group.label)), ["0", "2", "10"]);
  assert.equal(summary.rating.count, 3);
  assert.equal(summary.rating.bins.length, 11);
  assert.equal(summary.rating.bins[1].count, 0);
  assert.match(api.renderAnalysis(rows), /不推断量表或 NPS/u);
});

test("configured recommendation endpoints use the displayed 1-10 scoring policy and preserve raw text", () => {
  const question = "您向朋友推荐星环 Pro的可能性有多大？";
  const rows = ["不可能", "极有可能", "8", "8", "(跳过)", "(空)"].map((value, index) => row(index + 1, { [question]: value }, "demo-a"));
  const summary = api.summarize([...rows, rows[0]])[0].questions[0];
  assert.equal(summary.kind, "rating");
  assert.equal(summary.average, 6.75);
  assert.equal(summary.rating.count, 4);
  assert.equal(summary.rating.bins.length, 10);
  assert.deepEqual(plain(summary.rating.bins.map((bin) => bin.count)), [1, 0, 0, 0, 0, 0, 0, 2, 0, 1]);
  assert.equal(summary.skipped, 1);
  assert.equal(summary.empty, 1);
  assert.equal(rows[0]["原始答案"][question], "不可能");
  assert.match(api.renderAnalysis(rows), /rating-curve/u);
  assert.match(api.renderAnalysis(rows), /平均分/u);
  assert.match(api.renderAnalysis(rows), /6\.75/u);
  assert.match(api.renderAnalysis(rows), /data-rating-score="8" data-rating-count="2"/u);
  assert.match(api.renderAnalysis(rows), /“不可能”计 1 分/u);
});

test("unknown labels and out-of-range values are not silently scored; unrelated scales are not mapped", () => {
  const question = "您向朋友推荐星环 Pro的可能性有多大？";
  const rows = ["不可能", "极有可能", "未知", "0", "11"].map((value, index) => row(index, { [question]: value }, "demo-a"));
  const summary = api.summarize(rows)[0].questions[0];
  assert.equal(summary.average, 5.5);
  assert.equal(summary.rating.excluded, 3);
  assert.equal(summary.rating.count, 2);
  assert.match(api.renderAnalysis(rows), /3 份回答无法/u);
  const unknownScale = api.summarize([row(1, { "推荐意愿": "极有可能" })])[0].questions[0];
  assert.equal(unknownScale.rating, null);
  assert.equal(unknownScale.average, null);
  const emptyScale = api.summarize([row(1, { [question]: "(空)" }, "demo-a")])[0].questions[0];
  assert.equal(emptyScale.average, null);
  assert.match(api.renderAnalysis([row(1, { [question]: "(空)" }, "demo-a")]), /暂无可计分回答/u);
});

test("recruitment options merge without exposing phones or WeChat in aggregate HTML", () => {
  const question = "您愿意参加后续的用户访谈吗?";
  const rows = [row(1, { [question]: "愿意〖13800000000〗", "联系方式": "13800000000" }), row(2, { [question]: "愿意〖wechat-private〗" }), row(3, { [question]: "暂不愿意" })];
  const summary = api.summarize(rows)[0].questions[0];
  assert.equal(summary.groups.find((group) => group.label === "愿意").count, 2);
  assert.doesNotMatch(api.renderAnalysis(rows), /13800000000|wechat-private/u);
  assert.match(api.renderRecordQuestions(rows[0]), /愿意〖13800000000〗/u);
});

test("open answers retain verbatim punctuation, exact frequency and escaped markup", () => {
  const question = "本次售后中，你希望怎样改进?";
  const rows = [row(1, { [question]: "改善手感，重量；不要拆词。<script>alert(1)</script>" }), row(2, { [question]: "改善手感，重量；不要拆词。<script>alert(1)</script>" })];
  const summary = api.summarize(rows)[0].questions[0];
  assert.equal(summary.kind, "text");
  assert.equal(summary.groups.length, 1);
  assert.equal(summary.groups[0].count, 2);
  const html = api.renderAnalysis(rows);
  assert.match(html, /&lt;script&gt;/u);
  assert.doesNotMatch(html, /<script>/u);
  assert.match(html, /data-answer-record="survey-a:1"/u);
});

test("sample data has two independent cohorts and only fictional contacts", () => {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "data.js"), "utf8"), sandbox);
  const rows = sandbox.window.INTERVIEW_RECORDS;
  assert.equal(rows.length, 42);
  assert.ok(rows.every(r => !r.联系方式 || r.联系方式.endsWith("@example.invalid")));
  assert.deepEqual(plain(api.summarize(rows).map(s => s.total)).sort(), [18,24]);
});

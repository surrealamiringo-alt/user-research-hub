"use strict";
// Generated from client/src/pages/workspace/survey-analysis.ts.
(function (global) {
const METADATA = new Set([
    '序号', '答卷序号', '提交答卷时间', '提交时间', '所用时间',
    '来源', '来源详情', '来自IP', '来自 IP', '总分', '得分', '答题时长',
]);
const ORDER = [
    /售后最主要的原因/u, /最初考虑购买/u, /在申请售后前/u,
    /最喜欢/u, /最不满意/u, /售后处理结果/u, /本次售后中/u,
    /第一次听说|首次了解/u, /当时是在.*地方看到/u, /购买.*计划/u,
    /什么吸引/u, /最让.*犹豫/u, /如果最后不买/u, /连接什么设备/u,
    /愿意.*访谈/u, /现在使用的手柄/u, /主玩的游戏|主要玩的游戏/u,
    /满意度/u, /推荐/u,
];
// Explicit presentation policy requested with the user's 1–10 diagram, not inferred from answer frequency.
const RECOMMENDATION_QUESTIONS = {
    'demo-a': '您向朋友推荐星环 Pro的可能性有多大？',
    'demo-b': '您有多大的可能性向朋友推荐远航？',
};
const RECOMMENDATION_ENDPOINTS = { '不可能': 1, '极有可能': 10 };
const html = (value) => String(value ?? '')
    .replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;').replace(/'/gu, '&#039;');
const keyOf = (record) => `${String(record['问卷ID'] || '')}:${String(record['记录ID'] || '')}`;
const rawOf = (record) => {
    const value = record['原始答案'];
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
};
const questionEntries = (record) => Object.entries(rawOf(record))
    .filter(([question]) => !METADATA.has(question.trim()));
const isContactQuestion = (question) => /^(?:\d+[.、．:]?\s*)?(?:您的?|你的?)?(?:联系方式|手机号码?|手机号|微信号|电子邮箱|邮箱地址)/u.test(question)
    || /请留下.*(?:电话|微信|联系方式)/u.test(question);
const isConsent = (question) => /愿意.*访谈/u.test(question);
const answerState = (value) => {
    const text = String(value ?? '').trim();
    if (/^[（(]\s*跳过\s*[）)]$/u.test(text))
        return 'skipped';
    if (!text || /^[（(]\s*(?:空|未答|未填写)\s*[）)]$/u.test(text))
        return 'empty';
    return 'valid';
};
/** WJX uses ┋ for selected options, including fill-ins that may themselves contain ┋. */
function splitOptions(value) {
    const parts = [];
    let current = '';
    let depth = 0;
    for (const character of value) {
        if ('〖【['.includes(character))
            depth += 1;
        if (character === '┋' && depth === 0) {
            parts.push(current.trim());
            current = '';
        }
        else
            current += character;
        if ('〗】]'.includes(character))
            depth = Math.max(0, depth - 1);
    }
    parts.push(current.trim());
    return parts.filter(Boolean);
}
/** Aggregates never include recruitment contacts; exact authorized answers stay in the user card. */
function publicAnswer(value, question) {
    if (isConsent(question))
        return value.replace(/[〖【\[][^〗】\]]*[〗】\]]/gu, '').trim();
    return value.replace(/1[3-9]\d{9}/gu, '[手机号已隐藏]')
        .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gu, '[邮箱已隐藏]')
        .replace(/((?:微信号?|手机号?|电话|联系方式)\s*[:：是为]?\s*)[A-Za-z0-9_+.-]{5,}/gu, '$1[已隐藏]');
}
function questionKind(question, values) {
    if (isConsent(question))
        return 'consent';
    if (/本次售后中|希望.*改进|现在使用的手柄|主玩的游戏|主要玩的游戏/u.test(question))
        return 'text';
    if (/推荐|评分|打分/u.test(question) && values.length > 0
        && values.every((value) => /^\d+(?:\.\d+)?$/u.test(value)))
        return 'rating';
    if (values.some((value) => splitOptions(value).length > 1)
        || /什么吸引|最让.*犹豫|最喜欢|最不满意|连接什么设备/u.test(question))
        return 'multiple';
    return 'distribution';
}
function summarizeRating(surveyId, question, values) {
    const configured = RECOMMENDATION_QUESTIONS[surveyId] === question;
    if (!configured && (!/推荐|评分|打分/u.test(question) || !values.length
        || !values.every((value) => /^\d+(?:\.\d+)?$/u.test(value))))
        return null;
    const scores = values.map((value) => {
        if (configured && Object.prototype.hasOwnProperty.call(RECOMMENDATION_ENDPOINTS, value)) {
            return RECOMMENDATION_ENDPOINTS[value];
        }
        return /^\d+(?:\.\d+)?$/u.test(value) ? Number(value) : NaN;
    }).filter((score) => Number.isFinite(score)
        && (!configured || (Number.isInteger(score) && score >= 1 && score <= 10)));
    const observed = [...new Set(scores)].sort((left, right) => left - right);
    const minimum = configured ? 1 : (observed[0] ?? 0);
    const maximum = configured ? 10 : (observed[observed.length - 1] ?? 0);
    const fillGaps = scores.every((score) => Number.isInteger(score))
        && maximum - minimum <= 20;
    const ticks = configured || (scores.length > 0 && fillGaps)
        ? Array.from({ length: maximum - minimum + 1 }, (_value, index) => minimum + index)
        : observed;
    const counts = new Map();
    scores.forEach((score) => { counts.set(score, (counts.get(score) || 0) + 1); });
    return {
        bins: ticks.map((score) => ({ score, count: counts.get(score) || 0 })),
        count: scores.length,
        excluded: values.length - scores.length,
        average: scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null,
        note: configured
            ? '按本次 1–10 分口径：“不可能”计 1 分，“极有可能”计 10 分；原始回答不变。'
            : '按原始数值计算；横轴为已出现分值的范围，不推断量表或 NPS。',
    };
}
function summarizeQuestion(records, question, number) {
    const answers = [];
    let skipped = 0;
    let empty = 0;
    let notAsked = 0;
    for (const record of records) {
        const raw = rawOf(record);
        if (!Object.prototype.hasOwnProperty.call(raw, question)) {
            notAsked += 1;
            continue;
        }
        const value = String(raw[question] ?? '').trim();
        const state = answerState(value);
        if (state === 'skipped')
            skipped += 1;
        if (state === 'empty')
            empty += 1;
        answers.push({ key: keyOf(record), sequence: String(record['记录ID'] || ''), value });
    }
    const valid = answers.filter((answer) => answerState(answer.value) === 'valid');
    const values = valid.map((answer) => answer.value);
    const rating = summarizeRating(String(records[0]?.['问卷ID'] || ''), question, values);
    const kind = rating ? 'rating' : questionKind(question, values);
    const groups = new Map();
    for (const answer of valid) {
        const values = kind === 'multiple' ? splitOptions(answer.value) : [answer.value];
        const seen = new Set();
        const seenDetails = new Set();
        for (const value of values) {
            const safe = publicAnswer(value, question);
            const other = kind !== 'text' && /^(?:其他|其它)/u.test(safe);
            const label = other ? '其他' : safe;
            const group = groups.get(label) || { label, count: 0, details: new Map() };
            if (!seen.has(label)) {
                group.count += 1;
                seen.add(label);
            }
            if (other && !seenDetails.has(safe)) {
                group.details.set(safe, (group.details.get(safe) || 0) + 1);
                seenDetails.add(safe);
            }
            groups.set(label, group);
        }
    }
    const sorted = [...groups.values()].sort((left, right) => kind === 'rating' ? (RECOMMENDATION_ENDPOINTS[left.label] ?? Number(left.label))
        - (RECOMMENDATION_ENDPOINTS[right.label] ?? Number(right.label))
        : right.count - left.count || left.label.localeCompare(right.label, 'zh-CN'));
    return { question, number, kind, total: records.length, valid: valid.length, skipped, empty, notAsked,
        average: rating?.average ?? null, rating, groups: sorted, answers };
}
function summarize(records, catalog = []) {
    const unique = [...new Map(records.map((record) => [keyOf(record), record])).values()];
    const surveys = new Map();
    for (const record of unique) {
        const id = String(record['问卷ID'] || '');
        const members = surveys.get(id) || [];
        members.push(record);
        surveys.set(id, members);
    }
    const rank = (question) => {
        const position = ORDER.findIndex((rule) => rule.test(question));
        return position < 0 ? ORDER.length : position;
    };
    return [...surveys.entries()].map(([id, members]) => {
        const questions = [...new Set(members.flatMap((record) => questionEntries(record).map(([question]) => question)
                .filter((question) => !isContactQuestion(question))))];
        questions.sort((left, right) => rank(left) - rank(right) || left.localeCompare(right, 'zh-CN'));
        return { id, name: catalog.find((survey) => survey.id === id)?.name
                || String(members[0]['问卷名称'] || '未命名问卷'), total: members.length,
            questions: questions.map((question, index) => summarizeQuestion(members, question, index + 1)) };
    }).sort((left, right) => {
        const leftIndex = catalog.findIndex((survey) => survey.id === left.id);
        const rightIndex = catalog.findIndex((survey) => survey.id === right.id);
        return leftIndex - rightIndex || left.id.localeCompare(right.id);
    });
}
const percent = (count, denominator) => denominator ? (count / denominator * 100).toFixed(1) : '0.0';
const typeLabel = (kind) => ({
    distribution: '原文分布', multiple: '多选分布', rating: '数值分布', text: '开放回答', consent: '访谈意愿',
})[kind];
function renderBar(group, denominator) {
    const percentage = percent(group.count, denominator);
    const body = `<div class="raw-bar-label">${html(group.label)}</div>`
        + `<div class="bar-track"><span class="bar-fill" style="width:${percentage}%"></span></div>`
        + `<span class="raw-bar-value">${group.count} 人 <small>${percentage}%</small></span>`;
    if (!group.details.size)
        return `<div class="raw-bar-row">${body}</div>`;
    const details = [...group.details.entries()].map(([label, count]) => `<div class="raw-other-item"><span>${html(label)}</span><strong>${count} 人</strong></div>`).join('');
    return `<details class="raw-other"><summary class="raw-bar-row">${body}</summary><div>${details}</div></details>`;
}
function renderEvidence(question, id) {
    const rows = question.answers.map((answer) => {
        const state = answerState(answer.value);
        const value = publicAnswer(answer.value, question.question);
        return `<li class="raw-answer-item${state === 'valid' ? '' : ' is-empty'}">`
            + `<button type="button" class="raw-record-link" data-answer-record="${html(answer.key)}"`
            + ` aria-label="查看答卷 ${html(answer.sequence)} 的完整问答">答卷 #${html(answer.sequence)}</button>`
            + `<p>${html(value || '（空白）')}</p></li>`;
    }).join('');
    return `<details class="raw-evidence" data-analysis-disclosure="${html(id)}:answers">`
        + `<summary>查看原始回答 · ${question.answers.length} 份</summary>`
        + `<ol class="raw-answer-list">${rows}</ol></details>`;
}
function renderRating(rating, id) {
    const excluded = rating.excluded
        ? `<p class="rating-warning">另有 ${rating.excluded} 份回答无法按此口径计分，已排除并保留原文。</p>` : '';
    const note = `<p class="rating-scoring-note">${html(rating.note)}</p>${excluded}`;
    if (!rating.count || rating.average === null)
        return `<p class="local-hint">暂无可计分回答。</p>${note}`;
    const peak = Math.max(...rating.bins.map((bin) => bin.count));
    const modes = rating.bins.filter((bin) => bin.count === peak)
        .map((bin) => String(bin.score)).join(' / ');
    const rawStep = Math.max(1, peak / 4);
    const magnitude = 10 ** Math.floor(Math.log10(rawStep));
    const step = ([1, 2, 5, 10].find((value) => value * magnitude >= rawStep) || 10) * magnitude;
    const ceiling = Math.ceil(peak / step) * step;
    const ticks = Array.from({ length: ceiling / step + 1 }, (_value, index) => index * step);
    const xPosition = (score) => {
        const first = rating.bins[0].score;
        const last = rating.bins[rating.bins.length - 1].score;
        const padding = 50 / rating.bins.length;
        return last === first ? 50 : padding + (score - first) / (last - first) * (100 - 2 * padding);
    };
    const points = rating.bins.map((bin) => `${xPosition(bin.score) * 10},${200 - bin.count / ceiling * 200}`).join(' ');
    const firstX = xPosition(rating.bins[0].score) * 10;
    const lastX = xPosition(rating.bins[rating.bins.length - 1].score) * 10;
    const grid = ticks.map((tick) => `<div class="rating-grid-line" style="bottom:${tick / ceiling * 100}%"><span>${tick}</span></div>`).join('');
    const dots = rating.bins.map((bin) => {
        const percent = (bin.count / rating.count * 100).toFixed(1);
        const label = `${bin.score} 分 · ${bin.count} 人 · ${percent}%`;
        return `<button type="button" class="rating-point${bin.count === peak ? ' is-peak' : ''}"`
            + ` style="left:${xPosition(bin.score)}%;bottom:${bin.count / ceiling * 100}%"`
            + ` aria-label="${html(label)}" data-rating-score="${bin.score}" data-rating-count="${bin.count}">`
            + `<span class="rating-point-dot"></span><span class="rating-count">${bin.count}</span>`
            + `<span class="rating-tooltip">${html(label)}</span></button>`;
    }).join('');
    const labels = rating.bins.map((bin) => `<span style="left:${xPosition(bin.score)}%">${bin.score}</span>`).join('');
    const rows = rating.bins.map((bin) => `<li><span>${bin.score} 分</span>`
        + `<strong>${bin.count} 人</strong><span>${(bin.count / rating.count * 100).toFixed(1)}%</span></li>`).join('');
    return `<div class="rating-summary"><div><span>平均分</span><strong class="rating-average">${rating.average.toFixed(2)}`
        + `<small> 分</small></strong><p>${rating.count} 份计分回答 · 按人数加权</p></div>`
        + `<div class="rating-mode"><span>最多人选择</span><strong>${html(modes)} 分</strong>`
        + `<p>${peak} 人 · ${(peak / rating.count * 100).toFixed(1)}%</p></div></div>`
        + '<div class="rating-chart-caption"><span>人数</span><span>虚线为平均分</span></div>'
        + `<div class="rating-chart" role="group" aria-label="评分人数分布，平均 ${rating.average.toFixed(2)} 分">`
        + `<div class="rating-plot">${grid}<svg class="rating-curve" viewBox="0 0 1000 200"`
        + ' preserveAspectRatio="none" aria-hidden="true">'
        + `<polygon points="${firstX},200 ${points} ${lastX},200" />`
        + `<polyline points="${points}" vector-effect="non-scaling-stroke" /></svg>`
        + `<div class="rating-mean-marker" style="left:${xPosition(rating.average)}%" aria-hidden="true"></div>${dots}</div>`
        + `<div class="rating-axis-labels">${labels}</div><p class="rating-axis-title">评分（分）</p></div>`
        + '<p class="rating-chart-hint">数字为人数；悬停或点按数据点查看占比。零人分值保留，不做平滑拟合。</p>'
        + note + `<details class="raw-more rating-breakdown" data-analysis-disclosure="${html(id)}:scores">`
        + `<summary>查看各分值人数与占比</summary><ul>${rows}</ul></details>`;
}
function renderQuestion(question, surveyId) {
    const id = `${surveyId}:${question.question}`;
    const details = [`有效 ${question.valid}/${question.total} 份`];
    if (question.skipped)
        details.push(`跳过 ${question.skipped}`);
    if (question.empty)
        details.push(`空答 ${question.empty}`);
    if (question.notAsked)
        details.push(`未采集此题 ${question.notAsked}`);
    const basis = question.kind === 'multiple' ? '按人数去重 / 占本题有效回答人数，可超过 100%'
        : question.kind === 'text' ? '仅按完全相同的原文统计频次，不自动归类'
            : '占比以本题有效回答人数为分母';
    const limit = question.kind === 'text' ? 3 : question.kind === 'rating' ? 20 : 5;
    const bars = question.groups.slice(0, limit).map((group) => renderBar(group, question.valid)).join('');
    const more = question.groups.length > limit
        ? `<details class="raw-more" data-analysis-disclosure="${html(id)}:options"><summary>展开其余 ${question.groups.length - limit} 项</summary>`
            + question.groups.slice(limit).map((group) => renderBar(group, question.valid)).join('') + '</details>' : '';
    const distribution = question.rating ? renderRating(question.rating, id)
        : `<div class="raw-distribution">${bars || '<p class="local-hint">本题尚无有效回答；跳过和空答不进入分布。</p>'}${more}</div>`;
    return `<article class="chart-card raw-question-card${question.rating ? ' raw-rating-card' : ''}" data-raw-question="${html(question.question)}">`
        + `<div class="raw-question-head"><span class="raw-question-number">Q${question.number}</span>`
        + `<span class="raw-question-kind">${typeLabel(question.kind)}</span></div>`
        + `<h4>${html(question.question)}</h4><p class="raw-question-basis">${html(details.join(' · '))}</p>`
        + `<p class="raw-question-rule">${basis}</p>${distribution}${renderEvidence(question, id)}</article>`;
}
function renderAnalysis(records, catalog = []) {
    const summaries = summarize(records, catalog);
    if (!summaries.length)
        return '<div class="raw-analysis-empty">当前筛选条件下暂无答卷。</div>';
    const notice = '<p class="raw-analysis-note">按问卷分别展示原题原答，不合并不同产品或不同题意。'
        + '空答、跳过单列；开放回答不作语义聚类；统计中隐藏联系方式，完整原文可在用户卡片查看。</p>';
    return notice + summaries.map((survey) => `<section class="raw-survey-group" data-raw-survey="${html(survey.id)}">`
        + `<div class="raw-survey-heading"><h4>${html(survey.name)}</h4>`
        + `<span>${survey.total} 份答卷 · ${survey.questions.length} 道业务题</span></div>`
        + (survey.questions.length ? `<div class="raw-question-grid">${survey.questions.map((question) => renderQuestion(question, survey.id)).join('')}</div>`
            : '<p class="raw-analysis-empty">这些历史记录尚未保存原始问题，请补齐原始导出；不会按售前字段代替。</p>')
        + '</section>').join('');
}
function renderRecordQuestions(record) {
    const entries = questionEntries(record);
    if (!entries.length)
        return '';
    return `<div class="raw-record-questions"><p class="raw-record-note">以下为问卷原题和用户原答，不是访谈推断。联系方式仅在此用户卡片内显示。</p>`
        + `<dl>${entries.map(([question, value], index) => `<div class="raw-record-question${answerState(value) === 'valid' ? '' : ' is-empty'}">`
            + `<dt><span>Q${index + 1}</span>${html(question)}</dt><dd>${html(String(value ?? '') || '（空白）')}</dd></div>`).join('')}</dl></div>`;
}
const surveyAnalysis = { summarize, answerState, splitOptions, publicAnswer, renderAnalysis, renderRecordQuestions, questionEntries };

global.SurveyAnalysis = surveyAnalysis;
})(globalThis);

// Deterministic, fictional responses. No external data source.
window.INTERVIEW_SURVEY_CATALOG = [
  { id: "demo-a", name: "星环 Pro · 选购体验", product: "星环 Pro", stage: "购前", responseCount: 24 },
  { id: "demo-b", name: "远航 · 使用反馈", product: "远航", stage: "购后", responseCount: 18 },
];
window.INTERVIEW_RECORDS = window.INTERVIEW_SURVEY_CATALOG.flatMap((survey, group) =>
  Array.from({ length: survey.responseCount }, (_, i) => {
    const willing = i % 4 !== 3;
    const device = ["电脑", "游戏主机", "平板"][i % 3];
    const channel = ["朋友推荐", "视频评测", "商品搜索", "线下体验", "直播"][i % 5];
    const plan = group ? "已购买" : ["本周购买", "仍在比较", "先体验再决定"][i % 3];
    const concern = ["握持舒适度", "续航时间", "设备兼容性", "价格"][i % 4];
    const key = group ? "您有多大的可能性向朋友推荐远航？" : "您向朋友推荐星环 Pro的可能性有多大？";
    return {
      问卷ID: survey.id, 问卷名称: survey.name, 记录ID: String(i + 1),
      提交答卷时间: "2026-11-" + String(i + 1).padStart(2, "0") + " 10:30:00",
      来源: "合成样本", 首次获知渠道: channel, 主要使用设备: device, 购买计划: plan,
      进一步了解原因: "了解多设备切换", 购买犹豫原因: concern, 不购买替代选择: "继续使用现有设备",
      愿意参加访谈: willing ? "是" : "否", 联系方式: willing && i !== 6 ? "demo-" + group + "-" + (i + 1) + "@example.invalid" : "",
      联系方式状态: willing && i !== 6 ? "邮箱" : "未留", 联系状态: "未联系",
      访谈方向: group ? "产品深度访谈" : "购买决策访谈",
      指派接收人: willing && i < 5 ? "研究员 " + (i % 2 ? "A" : "B") : "",
      当前跟进状态: willing && i < 5 ? "进行中" : "待分配",
      原始答案: { "首次获知渠道": channel, "主要使用设备": device, "最关注的因素": concern, [key]: String(5 + (i * 7 + group) % 6) },
    };
  })
);

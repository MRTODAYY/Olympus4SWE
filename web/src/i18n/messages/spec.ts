/** Copy for the spec surface. Chinese keys map to EN; English keys map to ZH. */
export const EN: Record<string, string> = {
  "模块与接口": "Modules and interfaces",
  "{modules} 个模块 · {interfaces} 个接口": "{modules} modules · {interfaces} interfaces",
  "架构结构视图": "Architecture views",
  "架构表格": "Architecture tables",
  "模块依赖图": "Module dependency graph",
  "模块与接口关系图": "Module and interface graph",
  "显示依赖线": "Show dependency lines",
  "此规格尚未记录可绘制的模块。": "This specification has no modules to draw.",
  "架构关系详情": "Architecture details",
  "点击图中的模块，或从上方选择接口，查看设计和任务。": "Select a module in the graph or choose an interface above to inspect its design and tasks.",
  "定位模块或接口": "Find a module or interface",
  "选择模块或接口": "Select a module or interface",
  "接口签名": "Interface signature",
  "提供模块": "Provider module",
  "调用模块": "Caller modules",
  "未记录内部调用模块": "No internal callers recorded",
  "错误场景": "Error cases",
  "关联任务": "Related tasks",
  "打开任务 {id}": "Open task {id}",
  "当前选择尚无明确关联的任务。": "No explicit task links for this selection.",
  "尚无绑定此设计版本的任务计划。": "No task plan is bound to this design version.",
  // shared atoms
  "（无）": "(none)",
  "（未声明）": "(not declared)",
  "指纹": "Fingerprint",
  // inline list separators (source punctuation, localized as-is)
  "；": "; ",

  // tradeoffs
  "选择：{choice}": "Choice: {choice}",
  "代价：{cost}": "Cost: {cost}",

  // module map
  "模块图": "Module map",
  "模块图 · 模块边界与独占写入路径": "Module map · module boundaries and exclusive write paths",
  "模块": "Module",
  "名称": "Name",
  "职责": "Responsibility",
  "关联需求": "Linked requirements",
  "目标路径": "Target paths",
  "依赖模块": "Depends on",
  "数据模型": "Data model",

  // interface contracts
  "接口契约": "Interface contracts",
  // these three keep the trailing space so the label reads naturally before its mono value
  "入参：": "Input: ",
  "出参：": "Output: ",
  "实体：": "Entities: ",
  "错误：{errors}": "Errors: {errors}",

  // GoalSpec
  "GoalSpec · 需求冻结": "GoalSpec · Requirements frozen",
  "目标与验收标准": "Goal and acceptance criteria",
  "目标": "Goal",
  "交付形态": "Deliverable form",
  "可观察面": "Observable surfaces",
  "参与者": "Actors",
  "仍有 {count} 个阻断歧义未回答，批准前需澄清或显式接受风险。":
    "{count} blocking ambiguities are still unanswered — clarify or explicitly accept the risk before approving.",
  "需求与 EARS 验收": "Requirements & EARS acceptance",
  "（未声明验收标准）": "(no acceptance criteria declared)",
  "范围外": "Out of scope",
  "约束": "Constraints",

  // DesignSpec
  "DesignSpec · 白盒设计": "DesignSpec · White-box design",
  "{count} 个模块": "{count} modules",
  "架构摘要": "Architecture summary",
  "执行策略": "Execution strategy",
  "共享契约域": "Shared contract surface",
  "W0 写 · W1 只读": "W0 writes · W1 read-only",
  "绑定需求": "Bound GoalSpec",
  "（未绑定）": "(unbound)",
  "契约先行并发": "Contract-first, concurrent",
  "串行顺序接力": "Serial handoff",

  // invariants
  "全局不变量": "Global invariants",
  "全局不变量（防跨模块隐性漂移）": "Global invariants (prevent cross-module drift)",
  "编号": "ID",
  "类别": "Category",
  "全局规则": "Global rule",
  "适用范围 / 提示": "Applies to / hint",
  "全局": "All modules",
  "v1 规格未声明结构化全局不变量（DesignSpec v2 新建架构将强制校验）。":
    "The v1 spec declares no structured global invariants (new DesignSpec v2 designs are validated for them).",

  // tradeoff impact kinds
  "现有系统": "Existing system",
  "部署": "Deployment",
  "回滚": "Rollback",

  // risks
  "风险与取舍": "Risks & tradeoffs",

  // deliberation Stage 2 & shared actions
  "多体讨论工作台": "Deliberation workbench",
  "Stage 2 · 架构方案多体论证": "Stage 2 · Architecture deliberation",
  "Stage 2 · 架构方案多体论证 (R0–R3 & Gate 2a)":
    "Stage 2 · Architecture deliberation (R0–R3 & Gate 2a)",
  "Stage 2 分区": "Stage 2 sections",
  "{options} 条路线 · {challenges} 条质疑 · {divergences} 项核心分歧":
    "{options} routes · {challenges} challenges · {divergences} divergences",
  "✓ 已选定 {id} ({ref})": "✓ Selected {id} ({ref})",
  "⚠ {count} 项阻断质疑未处置": "⚠ {count} blocking challenges unresolved",
  "◷ 待选定主路线": "◷ Awaiting route selection",
  "候选路线对照 ({count})": "Candidate routes ({count})",
  "对抗质疑与分歧 ({ch} / {div})": "Challenges & divergences ({ch} / {div})",
  "R0 代码底座 & 记录": "R0 repo facts & log",
  "最小改动 (minimal_diff)": "Minimal diff (minimal_diff)",
  "清晰边界 (clean_seam)": "Clean seam (clean_seam)",
  "故障优先 (failure_first)": "Failure first (failure_first)",
  "自定义约束 (custom)": "Custom constraint (custom)",
  "已证伪": "Invalidated",
  "关键接缝": "Key seams",
  "权衡与修订记录（{tradeoffs} 项代价 · {revs} 轮修订）":
    "Tradeoffs & revisions ({tradeoffs} tradeoffs · {revs} revisions)",
  "✓ 已选为主路线": "✓ Selected primary",
  "选为主路线": "Select as primary",
  "收起": "Collapse",
  "追问/微调": "Ask / tweak",
  "例如：禁止新增第三方依赖，或调整目标模块边界…":
    "e.g. Avoid new third-party dependencies or adjust module boundaries…",
  "提交修订": "Submit repair",
  "追加新约束候选路线 (add_option)": "Add constrained option (add_option)",
  "输入新架构约束，例如：零外部框架依赖…":
    "Enter a new architectural constraint, e.g. zero external dependencies…",
  "生成候选路线": "Generate option",
  "Gate 2a · 拍板选定方向 (select_direction)": "Gate 2a · Select direction (select_direction)",
  "还有 {ids} 未处置；需先在“对抗质疑”页签处置阻断项。":
    "{ids} unresolved; dispose blocking challenges in the Challenges tab first.",
  "可选吸收要点（逗号分隔）…": "Optional points to absorb (comma-separated)…",
  "可选补充指令给 DesignSpec…": "Optional instructions for DesignSpec…",
  "当前选定：": "Selected: ",
  "（无可选路线）": "(no selectable route)",
  "处理中…": "Working…",
  "确认选定 {id} 并生成 DesignSpec": "Confirm {id} & expand DesignSpec",
  "全部质疑 ({count})": "All challenges ({count})",
  "仅看阻断 ({count})": "Blocking only ({count})",
  "当前尚未生成对抗质疑。": "No adversarial challenges yet.",
  "核心分歧矩阵": "Divergence matrix",
  "R2 独立审稿 Agent": "R2 Reviewer Agent",
  "挑刺 →": "critiques →",
  "阻断": "Blocking",
  "风险提示": "Risk",
  "事实核验": "Fact-checked",
  "风险评估": "Risk review",
  "局部修补": "Local repair",
  "说明如何围绕这条质疑修正对应路线…":
    "Describe how to revise the target route around this challenge…",
  "方案 {id}（{axis}）": "Option {id} ({axis})",
  "方案 {id}": "Option {id}",
  "R0 · 共享仓库代码事实底座": "R0 · Shared repo context brief",
  "相关路径：": "Relevant paths: ",
  "现有接缝：": "Existing seams: ",
  "人工介入与定向修复记录 ({count})": "Human interjections & repairs ({count})",
  "暂无 R0 代码底座或介入记录。": "No R0 repo facts or interjections yet.",
  "已采纳并要求修复": "Adopted for repair",
  "已带风险放行": "Accepted with risk",
  "已移出本期范围": "Deferred out of scope",
  "已处置": "Resolved",
  "采纳并修复": "Adopt & fix",
  "已知风险放行": "Accept risk",
  "移出本期范围": "Defer out of scope",
  "备注理由": "Add reason",
  "可选：填写理由后再点上方处置按钮…": "Optional: enter rationale before disposing…",
  "已提交局部定向修复，等待刷新讨论结果": "Local repair submitted; refreshing view",
  "采纳该评审意见并在后续设计修订中修复": "Adopted finding for repair in next design pass",
  "已知该风险并放行，继续推进": "Acknowledged risk and proceeding",
  "明确移出本期范围，后续迭代再处理": "Deferred out of scope for this milestone",
  "已记录少数意见处置结果": "Recorded dissent disposition",
  "已选定路线 {id}，正在展开完整 DesignSpec": "Selected route {id}; expanding DesignSpec",
  "已按新约束追加候选路线并完成只读核验": "Added constrained route option and verified",
  "deliberative_blueprint · 多方论证蓝图（双阶段盲议 + 人工选型）":
    "deliberative_blueprint · Deliberative blueprint (2-stage blind debate + gate)",
  "阶段一三视角评审需求，阶段二只读盲写 2–3 条架构路线、挑刺修正并由人拍板，再展开 DesignSpec 与计划。":
    "Stage 1 reviews requirements across 3 lenses; Stage 2 drafts, challenges, and selects a route before DesignSpec.",
};

export const ZH: Record<string, string> = {
  "owner {module}": "归属 {module}",
};

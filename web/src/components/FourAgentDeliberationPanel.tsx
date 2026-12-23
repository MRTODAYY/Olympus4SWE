import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Compass,
  Cpu,
  Flame,
  Gavel,
  Loader2,
  MessageSquare,
  RotateCcw,
  Scale,
  Search,
  Send,
  Sparkles,
  UserCheck,
} from "lucide-react";

import type {
  AgentTurnMetric,
  FourAgentDeliberation,
  FourAgentRound,
  GoalSpec,
  HumanDecisionFork,
  PeerDebateMessage,
  ResolvedConflict,
  SpecialistReport,
} from "../api/types";
import type { Workbench } from "../state/workbench";
import { Badge, Button } from "./ui";

type AgentRole = "captain" | "researcher" | "logician" | "contrarian";
type SpecialistRole = "researcher" | "logician" | "contrarian";
type PanelTab = "synthesis" | "debate" | "reports";

const ROLE_META: Record<
  AgentRole,
  { label: string; tag: string; desc: string; borderCls: string }
> = {
  captain: {
    label: "总控队长",
    tag: "Captain",
    desc: "拆解分派 · 客观收敛 · 提炼待拍板取舍",
    borderCls: "delib-role-product",
  },
  researcher: {
    label: "事实调研",
    tag: "Researcher",
    desc: "事实核验 · 查仓约束 · 产品基线",
    borderCls: "delib-role-qa",
  },
  logician: {
    label: "逻辑推演",
    tag: "Logician",
    desc: "状态边界 · 失效原子性 · EARS 验收",
    borderCls: "delib-role-product",
  },
  contrarian: {
    label: "创意反共识",
    tag: "Contrarian",
    desc: "打破定式 · 抓死功能 · 暴露盲区",
    borderCls: "delib-role-engineering",
  },
};

const PHASE_STEPS: {
  id: "decompose" | "investigate" | "debate" | "synthesize" | "human";
  num: string;
  label: string;
}[] = [
  { id: "decompose", num: "1", label: "队长拆解" },
  { id: "investigate", num: "2", label: "三专长并行" },
  { id: "debate", num: "3", label: "同伴互审辩论" },
  { id: "synthesize", num: "4", label: "队长提炼分歧" },
  { id: "human", num: "5", label: "人类拍板定稿" },
];

const PHASE_LABELS: Record<string, string> = {
  decompose: "第1步 · 队长拆解",
  investigate: "第2步 · 专长调研",
  debate: "第3步 · 同伴互审",
  synthesize: "第4步 · 队长综合",
};

const STANCE_META: Record<
  string,
  { label: string; actionVerb: string; variant: "warn" | "ok" | "live" | "muted" }
> = {
  challenge: { label: "质疑", actionVerb: "向对方提出质疑", variant: "warn" },
  verify: { label: "核验", actionVerb: "核验并确认对方观点", variant: "ok" },
  refine: { label: "精炼", actionVerb: "向对方提出细化建议", variant: "live" },
  agree: { label: "认同", actionVerb: "认同并采纳对方观点", variant: "ok" },
};

function fmtTokens(n: number | undefined): string {
  const v = Number(n || 0);
  if (!v) return "0";
  return v >= 1000 ? `${(v / 1000).toFixed(1)}kt` : `${v}`;
}

function RoleIcon({ role }: { role: AgentRole }) {
  if (role === "captain") return <Compass size={16} aria-hidden="true" />;
  if (role === "researcher") return <Search size={16} aria-hidden="true" />;
  if (role === "logician") return <Cpu size={16} aria-hidden="true" />;
  return <Flame size={16} aria-hidden="true" />;
}

function phaseRank(phase: string): number {
  if (phase === "decompose") return 0;
  if (phase === "investigate") return 1;
  if (phase === "debate") return 2;
  if (phase === "synthesize") return 3;
  return 4;
}

export function FourAgentDeliberationPanel({
  runId,
  fourAgent,
  spec,
  specApproved,
  hasStage2,
  busy,
  runAction,
  workbench,
}: {
  runId: string;
  fourAgent: FourAgentDeliberation;
  spec: GoalSpec | null | undefined;
  specApproved: boolean;
  hasStage2: boolean;
  busy: boolean;
  runAction: (fn: () => Promise<unknown>) => Promise<void>;
  workbench: Workbench;
}) {
  const rounds: FourAgentRound[] = fourAgent.rounds || [];
  const agentRuns: AgentTurnMetric[] = fourAgent.agent_runs || [];
  const activePhase = fourAgent.active_phase || "ready";
  const isRunning = activePhase !== "ready";

  const [selectedRoundIdx, setSelectedRoundIdx] = useState<number | null>(null);
  const [tab, setTab] = useState<PanelTab>("synthesis");
  const [debateFilter, setDebateFilter] = useState<"all" | SpecialistRole>("all");
  const [activeReportRole, setActiveReportRole] = useState<SpecialistRole>("researcher");
  const [followup, setFollowup] = useState("");
  const [submittingFollowup, setSubmittingFollowup] = useState<string | null>(null);
  const followupRef = useRef<HTMLTextAreaElement>(null);
  const rulingZoneRef = useRef<HTMLDivElement>(null);
  const liveBoxRef = useRef<HTMLDivElement>(null);

  const liveRuns = useMemo(() => {
    if (!agentRuns.length) return [];
    let lastDecomposeIdx = -1;
    for (let i = agentRuns.length - 1; i >= 0; i -= 1) {
      if (agentRuns[i].phase === "decompose") {
        lastDecomposeIdx = i;
        break;
      }
    }
    if (lastDecomposeIdx >= 0) {
      const slice = agentRuns.slice(lastDecomposeIdx);
      const anyRunningOutside = agentRuns.some(
        (r, idx) => idx < lastDecomposeIdx && r.status === "running",
      );
      if (!anyRunningOutside) return slice;
    }
    return agentRuns.slice(-8);
  }, [agentRuns]);

  // Interactive human decision drafts (decision_id -> { optionId, answer })
  const [decisionDrafts, setDecisionDrafts] = useState<
    Record<string, { optionId: string | null; answer: string }>
  >({});
  const [editingDecisionId, setEditingDecisionId] = useState<string | null>(null);

  // One-click veto / override state for AI auto-resolved conflicts
  const [overrideTargetId, setOverrideTargetId] = useState<string | null>(null);
  const [overrideText, setOverrideText] = useState("");

  useEffect(() => {
    setDecisionDrafts({});
    setEditingDecisionId(null);
    setOverrideTargetId(null);
    setOverrideText("");
    setSelectedRoundIdx(null);
  }, [runId, rounds.length]);

  useEffect(() => {
    setFollowup("");
    setSubmittingFollowup(null);
  }, [runId]);

  const currentRoundIndex =
    selectedRoundIdx !== null && selectedRoundIdx < rounds.length
      ? selectedRoundIdx
      : Math.max(0, rounds.length - 1);
  const latestRound: FourAgentRound | null = rounds.length ? rounds[rounds.length - 1] : null;
  const round: FourAgentRound | null = rounds[currentRoundIndex] ?? null;
  const isViewingLatestRound = rounds.length === 0 || currentRoundIndex === rounds.length - 1;

  const pendingDecisions: HumanDecisionFork[] = round?.pending_decisions || [];
  const unansweredForks = pendingDecisions.filter((d) => !(d.chosen_answer || "").trim());
  const unresolvedForks = unansweredForks.filter((d) => d.blocking !== false);
  const latestUnresolvedForks = (latestRound?.pending_decisions || []).filter(
    (d) => d.blocking !== false && !(d.chosen_answer || "").trim(),
  );
  const decidedForks = pendingDecisions.filter((d) => Boolean((d.chosen_answer || "").trim()));
  const overriddenConflicts = (round?.resolved_conflicts || []).filter(
    (c) => c.overridden_by_human,
  );
  const interactiveEditable = !specApproved && !hasStage2 && !isRunning && isViewingLatestRound;

  const reportByRole = useMemo(() => {
    const map: Partial<Record<SpecialistRole, SpecialistReport>> = {};
    for (const rep of round?.reports || []) {
      map[rep.role as SpecialistRole] = rep;
    }
    return map;
  }, [round?.reports]);

  const getDraftFor = (fork: HumanDecisionFork): { optionId: string | null; answer: string } => {
    const existing = decisionDrafts[fork.decision_id];
    if (existing) return existing;
    if ((fork.chosen_answer || "").trim()) {
      return { optionId: fork.chosen_option_id ?? null, answer: fork.chosen_answer || "" };
    }
    const rec = (fork.options || []).find((o) => o.recommended) || (fork.options || [])[0];
    return rec ? { optionId: rec.option_id, answer: rec.label } : { optionId: null, answer: "" };
  };

  const setForkChoice = (decisionId: string, optionId: string | null, answer: string) => {
    setDecisionDrafts((prev) => ({ ...prev, [decisionId]: { optionId, answer } }));
  };

  const scrollToRulings = () => {
    if (!isViewingLatestRound) setSelectedRoundIdx(null);
    setTab("synthesis");
    setTimeout(() => {
      rulingZoneRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 40);
  };

  const submitHumanRulings = (forksToSubmit: HumanDecisionFork[]) => {
    if (!interactiveEditable || !round) return;
    const rulings: Record<string, { option_id: string | null; answer: string }> = {};
    for (const fork of forksToSubmit) {
      const draft = getDraftFor(fork);
      const ans = draft.answer.trim();
      if (ans) {
        rulings[fork.decision_id] = { option_id: draft.optionId, answer: ans };
      }
    }
    if (!Object.keys(rulings).length) return;
    void runAction(async () => {
      const ok = await workbench.askAndRepair(
        "align_deliberation",
        "human_rulings",
        JSON.stringify({
          round_index: round.round_index,
          spec_hash: spec?.content_hash || undefined,
          rulings,
        }),
      );
      if (ok) {
        setEditingDecisionId(null);
        setSelectedRoundIdx(null);
      }
    });
  };

  const submitConflictOverride = (conflict: ResolvedConflict) => {
    if (!interactiveEditable || !round) return;
    const text = overrideText.trim();
    if (!text) return;
    void runAction(async () => {
      const ok = await workbench.askAndRepair(
        "align_deliberation",
        conflict.conflict_id,
        JSON.stringify({
          round_index: round.round_index,
          spec_hash: spec?.content_hash || undefined,
          conflict_id: conflict.conflict_id,
          override: text,
        }),
      );
      if (ok) {
        setOverrideTargetId(null);
        setOverrideText("");
      }
    });
  };

  const jumpIntoDebate = (msg: PeerDebateMessage) => {
    const fromLabel = ROLE_META[msg.from_role as AgentRole]?.label || msg.from_role;
    const toLabel =
      msg.to_role === "all"
        ? "全体专长"
        : ROLE_META[msg.to_role as AgentRole]?.label || msg.to_role;
    setFollowup(`针对「${fromLabel} → ${toLabel}」关于「${msg.claim}」的辩论，我的要求是：`);
    setTimeout(() => followupRef.current?.focus(), 0);
  };

  const roleStats = useMemo(() => {
    const map: Record<
      AgentRole,
      { running: boolean; completedCount: number; tokens: number; cached: number; lastSummary: string }
    > = {
      captain: { running: false, completedCount: 0, tokens: 0, cached: 0, lastSummary: "" },
      researcher: { running: false, completedCount: 0, tokens: 0, cached: 0, lastSummary: "" },
      logician: { running: false, completedCount: 0, tokens: 0, cached: 0, lastSummary: "" },
      contrarian: { running: false, completedCount: 0, tokens: 0, cached: 0, lastSummary: "" },
    };
    for (const run of agentRuns) {
      const slot = map[run.role as AgentRole];
      if (!slot) continue;
      if (run.status === "running") slot.running = true;
      if (run.status === "completed") slot.completedCount += 1;
      slot.tokens += (run.input_tokens || 0) + (run.output_tokens || 0);
      slot.cached += run.cached_tokens || 0;
      if (run.summary) slot.lastSummary = run.summary;
    }
    return map;
  }, [agentRuns]);

  const handleRoleChipClick = (role: AgentRole) => {
    if (role === "captain") {
      setTab("synthesis");
      return;
    }
    setActiveReportRole(role);
    setDebateFilter(role);
    if (tab === "synthesis") setTab("reports");
  };

  const debateMessages: PeerDebateMessage[] = round?.debate_messages || [];
  const filteredDebate =
    debateFilter === "all"
      ? debateMessages
      : debateMessages.filter(
          (m) => m.from_role === debateFilter || m.to_role === debateFilter,
        );
  const activeReport: SpecialistReport | undefined = reportByRole[activeReportRole];

  const curRank = phaseRank(activePhase);
  const hasSpecBlockers = Boolean(
    (spec?.open_ambiguities || []).some((amb) => amb && amb.blocking && !(amb.answer || "").trim()),
  );
  const hasUnresolvedDecisions = latestUnresolvedForks.length > 0;
  const hasRoundUnresolved = unresolvedForks.length > 0;
  const canApprove = Boolean(
    spec &&
      !specApproved &&
      !hasStage2 &&
      !isRunning &&
      latestRound &&
      !hasUnresolvedDecisions &&
      !hasSpecBlockers,
  );
  const readyDraftCount = unansweredForks.filter((f) => Boolean(getDraftFor(f).answer.trim())).length;

  return (
    <section className="delib-stage delib-grok-stage" aria-label="Stage 1 四角色多体协同">
      {/* Header + Status Badge */}
      <div className="delib-row-between">
        <div className="delib-row">
          <Sparkles size={18} aria-hidden="true" />
          <h3 className="delib-grok-title">Stage 1 · 四角色多体协同讨论</h3>
          <Badge variant={isRunning ? "live" : hasUnresolvedDecisions ? "warn" : "ok"}>
            {isRunning
              ? "多 Agent 实时讨论中…"
              : hasUnresolvedDecisions
                ? `待你拍板（${latestUnresolvedForks.length} 项取舍）`
                : specApproved
                  ? "已批准进入 Stage 2"
                  : `待你批准冻结 · ${rounds.length} 轮收敛`}
          </Badge>
          {round?.shared_prefix_chars ? (
            <Badge variant="muted">共享前缀 {round.shared_prefix_chars} 字符</Badge>
          ) : null}
          {!isViewingLatestRound && rounds.length > 1 ? (
            <Badge variant="muted">历史轮次只读</Badge>
          ) : null}
        </div>
        {rounds.length > 1 ? (
          <div className="delib-row">
            {rounds.map((r, idx) => (
              <button
                key={r.round_index}
                type="button"
                className="lane-chip delib-chip-sm"
                aria-pressed={idx === currentRoundIndex ? "true" : "false"}
                onClick={() => {
                  setSelectedRoundIdx(idx);
                  setEditingDecisionId(null);
                  setOverrideTargetId(null);
                }}
              >
                第 {idx + 1} 轮 · {r.trigger === "human_followup" ? "人工追问" : "初始讨论"}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {/* ALWAYS-VISIBLE NEXT-STEP ACTION BANNER (impossible to miss on ANY tab) */}
      <div
        className="delib-grok-next-banner"
        data-tone={
          isRunning
            ? "live"
            : hasUnresolvedDecisions
              ? "warn"
              : canApprove
                ? "accent"
                : "ok"
        }
        role="region"
        aria-label="当前下一步操作指引"
      >
        <div className="delib-col-xs delib-grow">
          <div className="delib-row">
            <Badge
              variant={
                isRunning
                  ? "live"
                  : hasUnresolvedDecisions
                    ? "warn"
                    : canApprove
                      ? "live"
                      : "ok"
              }
            >
              下一步
            </Badge>
            <strong className="delib-grok-subhead">
              {isRunning
                ? "等待 4 个 Agent 完成推演与互审，稍后将提炼核心产品取舍交由你拍板"
                : hasUnresolvedDecisions
                  ? `还有 ${latestUnresolvedForks.length} 项产品取舍等你拍板（拍板完成后即可批准进入架构设计）`
                  : canApprove
                    ? `拍板已全部落定（GoalSpec v${latestRound?.spec_version ?? spec?.version ?? 1}），点击右侧按钮批准并进入 Stage 2 架构设计`
                    : "Stage 1 需求规格已由你批准冻结，流程已推进至下一阶段"}
            </strong>
          </div>
          <span className="delib-grok-next-sub">
            你的 3 项主导权：① 前置对齐锁定方向（已完成） → ② 拍板关键取舍{decidedForks.length ? `（已拍板 ${decidedForks.length} 项）` : ""}{overriddenConflicts.length ? ` / 改判 ${overriddenConflicts.length} 项` : ""} → ③ {specApproved ? "已冻结放行" : "确认批准进入 Stage 2"}
          </span>
        </div>

        <div className="delib-row">
          {hasUnresolvedDecisions && !isRunning ? (
            <Button variant="default" disabled={busy} onClick={scrollToRulings}>
              <Gavel size={15} aria-hidden="true" />
              <span>立即去拍板（{latestUnresolvedForks.length} 项）</span>
              <ArrowRight size={14} aria-hidden="true" />
            </Button>
          ) : null}
          {canApprove ? (
            <Button
              variant="default"
              disabled={busy}
              onClick={() => void runAction(() => workbench.approve("approve_spec"))}
            >
              <CheckCircle2 size={15} aria-hidden="true" />
              <span>批准 GoalSpec 并进入 Stage 2</span>
              <ArrowRight size={14} aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </div>

      {/* 5-Step Pipeline Rail (including Step 5: Human Final Ruling) */}
      <div className="delib-grok-steps delib-grok-steps-5" role="list" aria-label="五步人机协同流程">
        {PHASE_STEPS.map((step, idx) => {
          let state: "done" | "active" | "pending" = "pending";
          if (step.id === "human") {
            if (specApproved) {
              state = "done";
            } else if (!isRunning && round) {
              state = "active";
            }
          } else {
            const done = curRank > idx;
            const active = curRank === idx && isRunning;
            state = done ? "done" : active ? "active" : "pending";
          }
          return (
            <div
              key={step.id}
              className="delib-grok-step"
              data-state={state}
              role="listitem"
            >
              <span className="delib-grok-step-num">
                {state === "done" ? (
                  <CheckCircle2 size={14} aria-hidden="true" />
                ) : state === "active" && step.id !== "human" ? (
                  <Loader2 size={14} aria-hidden="true" />
                ) : step.id === "human" ? (
                  <Gavel size={14} aria-hidden="true" />
                ) : (
                  step.num
                )}
              </span>
              <span>{step.label}</span>
            </div>
          );
        })}
      </div>

      {/* 4 Clickable Live Agent Chips */}
      <div className="delib-grok-agents">
        {(["captain", "researcher", "logician", "contrarian"] as AgentRole[]).map((role) => {
          const meta = ROLE_META[role];
          const stat = roleStats[role];
          const activeChip =
            (tab === "synthesis" && role === "captain") ||
            (tab === "reports" && activeReportRole === role) ||
            (tab === "debate" && debateFilter === role);
          return (
            <button
              key={role}
              type="button"
              className={`delib-grok-agent-chip ${meta.borderCls}`}
              data-selected={activeChip ? "true" : "false"}
              data-running={stat.running ? "true" : "false"}
              onClick={() => handleRoleChipClick(role)}
            >
              <div className="delib-row-between">
                <span className="delib-grok-agent-name">
                  <RoleIcon role={role} />
                  <span>{meta.label}</span>
                </span>
                <Badge variant={stat.running ? "live" : stat.completedCount > 0 ? "ok" : "muted"}>
                  {stat.running ? "思考中…" : stat.completedCount > 0 ? `${stat.completedCount} 轮` : "待命"}
                </Badge>
              </div>
              <span className="delib-grok-agent-desc">{meta.desc}</span>
              {stat.tokens > 0 ? (
                <span className="delib-mono">
                  {fmtTokens(stat.tokens)}
                  {stat.cached > 0 ? ` · 缓存 ${fmtTokens(stat.cached)}` : ""}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* Live Running Stream (shown for BOTH Round 1 AND follow-up Round 2+!) */}
      {!round || isRunning || Boolean(submittingFollowup) ? (
        <div ref={liveBoxRef} className="delib-card delib-grok-live-box">
          <div className="delib-row-between">
            <div className="delib-row">
              <Loader2 size={18} aria-hidden="true" />
              <strong className="delib-grok-subhead">
                {rounds.length > 0
                  ? `第 ${rounds.length + 1} 轮多体讨论实时直播（4 个 Agent 正在协作推演…）`
                  : "第 1 轮多体讨论实时直播（4 个 Agent 正在分工推演与互审…）"}
              </strong>
            </div>
            <Badge variant="live">
              {PHASE_LABELS[activePhase] || "正在启动讨论…"}
            </Badge>
          </div>
          {submittingFollowup ? (
            <div className="delib-grok-quote-ref">
              <span>本轮人类新指令：</span>
              <span>「{submittingFollowup}」</span>
            </div>
          ) : null}
          {liveRuns.length ? (
            <ul className="delib-grok-feed">
              {liveRuns.map((run) => (
                <li key={run.turn_id}>
                  <Badge variant={run.status === "running" ? "live" : "ok"}>
                    {ROLE_META[run.role as AgentRole]?.label || run.role}
                  </Badge>
                  <Badge variant="muted">{PHASE_LABELS[run.phase] || run.phase}</Badge>
                  <span>
                    {run.summary ||
                      (run.status === "running"
                        ? "正在思考并生成结构化观点…"
                        : "已完成本阶段输出")}
                  </span>
                  {(run.input_tokens || 0) + (run.output_tokens || 0) > 0 ? (
                    <span className="delib-mono">
                      {fmtTokens((run.input_tokens || 0) + (run.output_tokens || 0))}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="card-note">正在连接总控队长拆解任务，约几秒后开始逐条播报…</p>
          )}
          {round ? (
            <p className="card-note">
              下方暂保留上一轮（第 {currentRoundIndex + 1} 轮）记录供对照；本轮全部完成后会自动切换展示最新拍板与结论。
            </p>
          ) : null}
        </div>
      ) : null}

      {round ? (
        <>
          {/* Clean View Switcher */}
          <div className="delib-row-between delib-grok-tabs">
            <div className="delib-row" role="tablist" aria-label="四角色多体讨论视图切换">
              <button
                type="button"
                role="tab"
                className="lane-chip"
                aria-selected={tab === "synthesis"}
                aria-pressed={tab === "synthesis" ? "true" : "false"}
                onClick={() => setTab("synthesis")}
              >
                <Gavel size={14} aria-hidden="true" />
                <span>
                  {hasRoundUnresolved
                    ? `① 待你拍板与结论 (${unresolvedForks.length})`
                    : "① 拍板与综合结论"}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                className="lane-chip"
                aria-selected={tab === "debate"}
                aria-pressed={tab === "debate" ? "true" : "false"}
                onClick={() => setTab("debate")}
              >
                <MessageSquare size={14} aria-hidden="true" />
                <span>② 同伴互审辩论室 ({debateMessages.length})</span>
              </button>
              <button
                type="button"
                role="tab"
                className="lane-chip"
                aria-selected={tab === "reports"}
                aria-pressed={tab === "reports" ? "true" : "false"}
                onClick={() => setTab("reports")}
              >
                <Compass size={14} aria-hidden="true" />
                <span>③ 队长拆解与专长报告 ({(round.reports || []).length})</span>
              </button>
            </div>
            {!isViewingLatestRound && rounds.length > 1 ? (
              <div className="delib-row">
                <span className="card-note">
                  正在查看第 {currentRoundIndex + 1} 轮历史记录（只读）
                </span>
                <button
                  type="button"
                  className="lane-chip delib-chip-sm"
                  onClick={() => setSelectedRoundIdx(null)}
                >
                  切回最新第 {rounds.length} 轮操作
                </button>
              </div>
            ) : null}
          </div>

          {/* Tab 1: Human Decision Bench + Captain Synthesis */}
          {tab === "synthesis" ? (
            <div className="delib-col">
              {/* SECTION A: Interactive Human Decision Bench (TOP PRIORITY) */}
              {pendingDecisions.length ? (
                <div ref={rulingZoneRef} className="delib-grok-ruling-zone">
                  <div className="delib-row-between">
                    <div className="delib-row">
                      <UserCheck size={17} aria-hidden="true" />
                      <strong className="delib-grok-subhead">
                        {hasRoundUnresolved
                          ? `轮到你拍板：${unresolvedForks.length} 项产品取舍（AI 不替你做主）`
                          : `你的 ${decidedForks.length} 项拍板已写入 GoalSpec v${round.spec_version}`}
                      </strong>
                    </div>
                    <Badge variant={hasRoundUnresolved ? "warn" : "ok"}>
                      {hasRoundUnresolved ? "需人类裁决后方可批准" : "✓ 人类裁决已完成"}
                    </Badge>
                  </div>
                  {hasRoundUnresolved ? (
                    <p className="card-note">
                      四个 Agent 已把利弊吵透；点选你认同的方案（或填写自定义方案）后提交，队长将按你的裁决单轮快速更新 GoalSpec。
                    </p>
                  ) : null}

                  <div className="delib-col">
                    {pendingDecisions.map((fork) => {
                      const isDecided = Boolean((fork.chosen_answer || "").trim());
                      const isEditing = editingDecisionId === fork.decision_id;
                      const showPicker = (!isDecided || isEditing) && interactiveEditable;
                      const draft = getDraftFor(fork);
                      return (
                        <article
                          key={fork.decision_id}
                          className="delib-card delib-grok-fork-card"
                          data-decided={isDecided && !isEditing ? "true" : "false"}
                        >
                          <div className="delib-row-between">
                            <div className="delib-row">
                              <Badge variant={isDecided && !isEditing ? "ok" : "warn"}>
                                {fork.decision_id}
                              </Badge>
                              <strong className="delib-grok-subhead">{fork.topic}</strong>
                            </div>
                            <div className="delib-row">
                              {(fork.parties || []).map((p) => (
                                <Badge key={p} variant="muted">
                                  {ROLE_META[p as AgentRole]?.label || p}
                                </Badge>
                              ))}
                              {isDecided && !isEditing && interactiveEditable ? (
                                <button
                                  type="button"
                                  className="lane-chip delib-chip-sm"
                                  disabled={busy}
                                  onClick={() => setEditingDecisionId(fork.decision_id)}
                                >
                                  修改拍板
                                </button>
                              ) : null}
                            </div>
                          </div>

                          {fork.why_human_must_decide ? (
                            <p className="card-note">{fork.why_human_must_decide}</p>
                          ) : null}

                          {isDecided && !isEditing ? (
                            <div className="delib-grok-decided-pill">
                              <CheckCircle2 size={15} aria-hidden="true" />
                              <span>
                                <strong>你的拍板：</strong>
                                {fork.chosen_answer}
                              </span>
                            </div>
                          ) : null}

                          {showPicker ? (
                            <div className="delib-col">
                              <div className="delib-grok-opt-grid">
                                {(fork.options || []).map((opt) => {
                                  const selected =
                                    draft.optionId === opt.option_id ||
                                    (!draft.optionId && draft.answer.trim() === opt.label);
                                  return (
                                    <button
                                      key={opt.option_id}
                                      type="button"
                                      className="delib-grok-opt-btn"
                                      data-selected={selected ? "true" : "false"}
                                      disabled={busy}
                                      onClick={() =>
                                        setForkChoice(fork.decision_id, opt.option_id, opt.label)
                                      }
                                    >
                                      <div className="delib-row-between">
                                        <span className="delib-grok-opt-label">{opt.label}</span>
                                        <div className="delib-row">
                                          {opt.recommended ? (
                                            <Badge variant="live">队长推荐</Badge>
                                          ) : null}
                                          {(opt.supported_by || []).map((sup) => (
                                            <Badge key={sup} variant="muted">
                                              {ROLE_META[sup as AgentRole]?.label || sup} 支持
                                            </Badge>
                                          ))}
                                        </div>
                                      </div>
                                      {opt.summary ? (
                                        <span className="delib-grok-opt-summary">{opt.summary}</span>
                                      ) : null}
                                    </button>
                                  );
                                })}
                              </div>
                              <div className="delib-row">
                                <input
                                  type="text"
                                  className="field delib-grow"
                                  aria-label={`自定义拍板：${fork.topic}`}
                                  disabled={busy}
                                  value={draft.answer}
                                  placeholder="点选上方方案，或直接输入你的自定义拍板…"
                                  onChange={(e) =>
                                    setForkChoice(fork.decision_id, null, e.target.value)
                                  }
                                />
                                {isEditing ? (
                                  <>
                                    <Button
                                      variant="default"
                                      disabled={busy || !draft.answer.trim()}
                                      onClick={() => submitHumanRulings([fork])}
                                    >
                                      保存改判
                                    </Button>
                                    <Button
                                      variant="outline"
                                      disabled={busy}
                                      onClick={() => setEditingDecisionId(null)}
                                    >
                                      取消
                                    </Button>
                                  </>
                                ) : null}
                              </div>
                            </div>
                          ) : null}
                        </article>
                      );
                    })}
                  </div>

                  {unansweredForks.length > 0 && interactiveEditable ? (
                    <div className="delib-row-between delib-grok-ruling-footer">
                      <span className="card-note">
                        已就绪 {readyDraftCount} / {unansweredForks.length} 项（默认预选队长推荐，可自由切换或改写）
                      </span>
                      <Button
                        variant="default"
                        disabled={busy || readyDraftCount === 0}
                        onClick={() => submitHumanRulings(unansweredForks)}
                      >
                        <Gavel size={15} aria-hidden="true" />
                        <span>
                          {busy
                            ? "正在按你的拍板更新 GoalSpec…"
                            : `提交我的拍板（${readyDraftCount}/${unansweredForks.length}），更新 GoalSpec`}
                        </span>
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {round.user_followup ? (
                <div className="delib-card delib-grok-followup-banner">
                  <strong className="delib-grok-subhead">本轮人工追问指令</strong>
                  <p className="delib-grok-prose">{round.user_followup}</p>
                </div>
              ) : null}

              {/* SECTION B: Captain Unified Synthesis */}
              <div className="delib-card delib-attributed delib-role-product">
                <div className="delib-row-between">
                  <strong className="delib-grok-subhead">
                    <Scale size={15} aria-hidden="true" /> 总控队长综合结论（GoalSpec v{round.spec_version}）
                  </strong>
                  {spec ? (
                    <span className="delib-mono">
                      {(spec.requirements || []).length} 条需求 · {(spec.constraints || []).length} 条约束 ·{" "}
                      {(spec.out_of_scope || []).length} 项范围外
                    </span>
                  ) : null}
                </div>
                <p className="delib-grok-prose">{round.executive_summary}</p>
                {(round.adopted_insights || []).length ? (
                  <div className="delib-col-xs">
                    <span className="delib-grok-kicker">三专长关键采纳</span>
                    <ul className="delib-grok-list">
                      {(round.adopted_insights || []).map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>

              {/* SECTION C: AI Auto-Converged Invariants with 1-Click Human Veto */}
              {(round.resolved_conflicts || []).length ? (
                <div className="delib-col">
                  <span className="delib-grok-kicker">
                    AI 自动收敛的客观底线（{(round.resolved_conflicts || []).length} 项 · 如不认同可随时一键改判）
                  </span>
                  <div className="delib-grid">
                    {(round.resolved_conflicts || []).map((cf) => {
                      const isOverriding = overrideTargetId === cf.conflict_id;
                      return (
                        <article key={cf.conflict_id} className="delib-card">
                          <div className="delib-row-between">
                            <div className="delib-row">
                              <strong className="delib-grok-subhead">{cf.topic}</strong>
                              {cf.overridden_by_human ? (
                                <Badge variant="ok">✓ 人工改判</Badge>
                              ) : null}
                            </div>
                            <div className="delib-row">
                              {(cf.parties || []).map((p) => (
                                <Badge key={p} variant="muted">
                                  {ROLE_META[p as AgentRole]?.label || p}
                                </Badge>
                              ))}
                              {interactiveEditable && !isOverriding ? (
                                <button
                                  type="button"
                                  className="lane-chip delib-chip-sm"
                                  disabled={busy}
                                  onClick={() => {
                                    setOverrideTargetId(cf.conflict_id);
                                    setOverrideText("");
                                  }}
                                >
                                  <RotateCcw size={12} aria-hidden="true" />
                                  <span>改判</span>
                                </button>
                              ) : null}
                            </div>
                          </div>
                          <p className="delib-grok-prose">
                            <strong>裁决：</strong>
                            {cf.resolution}
                          </p>
                          {cf.rationale ? <p className="card-note">依据：{cf.rationale}</p> : null}
                          {isOverriding ? (
                            <div className="delib-row">
                              <input
                                type="text"
                                className="field delib-grow"
                                aria-label={`改判意见：${cf.topic}`}
                                disabled={busy}
                                value={overrideText}
                                placeholder={`输入你对「${cf.topic}」的改判意见…`}
                                onChange={(e) => setOverrideText(e.target.value)}
                              />
                              <Button
                                variant="default"
                                disabled={busy || !overrideText.trim()}
                                onClick={() => submitConflictOverride(cf)}
                              >
                                确认改判
                              </Button>
                              <Button
                                variant="outline"
                                disabled={busy}
                                onClick={() => {
                                  setOverrideTargetId(null);
                                  setOverrideText("");
                                }}
                              >
                                取消
                              </Button>
                            </div>
                          ) : null}
                        </article>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Tab 2: Peer-Review Debate Room (Crystal-Clear Who → Whom Attribution) */}
          {tab === "debate" ? (
            <div className="delib-col">
              <div className="delib-row-between">
                <div className="delib-row">
                  {(["all", "researcher", "logician", "contrarian"] as const).map((key) => (
                    <button
                      key={key}
                      type="button"
                      className="lane-chip delib-chip-sm"
                      aria-pressed={debateFilter === key ? "true" : "false"}
                      onClick={() => setDebateFilter(key)}
                    >
                      {key === "all" ? `全部交锋 (${debateMessages.length})` : ROLE_META[key].label}
                    </button>
                  ))}
                </div>
                <span className="card-note">
                  格式说明：发言方 ──▶ 被回应方（查看谁在质疑/细化谁的报告）
                </span>
              </div>
              {filteredDebate.length ? (
                <div className="delib-col">
                  {filteredDebate.map((msg) => {
                    const fromRole = msg.from_role as AgentRole;
                    const fromMeta = ROLE_META[fromRole];
                    const toRole = msg.to_role === "all" ? null : (msg.to_role as SpecialistRole);
                    const toLabel = toRole ? ROLE_META[toRole]?.label || toRole : "全体专长";
                    const targetHeadline = toRole ? reportByRole[toRole]?.headline : null;
                    const stanceMeta = STANCE_META[msg.stance] || {
                      label: msg.stance,
                      actionVerb: "回应对方观点",
                      variant: "muted" as const,
                    };
                    return (
                      <article
                        key={msg.message_id}
                        className={`delib-card delib-attributed ${fromMeta?.borderCls || ""}`}
                      >
                        {/* Crystal-Clear Directional Debate Header */}
                        <div className="delib-row-between">
                          <div className="delib-grok-debate-route">
                            <span className="delib-grok-actor-pill">
                              <RoleIcon role={fromRole} />
                              <span>{fromMeta?.label || msg.from_role} Agent</span>
                            </span>
                            <span className="delib-grok-route-arrow">
                              <ArrowRight size={14} aria-hidden="true" />
                              <span>{stanceMeta.actionVerb}</span>
                              <ArrowRight size={14} aria-hidden="true" />
                            </span>
                            <span className="delib-grok-target-pill">
                              {toRole ? <RoleIcon role={toRole} /> : null}
                              <span>{toLabel}{toRole ? " Agent" : ""}</span>
                            </span>
                            <Badge variant={stanceMeta.variant}>{stanceMeta.label}</Badge>
                          </div>
                          {interactiveEditable ? (
                            <button
                              type="button"
                              className="lane-chip delib-chip-sm"
                              disabled={busy}
                              onClick={() => jumpIntoDebate(msg)}
                            >
                              人类介入此辩论
                            </button>
                          ) : null}
                        </div>

                        {/* Context Quote: Which peer report is being challenged */}
                        {targetHeadline ? (
                          <div className="delib-grok-quote-ref">
                            <span>回应 {toLabel} 的报告主旨：</span>
                            <span>「{targetHeadline}」</span>
                          </div>
                        ) : null}

                        <strong className="delib-grok-claim">{msg.claim}</strong>
                        <p className="delib-grok-prose">{msg.reasoning}</p>
                        {msg.suggested_resolution ? (
                          <div className="delib-grok-resolution">
                            <strong>{fromMeta?.label || msg.from_role} 建议解法：</strong>
                            <span>{msg.suggested_resolution}</span>
                          </div>
                        ) : null}
                      </article>
                    );
                  })}
                </div>
              ) : (
                <p className="card-note">该筛选条件下暂无互审消息。</p>
              )}
            </div>
          ) : null}

          {/* Tab 3: Captain Decomposition + Paginated Single-Specialist Report */}
          {tab === "reports" ? (
            <div className="delib-col">
              <div className="delib-card">
                <strong className="delib-grok-subhead">Step 1 · 总控队长问题拆解</strong>
                <p className="delib-grok-prose">{round.plan.problem_framing}</p>
                {(round.plan.key_tensions || []).length ? (
                  <div className="delib-row">
                    {(round.plan.key_tensions || []).map((tension, idx) => (
                      <Badge key={idx} variant="warn">
                        关键张力：{tension}
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="delib-row">
                {(["researcher", "logician", "contrarian"] as SpecialistRole[]).map((role) => (
                  <button
                    key={role}
                    type="button"
                    className="lane-chip"
                    aria-pressed={activeReportRole === role ? "true" : "false"}
                    onClick={() => setActiveReportRole(role)}
                  >
                    <RoleIcon role={role} />
                    <span>{ROLE_META[role].label}</span>
                  </button>
                ))}
              </div>

              {activeReport ? (
                <article
                  className={`delib-card delib-attributed ${ROLE_META[activeReportRole].borderCls}`}
                >
                  <strong className="delib-grok-subhead">
                    {ROLE_META[activeReportRole].label} · {activeReport.headline}
                  </strong>
                  {(activeReport.findings || []).length ? (
                    <div className="delib-col">
                      {(activeReport.findings || []).map((f) => (
                        <div key={f.finding_id} className="delib-grok-finding">
                          <strong>{f.title}</strong>
                          <p className="delib-grok-prose">{f.detail}</p>
                          {(f.evidence_refs || []).length ? (
                            <span className="delib-mono">
                              证据：{(f.evidence_refs || []).join(" · ")}
                            </span>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {(activeReport.proposed_requirements || []).length ? (
                    <div className="delib-col-xs">
                      <span className="delib-grok-kicker">核心需求建议</span>
                      <ul className="delib-grok-list">
                        {(activeReport.proposed_requirements || []).map((req, idx) => (
                          <li key={idx}>{req}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {(activeReport.blind_spots_flagged || []).length ? (
                    <div className="delib-col-xs">
                      <span className="delib-grok-kicker">暴露的盲区与风险</span>
                      <ul className="delib-grok-list">
                        {(activeReport.blind_spots_flagged || []).map((bs, idx) => (
                          <li key={idx}>{bs}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </article>
              ) : (
                <p className="card-note">该专长角色本轮暂无独立报告。</p>
              )}
            </div>
          ) : null}

          {/* Bottom Open-Ended Follow-Up Bar + Mirrored Next-Step CTA */}
          {!specApproved && !hasStage2 ? (
            <div className="delib-grok-followup-bar">
              <textarea
                ref={followupRef}
                className="field delib-grow"
                aria-label="发起新一轮四角色讨论追问"
                rows={2}
                value={followup}
                disabled={busy || isRunning}
                placeholder="想提出全新想法、追问新场景或介入上方某条辩论？输入后发起新一轮 4-Agent 深度重议…"
                onChange={(e) => setFollowup(e.target.value)}
              />
              <Button
                variant="outline"
                disabled={busy || isRunning || !followup.trim()}
                onClick={() => {
                  const text = followup.trim();
                  if (!text) return;
                  setSubmittingFollowup(text);
                  setTab("synthesis");
                  setTimeout(() => {
                    liveBoxRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
                  }, 50);
                  void runAction(async () => {
                    try {
                      const ok = await workbench.askAndRepair("align_deliberation", null, text);
                      if (ok) {
                        setFollowup("");
                        setSelectedRoundIdx(null);
                        setTab("synthesis");
                      }
                    } finally {
                      setSubmittingFollowup(null);
                    }
                  });
                }}
              >
                {submittingFollowup ? (
                  <Loader2 size={14} aria-hidden="true" />
                ) : (
                  <Send size={14} aria-hidden="true" />
                )}
                <span>
                  {submittingFollowup
                    ? `第 ${rounds.length + 1} 轮讨论进行中…`
                    : "发起新一轮 4-Agent 重议"}
                </span>
              </Button>
              {canApprove ? (
                <Button
                  variant="default"
                  disabled={busy}
                  onClick={() => void runAction(() => workbench.approve("approve_spec"))}
                >
                  <CheckCircle2 size={15} aria-hidden="true" />
                  <span>批准 GoalSpec 进入 Stage 2</span>
                </Button>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

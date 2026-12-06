import { useState } from "react";

import type {
  AmbiguityItem,
  CritiqueNote,
  DeliberationChallengeView,
  DeliberationChoice,
  DeliberationOptionView,
  DeliberationStage1View,
  DeliberationStage2View,
  DeliberationStageKind,
  DissentDisposition,
} from "../api/types";
import { useT } from "../i18n";
import type { Workbench, WorkbenchState } from "../state/workbench";
import { Badge, Notice } from "./ui";

const PERSPECTIVE_LABELS: Record<string, string> = {
  product: "产品视角",
  engineering: "工程视角",
  qa: "QA 视角",
};

const AXIS_LABELS: Record<string, string> = {
  minimal_diff: "最小改动 (minimal_diff)",
  clean_seam: "清晰边界 (clean_seam)",
  failure_first: "故障优先 (failure_first)",
  custom: "自定义约束 (custom)",
};

const DISPOSITION_LABELS: Record<DissentDisposition, string> = {
  adopt: "已采纳并要求修复",
  accept_risk: "已带风险放行",
  defer_out_of_scope: "已移出本期范围",
};

function normalizeQuestion(text: string): string {
  return text.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
}

function matchChoiceAmbiguity(
  choice: DeliberationChoice,
  ambiguities: AmbiguityItem[],
): AmbiguityItem | undefined {
  const targetQ = normalizeQuestion(choice.question);
  if (targetQ) {
    const byQuestion = ambiguities.find((amb) => normalizeQuestion(amb.question) === targetQ);
    if (byQuestion) return byQuestion;
  }
  return ambiguities.find(
    (amb) =>
      amb.id === choice.choice_id &&
      (!amb.question || !targetQ || normalizeQuestion(amb.question) === targetQ),
  );
}

/** Compact single-row controls; reason/repair inputs expand only when requested. */
function CompactItemActions({
  resolved,
  disposition,
  resolutionNote,
  repairLabel,
  repairPlaceholder,
  disabled,
  onDispose,
  onRepair,
}: {
  resolved: boolean;
  disposition?: DissentDisposition | null;
  resolutionNote?: string | null;
  repairLabel: string;
  repairPlaceholder: string;
  disabled: boolean;
  onDispose: (disposition: DissentDisposition, reason: string) => Promise<void>;
  onRepair: (message: string) => Promise<void>;
}) {
  const t = useT();
  const [mode, setMode] = useState<"none" | "reason" | "repair">("none");
  const [reason, setReason] = useState("");
  const [repairMsg, setRepairMsg] = useState("");

  const submitRepair = async () => {
    const cleaned = repairMsg.trim();
    if (!cleaned) return;
    await onRepair(cleaned);
    setRepairMsg("");
    setMode("none");
  };

  return (
    <div className="delib-item-actions">
      <div className="delib-action-row">
        {resolved ? (
          <div className="delib-resolved-row">
            <Badge variant="ok">
              {disposition ? t(DISPOSITION_LABELS[disposition]) : t("已处置")}
            </Badge>
            {resolutionNote ? <span className="card-note">{resolutionNote}</span> : null}
          </div>
        ) : (
          <div className="delib-dispose-actions">
            <button
              type="button"
              className="btn btn-primary delib-btn-compact"
              title={t("认可这条质疑，要求下一阶段设计（GoalSpec / DesignSpec）按此修补")}
              disabled={disabled}
              onClick={() => void onDispose("adopt", reason)}
            >
              {t("采纳并修复")}
            </button>
            <button
              type="button"
              className="btn delib-btn-compact"
              title={t("确认已知该风险并带风险放行，不阻塞后续推进")}
              disabled={disabled}
              onClick={() => void onDispose("accept_risk", reason)}
            >
              {t("已知风险放行")}
            </button>
            <button
              type="button"
              className="btn delib-btn-compact"
              title={t("明确该事项不属于本期需求，后续设计与验收不纳入实现")}
              disabled={disabled}
              onClick={() => void onDispose("defer_out_of_scope", reason)}
            >
              {t("移出本期范围")}
            </button>
            <button
              type="button"
              className="btn btn-quiet delib-btn-compact"
              disabled={disabled}
              onClick={() => setMode((m) => (m === "reason" ? "none" : "reason"))}
            >
              {t("备注理由")}
            </button>
          </div>
        )}
        <button
          type="button"
          className="btn btn-quiet delib-btn-compact delib-repair-trigger"
          disabled={disabled}
          onClick={() => setMode((m) => (m === "repair" ? "none" : "repair"))}
        >
          {mode === "repair" ? t("收起") : repairLabel}
        </button>
      </div>

      {mode === "reason" && !resolved ? (
        <input
          type="text"
          className="field"
          value={reason}
          disabled={disabled}
          placeholder={t("可选：填写理由后再点上方处置按钮…")}
          onChange={(e) => setReason(e.target.value)}
        />
      ) : null}

      {mode === "repair" ? (
        <div className="delib-repair-form">
          <div className="delib-inline-row">
            <input
              type="text"
              className="field"
              value={repairMsg}
              disabled={disabled}
              placeholder={repairPlaceholder}
              onChange={(e) => setRepairMsg(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-primary delib-btn-compact"
              disabled={disabled || !repairMsg.trim()}
              onClick={() => void submitRepair()}
            >
              {t("提交修订")}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Stage1ChoiceCard({
  choice,
  ambiguity,
  disabled,
  onConfirm,
}: {
  choice: DeliberationChoice;
  ambiguity?: AmbiguityItem;
  disabled: boolean;
  onConfirm: (answer: string) => Promise<void>;
}) {
  const t = useT();
  const chipOptions = (choice.options || []).length ? choice.options || [] : ambiguity?.options || [];
  const [value, setValue] = useState(ambiguity?.answer || choice.recommended_default || "");
  const answered = Boolean(ambiguity?.answer?.trim());

  return (
    <article className="delib-item delib-card-compact" data-choice-id={choice.choice_id}>
      <div className="delib-item-head">
        <Badge variant={answered ? "ok" : choice.blocking ? "warn" : "muted"}>
          {choice.choice_id}
        </Badge>
        <strong className="delib-card-title">{choice.question}</strong>
        {answered && ambiguity?.answer ? (
          <Badge variant="ok">{t("✓ 已选定：{answer}", { answer: ambiguity.answer })}</Badge>
        ) : null}
      </div>
      {choice.why_it_matters ? (
        <p className="card-note delib-clamp-2" title={choice.why_it_matters}>
          {choice.why_it_matters}
        </p>
      ) : null}
      <div className="delib-choice-controls">
        {chipOptions.length ? (
          <div className="clarify-options">
            {chipOptions.map((opt) => (
              <button
                type="button"
                className="lane-chip clarify-chip"
                key={opt}
                disabled={disabled}
                aria-pressed={value.trim() === opt ? "true" : "false"}
                onClick={() => setValue(opt)}
              >
                {opt}
              </button>
            ))}
          </div>
        ) : null}
        <div className="delib-inline-row">
          <input
            type="text"
            className="field"
            value={value}
            disabled={disabled}
            placeholder={t("点选上方方案或输入自定义选择…")}
            onChange={(e) => setValue(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-primary delib-btn-compact"
            disabled={disabled || !value.trim()}
            onClick={() => void onConfirm(value.trim())}
          >
            {answered ? t("更新选择") : t("确认选择")}
          </button>
        </div>
      </div>
    </article>
  );
}

function Stage1Section({
  stage1,
  openAmbiguities,
  hasStage2,
  busy,
  runAction,
  workbench,
}: {
  stage1: DeliberationStage1View;
  openAmbiguities: AmbiguityItem[];
  hasStage2: boolean;
  busy: boolean;
  runAction: (fn: () => Promise<void>) => Promise<void>;
  workbench: Workbench;
}) {
  const t = useT();
  const notes: CritiqueNote[] = stage1.merged_notes || [];
  const choices = stage1.choices || [];
  const conflicts = stage1.code_conflicts || [];
  const unresolvedCount = (stage1.unresolved_blocking_ids || []).length;

  const [tab, setTab] = useState<"choices" | "notes" | "conflicts">(
    choices.length ? "choices" : "notes",
  );
  const [choiceFilter, setChoiceFilter] = useState<"all" | "pending" | "answered">("all");
  const [noteFilter, setNoteFilter] = useState<string>("blocking");

  const answeredCount = choices.filter((ch) =>
    Boolean(matchChoiceAmbiguity(ch, openAmbiguities)?.answer?.trim()),
  ).length;

  const filteredChoices = choices.filter((ch) => {
    const answered = Boolean(matchChoiceAmbiguity(ch, openAmbiguities)?.answer?.trim());
    if (choiceFilter === "pending") return !answered;
    if (choiceFilter === "answered") return answered;
    return true;
  });

  const hasBlockingNotes = notes.some((n) => n.severity === "blocking");
  const activeNoteFilter =
    noteFilter === "blocking" && !hasBlockingNotes ? "all" : noteFilter;

  const filteredNotes = notes.filter((n) => {
    if (activeNoteFilter === "all") return true;
    if (activeNoteFilter === "blocking") return n.severity === "blocking";
    return n.perspective === activeNoteFilter;
  });

  const body = (
    <div className="delib-stage-body">
      <div className="delib-tab-bar" role="tablist" aria-label={t("Stage 1 分区")}>
        {choices.length ? (
          <button
            type="button"
            role="tab"
            aria-selected={tab === "choices"}
            className="lane-chip"
            aria-pressed={tab === "choices"}
            onClick={() => setTab("choices")}
          >
            {t("待拍板选择题 ({done}/{total})", { done: answeredCount, total: choices.length })}
          </button>
        ) : null}
        <button
          type="button"
          role="tab"
          aria-selected={tab === "notes"}
          className="lane-chip"
          aria-pressed={tab === "notes"}
          onClick={() => setTab("notes")}
        >
          {t("三视角评审意见 ({count})", { count: notes.length })}
        </button>
        {conflicts.length ? (
          <button
            type="button"
            role="tab"
            aria-selected={tab === "conflicts"}
            className="lane-chip"
            aria-pressed={tab === "conflicts"}
            onClick={() => setTab("conflicts")}
          >
            {t("代码冲突 ({count})", { count: conflicts.length })}
          </button>
        ) : null}
      </div>

      {tab === "choices" && choices.length ? (
        <div className="delib-block">
          <div className="delib-filter-row">
            {(
              [
                ["all", t("全部 ({count})", { count: choices.length })],
                ["pending", t("待选定 ({count})", { count: choices.length - answeredCount })],
                ["answered", t("已选定 ({count})", { count: answeredCount })],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className="lane-chip delib-chip-sm"
                aria-pressed={choiceFilter === key}
                onClick={() => setChoiceFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="delib-grid">
            {filteredChoices.map((ch, idx) => {
              const matchedAmb = matchChoiceAmbiguity(ch, openAmbiguities);
              return (
                <Stage1ChoiceCard
                  key={`${ch.choice_id}-${idx}`}
                  choice={ch}
                  ambiguity={matchedAmb}
                  disabled={busy}
                  onConfirm={(answer) =>
                    runAction(() =>
                      matchedAmb
                        ? workbench.submitClarify({ [matchedAmb.id]: answer }, "")
                        : workbench.submitClarify({}, `${ch.question}：${answer}`),
                    )
                  }
                />
              );
            })}
          </div>
        </div>
      ) : null}

      {tab === "notes" ? (
        notes.length ? (
          <div className="delib-block">
            <div className="delib-filter-row">
              {[
                ["blocking", t("仅看阻断 ({count})", { count: notes.filter((n) => n.severity === "blocking").length })],
                ["all", t("全部 ({count})", { count: notes.length })],
                ["product", t("产品视角")],
                ["engineering", t("工程视角")],
                ["qa", t("QA 视角")],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className="lane-chip delib-chip-sm"
                  aria-pressed={activeNoteFilter === key}
                  onClick={() => setNoteFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="delib-grid">
              {filteredNotes.map((note) => (
                <article className="delib-item delib-card-compact" key={note.id} data-note-id={note.id}>
                  <div className="delib-item-head">
                    <Badge variant={note.severity === "blocking" ? "bad" : "warn"}>
                      {note.severity === "blocking" ? t("阻断") : t("提示")}
                    </Badge>
                    <Badge variant="muted">
                      {t(PERSPECTIVE_LABELS[note.perspective] || note.perspective)}
                    </Badge>
                    <span className="delib-mono">{note.id}</span>
                  </div>
                  <p className="delib-body">{note.summary}</p>
                  {(note.evidence_refs || []).length ? (
                    <p className="delib-mono">{(note.evidence_refs || []).join(" · ")}</p>
                  ) : null}
                  <CompactItemActions
                    resolved={note.resolved}
                    resolutionNote={note.resolution_note}
                    repairLabel={t("追问修订")}
                    repairPlaceholder={t("输入要融合到 GoalSpec 的补充约束…")}
                    disabled={busy}
                    onDispose={(disposition, reason) =>
                      runAction(() =>
                        workbench.disposeDissent([{ note_id: note.id, disposition, reason }]),
                      )
                    }
                    onRepair={(message) =>
                      runAction(() =>
                        workbench.askAndRepair("align_deliberation", note.id, message),
                      )
                    }
                  />
                </article>
              ))}
            </div>
          </div>
        ) : (
          <p className="card-note">{t("三视角评审未提出额外异议或代码冲突。")}</p>
        )
      ) : null}

      {tab === "conflicts" && conflicts.length ? (
        <div className="delib-grid">
          {conflicts.map((cf) => (
            <article className="delib-item delib-card-compact" key={cf.conflict_id}>
              <div className="delib-item-head">
                <Badge variant={cf.blocking ? "bad" : "warn"}>{cf.conflict_id}</Badge>
                <span>{cf.summary}</span>
              </div>
              {cf.evidence_refs.length ? (
                <p className="delib-mono">{cf.evidence_refs.join(" · ")}</p>
              ) : null}
            </article>
          ))}
        </div>
      ) : null}
    </div>
  );

  if (hasStage2) {
    return (
      <details className="delib-details" id="delib-stage1">
        <summary>
          {t("Stage 1 · 需求三视角评审已完成（选择题 {choices} · 意见 {notes}）· 点击展开回顾", {
            choices: choices.length,
            notes: notes.length,
          })}
        </summary>
        {body}
      </details>
    );
  }

  return (
    <section className="delib-stage" id="delib-stage1" aria-label={t("Stage 1 · 需求多维评审")}>
      <header className="card-head">
        <div className="delib-head-title">
          <h3 className="card-title">{t("Stage 1 · 需求三视角评审")}</h3>
          <span className="card-note">
            {t("产品 / 工程 / QA 冷启动只读评审 · 去重 {count} 项", {
              count: stage1.suppressed_duplicates || 0,
            })}
          </span>
        </div>
        <div className="stage-pills">
          <Badge variant={unresolvedCount ? "warn" : "ok"}>
            {unresolvedCount
              ? t("⚠ {count} 项阻断异议待处置", { count: unresolvedCount })
              : t("✓ Stage 1 无未决阻断项")}
          </Badge>
        </div>
      </header>
      {body}
    </section>
  );
}

function Stage2OptionCard({
  option,
  selected,
  canSelect,
  disabled,
  onSelect,
  onRepair,
}: {
  option: DeliberationOptionView;
  selected: boolean;
  canSelect: boolean;
  disabled: boolean;
  onSelect: () => void;
  onRepair: (message: string) => Promise<void>;
}) {
  const t = useT();
  const [repairOpen, setRepairOpen] = useState(false);
  const [repairMsg, setRepairMsg] = useState("");
  const latestRev = (option.revisions || [])[option.revisions?.length ? option.revisions.length - 1 : 0];

  const submitRepair = async () => {
    const cleaned = repairMsg.trim();
    if (!cleaned) return;
    await onRepair(cleaned);
    setRepairMsg("");
    setRepairOpen(false);
  };

  return (
    <article
      className="delib-option-card"
      data-option-id={option.option_id}
      data-selected={selected ? "true" : "false"}
      data-invalidated={option.invalidated ? "true" : "false"}
    >
      <div className="delib-item-head">
        <Badge variant={selected ? "ok" : option.invalidated ? "bad" : "live"}>
          {option.option_id}
        </Badge>
        <Badge variant="muted">{t(AXIS_LABELS[option.constraint_axis] || option.constraint_axis)}</Badge>
        <Badge variant="muted">{`v${option.revision_index}`}</Badge>
        <Badge variant={option.estimated_blast_radius === "large" ? "warn" : "muted"}>
          {t("影响面：{radius}", { radius: option.estimated_blast_radius })}
        </Badge>
      </div>
      <p className="delib-body delib-scroll-cap">{option.summary}</p>
      {option.near_duplicate_warning ? (
        <Notice level="warn">{option.near_duplicate_warning}</Notice>
      ) : null}
      {option.invalidated ? (
        <Notice level="bad">
          {t("已被证伪：")}
          {option.invalidated_reason || t("代码事实冲突")}
        </Notice>
      ) : null}
      <dl className="delib-kv">
        <dt>{t("目标路径")}</dt>
        <dd className="delib-mono">{option.target_paths.join(" · ") || t("（无）")}</dd>
      </dl>
      {latestRev?.responses?.length ||
      (option.assumptions || []).length ||
      (option.key_seams || []).length ||
      (option.tradeoffs || []).length ? (
        <details className="delib-details">
          <summary>
            {t("接缝、假设、代价与 R3 回应（{count}）", {
              count:
                (option.key_seams || []).length +
                (option.assumptions || []).length +
                (option.tradeoffs || []).length +
                (latestRev?.responses?.length || 0),
            })}
          </summary>
          <dl className="delib-kv delib-kv-spaced">
            {(option.key_seams || []).length ? (
              <>
                <dt>{t("关键接缝")}</dt>
                <dd className="delib-mono">{(option.key_seams || []).join(" · ")}</dd>
              </>
            ) : null}
            {(option.assumptions || []).length ? (
              <>
                <dt>{t("核心假设")}</dt>
                <dd>{(option.assumptions || []).join("；")}</dd>
              </>
            ) : null}
            {(option.tradeoffs || []).length ? (
              <>
                <dt>{t("已知代价")}</dt>
                <dd>{(option.tradeoffs || []).join("；")}</dd>
              </>
            ) : null}
          </dl>
          {latestRev?.responses?.length ? (
            <ul className="delib-sublist">
              {latestRev.responses.map((resp) => (
                <li key={resp.challenge_id}>
                  <span className="delib-mono">{resp.challenge_id}</span>{" "}
                  <Badge variant={resp.decision === "revised" ? "ok" : "warn"}>
                    {resp.decision === "revised" ? t("已结构修正") : t("认领代价")}
                  </Badge>{" "}
                  <span>{resp.diff_summary || resp.claimed_tradeoff || ""}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </details>
      ) : null}
      <div className="delib-item-actions">
        <div className="delib-action-row">
          {canSelect && !option.invalidated ? (
            <button
              type="button"
              className={selected ? "btn btn-primary delib-btn-compact" : "btn delib-btn-compact"}
              disabled={disabled}
              onClick={onSelect}
            >
              {selected ? t("✓ 已选中为主路线") : t("选择为主路线")}
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-quiet delib-btn-compact"
            disabled={disabled}
            onClick={() => setRepairOpen((v) => !v)}
          >
            {repairOpen ? t("收起") : t("追问/微调")}
          </button>
        </div>
        {repairOpen ? (
          <div className="delib-inline-row">
            <input
              type="text"
              className="field"
              value={repairMsg}
              disabled={disabled}
              placeholder={t("例如：禁止新增第三方依赖，或调整目标模块边界…")}
              onChange={(e) => setRepairMsg(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-primary delib-btn-compact"
              disabled={disabled || !repairMsg.trim()}
              onClick={() => void submitRepair()}
            >
              {t("提交修订")}
            </button>
          </div>
        ) : null}
      </div>
    </article>
  );
}

function Stage2ChallengeRow({
  challenge,
  disabled,
  onDispose,
  onRepair,
}: {
  challenge: DeliberationChallengeView;
  disabled: boolean;
  onDispose: (disposition: DissentDisposition, reason: string) => Promise<void>;
  onRepair: (message: string) => Promise<void>;
}) {
  const t = useT();
  return (
    <article className="delib-item delib-card-compact" data-challenge-id={challenge.challenge_id}>
      <div className="delib-item-head">
        <Badge variant={challenge.severity === "blocking" ? "bad" : "warn"}>
          {challenge.severity === "blocking" ? t("阻断") : t("风险提示")}
        </Badge>
        <span className="delib-mono">{challenge.challenge_id}</span>
        <Badge variant="muted">{`→ ${challenge.target_option_id}`}</Badge>
        <Badge variant={challenge.fact_verified ? "live" : "muted"}>
          {challenge.kind === "fact_verification" ? t("事实核验") : t("风险评估")}
        </Badge>
      </div>
      <p className="delib-body">{challenge.summary}</p>
      {(challenge.evidence_refs || []).length ? (
        <p className="delib-mono">{(challenge.evidence_refs || []).join(" · ")}</p>
      ) : null}
      <CompactItemActions
        resolved={challenge.resolved}
        disposition={challenge.disposition}
        resolutionNote={challenge.resolution_note}
        repairLabel={t("局部修补")}
        repairPlaceholder={t("说明如何围绕这条质疑修正对应路线…")}
        disabled={disabled}
        onDispose={onDispose}
        onRepair={onRepair}
      />
    </article>
  );
}

function Stage2Section({
  stage2,
  pausedNode,
  busy,
  runAction,
  workbench,
}: {
  stage2: DeliberationStage2View;
  pausedNode: string | null;
  busy: boolean;
  runAction: (fn: () => Promise<void>) => Promise<void>;
  workbench: Workbench;
}) {
  const t = useT();
  const options = stage2.options || [];
  const challenges = stage2.challenges || [];
  const divergences = stage2.divergences || [];
  const interjections = stage2.interjections || [];
  const unresolvedIds = stage2.unresolved_blocking_ids || [];
  const decision = stage2.decision;

  const firstValidId = options.find((opt) => !opt.invalidated)?.option_id || options[0]?.option_id || "";
  const [selectedId, setSelectedId] = useState<string>(decision?.selected_option_id || firstValidId);
  const [absorbedText, setAbsorbedText] = useState("");
  const [instructions, setInstructions] = useState("");
  const [newConstraint, setNewConstraint] = useState("");
  const [tab, setTab] = useState<"routes" | "challenges" | "facts">(
    unresolvedIds.length ? "challenges" : "routes",
  );
  const [chFilter, setChFilter] = useState<string>(unresolvedIds.length ? "blocking" : "all");

  const activeSelection =
    options.some((opt) => opt.option_id === selectedId && !opt.invalidated)
      ? selectedId
      : firstValidId;
  const canDecide = !decision || pausedNode === "gate_direction";

  const filteredChallenges = challenges.filter((ch) => {
    if (chFilter === "all") return true;
    if (chFilter === "blocking") return ch.severity === "blocking";
    return ch.target_option_id === chFilter;
  });

  const handleAddOption = async () => {
    const text = newConstraint.trim();
    if (!text) return;
    await runAction(() => workbench.addDeliberationOption(text));
    setNewConstraint("");
  };

  const handleSelectDirection = async () => {
    if (!activeSelection) return;
    const absorbed = absorbedText
      .split(/[\n,，]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    await runAction(() => workbench.selectDirection(activeSelection, absorbed, instructions));
  };

  const askDesignSpecRepair = async (
    stage: DeliberationStageKind,
    targetId: string | null,
    msg: string,
  ) => {
    await runAction(() => workbench.askAndRepair(stage, targetId, msg));
  };

  return (
    <section className="delib-stage" id="delib-stage2" aria-label={t("Stage 2 · 架构路线多体推演")}>
      <header className="card-head">
        <div className="delib-head-title">
          <h3 className="card-title">{t("Stage 2 · 架构路线多体推演 (R0–R3)")}</h3>
          <span className="card-note">
            {t("{options} 条候选路线 · {challenges} 条质疑 · {divergences} 项真分歧", {
              options: options.length,
              challenges: challenges.length,
              divergences: divergences.length,
            })}
          </span>
        </div>
        <div className="stage-pills">
          {decision ? (
            <Badge variant="ok">
              {t("✓ 已选定 {id} ({ref})", {
                id: decision.selected_option_id,
                ref: decision.decision_id,
              })}
            </Badge>
          ) : (
            <Badge variant={unresolvedIds.length ? "warn" : "live"}>
              {unresolvedIds.length
                ? t("⚠ {count} 项阻断质疑未处置", { count: unresolvedIds.length })
                : t("◷ 待选定主路线")}
            </Badge>
          )}
        </div>
      </header>

      <div className="delib-tab-bar" role="tablist" aria-label={t("Stage 2 分区")}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "routes"}
          className="lane-chip"
          aria-pressed={tab === "routes"}
          onClick={() => setTab("routes")}
        >
          {t("候选路线对照 ({count})", { count: options.length })}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "challenges"}
          className="lane-chip"
          aria-pressed={tab === "challenges"}
          onClick={() => setTab("challenges")}
        >
          {t("对抗质疑与分歧 ({ch} / {div})", {
            ch: challenges.length,
            div: divergences.length,
          })}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "facts"}
          className="lane-chip"
          aria-pressed={tab === "facts"}
          onClick={() => setTab("facts")}
        >
          {t("R0 代码底座 & 记录")}
        </button>
      </div>

      {tab === "routes" ? (
        <div className="delib-block">
          <div className="delib-options-grid">
            {options.map((opt) => (
              <Stage2OptionCard
                key={opt.option_id}
                option={opt}
                selected={
                  decision
                    ? decision.selected_option_id === opt.option_id
                    : activeSelection === opt.option_id
                }
                canSelect={canDecide}
                disabled={busy}
                onSelect={() => setSelectedId(opt.option_id)}
                onRepair={(msg) => askDesignSpecRepair("design_deliberation", opt.option_id, msg)}
              />
            ))}
          </div>

          {canDecide ? (
            <div className="delib-decision-panel" id="delib-decision-panel">
              <div className="delib-decision-grid">
                <div className="delib-add-option">
                  <h4 className="delib-subhead">{t("追加新约束候选路线 (add_option)")}</h4>
                  <div className="delib-inline-row">
                    <input
                      type="text"
                      className="field"
                      value={newConstraint}
                      disabled={busy}
                      placeholder={t("输入新架构约束，例如：零外部框架依赖…")}
                      onChange={(e) => setNewConstraint(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn delib-btn-compact"
                      id="btn-delib-add-option"
                      disabled={busy || !newConstraint.trim()}
                      onClick={() => void handleAddOption()}
                    >
                      {t("生成候选路线")}
                    </button>
                  </div>
                </div>

                <div className="delib-select-direction">
                  <h4 className="delib-subhead">{t("Gate 2a · 拍板选定方向 (select_direction)")}</h4>
                  {unresolvedIds.length ? (
                    <Notice level="warn">
                      {t("还有 {ids} 未处置；需先在“对抗质疑”页签处置阻断项。", {
                        ids: unresolvedIds.join("、"),
                      })}
                    </Notice>
                  ) : null}
                  <div className="delib-inline-row">
                    <input
                      id="delib-absorb-input"
                      type="text"
                      className="field"
                      value={absorbedText}
                      disabled={busy}
                      placeholder={t("可选吸收要点（逗号分隔）…")}
                      onChange={(e) => setAbsorbedText(e.target.value)}
                    />
                    <input
                      id="delib-instr-input"
                      type="text"
                      className="field"
                      value={instructions}
                      disabled={busy}
                      placeholder={t("可选补充指令给 DesignSpec…")}
                      onChange={(e) => setInstructions(e.target.value)}
                    />
                  </div>
                  <div className="delib-decision-actions">
                    <span className="card-note">
                      {t("当前选定：")}
                      <strong className="delib-mono">{activeSelection || t("（无可选路线）")}</strong>
                    </span>
                    <button
                      type="button"
                      className="btn btn-primary"
                      id="btn-select-direction"
                      disabled={busy || !activeSelection || unresolvedIds.length > 0}
                      onClick={() => void handleSelectDirection()}
                    >
                      {busy
                        ? t("处理中…")
                        : t("确认选定 {id} 并生成 DesignSpec", { id: activeSelection || "" })}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === "challenges" ? (
        <div className="delib-block">
          {challenges.length ? (
            <>
              <div className="delib-filter-row">
                <button
                  type="button"
                  className="lane-chip delib-chip-sm"
                  aria-pressed={chFilter === "all"}
                  onClick={() => setChFilter("all")}
                >
                  {t("全部质疑 ({count})", { count: challenges.length })}
                </button>
                <button
                  type="button"
                  className="lane-chip delib-chip-sm"
                  aria-pressed={chFilter === "blocking"}
                  onClick={() => setChFilter("blocking")}
                >
                  {t("仅看阻断 ({count})", {
                    count: challenges.filter((c) => c.severity === "blocking").length,
                  })}
                </button>
                {options.map((opt) => (
                  <button
                    key={opt.option_id}
                    type="button"
                    className="lane-chip delib-chip-sm"
                    aria-pressed={chFilter === opt.option_id}
                    onClick={() => setChFilter(opt.option_id)}
                  >
                    {opt.option_id}
                  </button>
                ))}
              </div>
              <div className="delib-grid">
                {filteredChallenges.map((ch) => (
                  <Stage2ChallengeRow
                    key={ch.challenge_id}
                    challenge={ch}
                    disabled={busy}
                    onDispose={(disposition, reason) =>
                      runAction(() =>
                        workbench.disposeDissent([
                          { challenge_id: ch.challenge_id, disposition, reason },
                        ]),
                      )
                    }
                    onRepair={(msg) =>
                      askDesignSpecRepair("design_deliberation", ch.challenge_id, msg)
                    }
                  />
                ))}
              </div>
            </>
          ) : null}

          {divergences.length ? (
            <div className="delib-block">
              <h4 className="delib-subhead">{t("核心分歧矩阵")}</h4>
              <div className="delib-grid">
                {divergences.map((div) => (
                  <article className="delib-item delib-card-compact" key={div.divergence_id}>
                    <div className="delib-item-head">
                      <Badge variant="muted">{div.divergence_id}</Badge>
                      <strong>{div.axis}</strong>
                      <span className="delib-mono">{div.option_ids.join(" vs ")}</span>
                    </div>
                    <p className="delib-body">{div.statement}</p>
                  </article>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === "facts" ? (
        <div className="delib-grid">
          {stage2.repo_facts ? (
            <article className="delib-item delib-card-compact">
              <h4 className="delib-subhead">{t("R0 · 共享仓库代码事实底座")}</h4>
              <p className="delib-body">{stage2.repo_facts.summary}</p>
              {(stage2.repo_facts.relevant_paths || []).length ? (
                <p className="delib-mono">
                  {t("相关路径：")}
                  {(stage2.repo_facts.relevant_paths || []).join(" · ")}
                </p>
              ) : null}
              {(stage2.repo_facts.key_seams || []).length ? (
                <p className="delib-mono">
                  {t("现有接缝：")}
                  {(stage2.repo_facts.key_seams || []).join(" · ")}
                </p>
              ) : null}
            </article>
          ) : null}
          {interjections.length ? (
            <article className="delib-item delib-card-compact">
              <h4 className="delib-subhead">
                {t("人工介入与局部修订记录（{count} 条）", { count: interjections.length })}
              </h4>
              <ul className="delib-sublist">
                {interjections.map((item, idx) => (
                  <li key={`${item.repair_round_id || idx}`}>
                    <Badge variant="muted">{item.stage}</Badge>{" "}
                    {item.target_id ? <span className="delib-mono">{item.target_id}</span> : null}{" "}
                    <span>{item.message}</span>
                  </li>
                ))}
              </ul>
            </article>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

export function DeliberationPanel({
  workbench,
  state,
}: {
  workbench: Workbench;
  state: WorkbenchState;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const projection = state.projection;
  const deliberation = projection?.deliberation;
  const pausedNode = projection?.workflow?.paused?.node || null;
  const hidden =
    !projection ||
    state.view !== "topology" ||
    (!deliberation?.stage1 && !deliberation?.stage2);

  if (hidden || !deliberation) return null;

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="card delib-panel"
      id="deliberation-panel"
      aria-label={t("双阶段多维评审与方案推演")}
    >
      {deliberation.stage1 ? (
        <Stage1Section
          stage1={deliberation.stage1}
          openAmbiguities={projection.spec?.open_ambiguities || []}
          hasStage2={Boolean(deliberation.stage2)}
          busy={busy}
          runAction={runAction}
          workbench={workbench}
        />
      ) : null}
      {deliberation.stage2 ? (
        <Stage2Section
          stage2={deliberation.stage2}
          pausedNode={pausedNode}
          busy={busy}
          runAction={runAction}
          workbench={workbench}
        />
      ) : null}
    </section>
  );
}

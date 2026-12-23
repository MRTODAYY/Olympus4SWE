"""Tests for the pure Grok 4.20-style 4-step / 4-agent Stage 1 deliberation loop."""

from __future__ import annotations

import json
from collections.abc import Sequence
from pathlib import Path

from fastapi.testclient import TestClient

import olympus.core.contracts as c
import olympus.graph.loader as gl
import olympus.providers.base as pb
from olympus.core.store import RunStore
from olympus.graph.engine import run_graph
from olympus.stages.four_agent_align import target_language_directive
from olympus.web.projection import build_run_projection
from olympus.web.server import AriadneApp, create_fastapi_app
from olympus.web.supervisor import RunSupervisor


def _four_agent_responder(
    *, blocking_ambiguity: bool = False, with_pending_decision: bool = False
) -> pb.MockResponder:
    def respond(msgs: Sequence[pb.ChatMessage], _tools: Sequence[pb.ToolSpec]) -> pb.LLMResponse:
        sys_txt = msgs[0].content if msgs else ""
        user_txt = "\n".join(m.content for m in msgs[1:])

        if "applying authoritative HUMAN rulings" in sys_txt:
            has_pagination = "分页" in user_txt
            has_collect = "保留收藏" in user_txt
            updated_spec = c.GoalSpec(
                spec_id="spec-xhs",
                goal="构建支持图文笔记发布与浏览的小红书风格社区首版",
                deliverable_kind=c.DeliverableKind.WEB_APP,
                observable_surfaces=["发现页信息流", "笔记详情页", "发布笔记表单"],
                actors=["访客", "已登录用户"],
                test_seams=["GET /api/notes", "POST /api/notes"],
                requirements=[
                    c.RequirementItem(
                        id="R1",
                        actor="访客",
                        description=(
                            "发现页信息流按页分页加载（每页20条）"
                            if has_pagination
                            else "浏览发现页信息流与笔记详情"
                        ),
                        ears_criteria=[
                            c.AcceptanceCriterion(
                                id="AC-1",
                                pattern=c.EarsPattern.EVENT_DRIVEN,
                                condition="访客请求发现页列表",
                                outcome="返回已发布图文笔记列表",
                            )
                        ],
                    )
                ],
                constraints=[
                    *(["按人类拍板：发现页按页分页加载（每页20条）"] if has_pagination else []),
                    *(["按人类改判：首版保留收藏按钮与我的收藏列表页"] if has_collect else []),
                ],
                out_of_scope=["私信与电商带货"],
                status=c.SpecStatus.AWAITING_HUMAN,
            )
            return pb.LLMResponse(
                content=json.dumps(
                    {
                        "executive_summary": "已严格按人类拍板与改判更新 GoalSpec。",
                        "spec": updated_spec.model_dump(mode="json"),
                    },
                    ensure_ascii=False,
                )
            )

        if "Requirements Alignment Architect" in sys_txt:
            is_resynth = "Resolved human clarifications" in user_txt
            ambiguities = (
                [
                    c.AmbiguityItem(
                        id="A1",
                        question="首版核心产品形态是什么？",
                        impact="决定首版页面集合与核心交互闭环",
                        blocking=True,
                        options=["移动端优先图文笔记社区", "创作者运营工具"],
                        default_assumption="移动端优先图文笔记社区",
                    )
                ]
                if (blocking_ambiguity and not is_resynth)
                else []
            )
            aligned = c.GoalSpec(
                spec_id="spec-xhs",
                goal="构建支持图文笔记发布与浏览的小红书风格社区首版",
                deliverable_kind=c.DeliverableKind.WEB_APP,
                observable_surfaces=["发现页信息流", "笔记详情页", "发布笔记表单"],
                actors=["访客", "已登录用户"],
                test_seams=["GET /api/notes", "POST /api/notes"],
                requirements=[
                    c.RequirementItem(
                        id="R1",
                        actor="访客",
                        description="浏览发现页信息流与笔记详情",
                        ears_criteria=[
                            c.AcceptanceCriterion(
                                id="AC-1",
                                pattern=c.EarsPattern.EVENT_DRIVEN,
                                condition="访客访问发现页",
                                outcome="展示已发布图文笔记卡片列表",
                            )
                        ],
                    )
                ],
                open_ambiguities=ambiguities,
                out_of_scope=["私信与电商带货"],
                status=c.SpecStatus.AWAITING_HUMAN,
            )
            return pb.LLMResponse(content=aligned.model_dump_json())

        if "Step 1 (Decomposition)" in sys_txt:
            return pb.LLMResponse(
                content=json.dumps(
                    {
                        "problem_framing": (
                            "构建一个极简图文笔记社区首版，聚焦发帖、信息流与互动闭环。"
                        ),
                        "key_tensions": ["是否包含收藏功能", "未登录访客浏览与空态优先级"],
                        "mandates": [
                            {
                                "role": "researcher",
                                "mission": "明确核心实体、用户角色与首版基础旅程",
                                "focus_questions": ["笔记和用户最小字段有哪些？"],
                            },
                            {
                                "role": "logician",
                                "mission": "推演空态/未登录状态机与上传原子性验收",
                                "focus_questions": ["多图部分失败怎么处理？"],
                            },
                            {
                                "role": "contrarian",
                                "mission": "专抓无消费端死功能与过度范围膨胀",
                                "focus_questions": ["收藏若无列表页是否应砍掉？"],
                            },
                        ],
                    },
                    ensure_ascii=False,
                ),
            )

        if "Peer Review & Internal Debate" in sys_txt:
            if "from_role='researcher'" in user_txt:
                from_role, to_role, stance = "researcher", "contrarian", "agree"
                claim = "认同移除无消费端的收藏按钮"
            elif "from_role='logician'" in user_txt:
                from_role, to_role, stance = "logician", "researcher", "refine"
                claim = "需明确空态优先于未登录提示条，避免首屏双文案冲突"
            else:
                from_role, to_role, stance = "contrarian", "researcher", "challenge"
                claim = "初版无「我的收藏」页面，收藏功能会沦为只写不读死功能"
            return pb.LLMResponse(
                content=json.dumps(
                    {
                        "messages": [
                            {
                                "message_id": f"deb-{from_role}-1",
                                "from_role": from_role,
                                "to_role": to_role,
                                "stance": stance,
                                "claim": claim,
                                "reasoning": "基于首版闭环与可测试边界核验。",
                                "suggested_resolution": (
                                    "首版仅保留点赞与评论，并写死无数据优先于未登录提示。"
                                ),
                            }
                        ]
                    },
                    ensure_ascii=False,
                ),
            )

        if "Step 4 (Final Synthesis)" in sys_txt:
            is_followup = "AUTHORITATIVE USER FOLLOW-UP" in user_txt
            goal_text = (
                "构建支持游客只读浏览、登录发帖与点赞评论的小红书风格图文社区（含热榜）"
                if is_followup
                else "构建支持游客只读浏览、登录发帖与点赞评论的小红书风格图文社区首版"
            )
            spec_payload = c.GoalSpec(
                spec_id="spec-xhs",
                goal=goal_text,
                deliverable_kind=c.DeliverableKind.WEB_APP,
                observable_surfaces=["发现页信息流", "笔记详情页", "发布笔记表单"],
                actors=["访客", "已登录用户"],
                test_seams=["GET /api/notes", "POST /api/notes"],
                requirements=[
                    c.RequirementItem(
                        id="R1",
                        actor="访客",
                        description="未登录访客可浏览发现页与笔记详情；无笔记时仅展示空态提示",
                        ears_criteria=[
                            c.AcceptanceCriterion(
                                id="AC-1",
                                pattern=c.EarsPattern.EVENT_DRIVEN,
                                condition="未登录访客打开空内容发现页",
                                outcome="展示暂无笔记空态且不与未登录横幅冲突",
                            )
                        ],
                    ),
                    c.RequirementItem(
                        id="R2",
                        actor="已登录用户",
                        description="已登录用户可发布 1-3 张图片的图文笔记并进行点赞与评论",
                        ears_criteria=[
                            c.AcceptanceCriterion(
                                id="AC-2",
                                pattern=c.EarsPattern.UNWANTED_BEHAVIOR,
                                condition="多图上传任一图片失败",
                                outcome="整条笔记不得进入发现页列表并返回明确中文错误提示",
                            )
                        ],
                    ),
                ],
                constraints=[
                    "首版写死图片上传原子性：未全部就绪的笔记禁止入流",
                    *(["按用户追问新增按点赞数排序的热榜视图"] if is_followup else []),
                ],
                out_of_scope=["我的收藏列表页与收藏按钮", "私信与电商带货"],
                status=c.SpecStatus.AWAITING_HUMAN,
            )
            return pb.LLMResponse(
                content=json.dumps(
                    {
                        "executive_summary": (
                            "已按用户追问纳入热榜视图，并收敛三专长共识形成最终 GoalSpec。"
                            if is_followup
                            else (
                                "四角色完成拆解、并行调研与互审辩论：砍掉无消费端收藏，"
                                "明确空态优先与上传原子性。"
                            )
                        ),
                        "resolved_conflicts": [
                            {
                                "conflict_id": "CF-1",
                                "topic": "首版是否保留收藏功能",
                                "parties": ["researcher", "contrarian"],
                                "resolution": "首版移出收藏，只保留点赞与评论闭环",
                                "rationale": "无「我的收藏」入口时收藏是只写不读死功能。",
                            }
                        ],
                        "pending_decisions": (
                            [
                                {
                                    "decision_id": "HD-1",
                                    "topic": "首版发现页信息流是否需要分页？",
                                    "why_human_must_decide": "决定列表接口契约与首屏加载体验。",
                                    "parties": ["researcher", "contrarian"],
                                    "options": [
                                        {
                                            "option_id": "opt-a",
                                            "label": "单次全量返回",
                                            "summary": "实现最简单，适合小规模演示。",
                                            "supported_by": ["contrarian"],
                                            "recommended": True,
                                        },
                                        {
                                            "option_id": "opt-b",
                                            "label": "按页分页加载（每页20条）",
                                            "summary": "契约更完整，支持稳定翻页。",
                                            "supported_by": ["researcher", "logician"],
                                            "recommended": False,
                                        },
                                    ],
                                    "blocking": True,
                                }
                            ]
                            if with_pending_decision
                            else []
                        ),
                        "adopted_insights": [
                            "事实调研：聚焦发现流、详情与发布三大核心表面",
                            "逻辑推演：确立空态优先于未登录与多图上传原子性",
                            "创意反共识：拦截无消费端的收藏死功能",
                        ],
                        "spec": spec_payload.model_dump(mode="json"),
                    },
                    ensure_ascii=False,
                ),
            )

        # Step 2 specialist reports
        role = (
            "researcher"
            if "role='researcher'" in user_txt
            else "logician"
            if "role='logician'" in user_txt
            else "contrarian"
        )
        return pb.LLMResponse(
            content=json.dumps(
                {
                    "role": role,
                    "headline": f"{role} 完成专项分析",
                    "findings": [
                        {
                            "finding_id": f"{role[:3].upper()}-1",
                            "title": f"{role} 关键发现",
                            "detail": "聚焦首版闭环与可测不变量。",
                            "evidence_refs": [],
                        }
                    ],
                    "proposed_requirements": [f"{role} 建议约束"],
                    "blind_spots_flagged": [f"{role} 暴露的隐藏风险"],
                },
                ensure_ascii=False,
            ),
        )

    return respond


def test_target_language_directive_locks_chinese() -> None:
    assert "Simplified Chinese" in target_language_directive("做一个小红书")
    assert "exact same language" in target_language_directive("Build a habit tracker")


def test_four_agent_graph_runs_end_to_end_and_pauses_at_gate_spec(tmp_path: Path) -> None:
    store = RunStore(tmp_path / "olympus.db")
    rid = store.create_run(title="做一个小红书", workflow_name="deliberative_blueprint")
    wf = gl.load_workflow("deliberative_blueprint")
    graph = gl.build_graph(wf)
    runtime = gl.WorkflowRuntime(
        store=store,
        provider=pb.MockLLMProvider(responder=_four_agent_responder()),
        workspace_root=tmp_path,
        artifacts_root=tmp_path / "runs",
    )

    paused = run_graph(
        graph,
        {
            "_runtime": runtime,
            "run_id": rid,
            "raw_input": "做一个小红书",
            "workspace_mode": "greenfield",
        },
        start_from="align",
    )
    assert paused["_paused_node"] == "gate_spec"

    snap = store.get_run(rid)
    spec: c.GoalSpec | None = snap["spec"]
    assert spec is not None
    assert spec.status == c.SpecStatus.AWAITING_HUMAN
    assert spec.unresolved_blockers() == []
    assert len(spec.requirements) == 2

    proj = build_run_projection(
        store,
        run_id=rid,
        workspace_root=tmp_path,
        artifacts_root=tmp_path / "runs",
    )
    s1 = proj["deliberation"]["stage1"]
    assert s1 is not None
    fa = s1["four_agent"]
    assert fa is not None
    assert fa["active_phase"] == "ready"
    assert len(fa["rounds"]) == 1
    assert len(fa["agent_runs"]) == 8  # 1 decompose + 3 investigate + 3 debate + 1 synthesize
    r0 = fa["rounds"][0]
    assert r0["shared_prefix_chars"] > 0
    assert len(r0["reports"]) == 3
    assert len(r0["debate_messages"]) == 3
    assert len(r0["resolved_conflicts"]) == 1


def test_four_agent_followup_command_triggers_round_two(tmp_path: Path) -> None:
    ws_dir = tmp_path / "app"
    ws_dir.mkdir()
    store = RunStore(tmp_path / "olympus.db")
    artifacts = tmp_path / "runs"
    responder = _four_agent_responder()
    supervisor = RunSupervisor(
        store=store,
        workspace_root=ws_dir,
        artifacts_root=artifacts,
        provider_builder=lambda **_kw: pb.MockLLMProvider(responder=responder),
    )
    app = AriadneApp(
        store=store,
        workspace_root=ws_dir,
        artifacts_root=artifacts,
        supervisor=supervisor,
    )
    client = TestClient(create_fastapi_app(app))

    created = client.post(
        "/api/runs",
        json={
            "raw_input": "做一个小红书",
            "workflow_name": "deliberative_blueprint",
            "workspace_root": str(ws_dir),
            "workspace_mode": "greenfield",
            "sync": True,
        },
    )
    assert created.status_code == 200
    run_id = created.json()["run_id"]

    before = client.get(f"/api/runs/{run_id}").json()["projection"]
    rev = before["state_revision"]
    assert len(before["deliberation"]["stage1"]["four_agent"]["rounds"]) == 1

    followup = client.post(
        f"/api/runs/{run_id}/command",
        json={
            "action": "ask_and_repair",
            "stage": "align_deliberation",
            "target_id": None,
            "message": "请增加按点赞数排序的热榜视图",
            "expected_state_revision": rev,
        },
    )
    assert followup.status_code == 200

    after = client.get(f"/api/runs/{run_id}").json()["projection"]
    fa = after["deliberation"]["stage1"]["four_agent"]
    assert len(fa["rounds"]) == 2
    assert fa["rounds"][1]["trigger"] == "human_followup"
    assert "热榜" in after["spec"]["goal"]
    assert after["spec"]["version"] > before["spec"]["version"]


def test_align_blockers_pause_before_four_agent_then_clarify_advances(tmp_path: Path) -> None:
    ws_dir = tmp_path / "app"
    ws_dir.mkdir()
    store = RunStore(tmp_path / "olympus.db")
    artifacts = tmp_path / "runs"
    responder = _four_agent_responder(blocking_ambiguity=True)
    supervisor = RunSupervisor(
        store=store,
        workspace_root=ws_dir,
        artifacts_root=artifacts,
        provider_builder=lambda **_kw: pb.MockLLMProvider(responder=responder),
    )
    app = AriadneApp(
        store=store,
        workspace_root=ws_dir,
        artifacts_root=artifacts,
        supervisor=supervisor,
    )
    client = TestClient(create_fastapi_app(app))

    created = client.post(
        "/api/runs",
        json={
            "raw_input": "做小红书",
            "workflow_name": "deliberative_blueprint",
            "workspace_root": str(ws_dir),
            "workspace_mode": "greenfield",
            "sync": True,
        },
    )
    assert created.status_code == 200
    run_id = created.json()["run_id"]

    paused_proj = client.get(f"/api/runs/{run_id}").json()["projection"]
    assert paused_proj["workflow"]["paused"]["node"] == "align"
    assert paused_proj["deliberation"] is None
    assert len(paused_proj["spec"]["open_ambiguities"]) == 1
    assert paused_proj["spec"]["open_ambiguities"][0]["blocking"] is True

    clarified = client.post(
        f"/api/runs/{run_id}/command",
        json={
            "action": "clarify",
            "answers": {"A1": "移动端优先图文笔记社区"},
            "sync": True,
        },
    )
    assert clarified.status_code == 200, clarified.text

    after_proj = client.get(f"/api/runs/{run_id}").json()["projection"]
    assert after_proj["workflow"]["paused"]["node"] == "gate_spec"
    assert after_proj["deliberation"]["stage1"]["four_agent"]["active_phase"] == "ready"
    assert len(after_proj["deliberation"]["stage1"]["four_agent"]["rounds"]) == 1
    # Answered align decisions stay preserved (locked) across rounds without blocking approval.
    preserved_ambs = after_proj["spec"]["open_ambiguities"]
    assert len(preserved_ambs) == 1
    assert preserved_ambs[0]["id"] == "A1"
    assert preserved_ambs[0]["answer"] == "移动端优先图文笔记社区"
    assert not any(a["blocking"] and not (a.get("answer") or "").strip() for a in preserved_ambs)


def test_human_ruling_and_conflict_override_fast_path(tmp_path: Path) -> None:
    ws_dir = tmp_path / "app"
    ws_dir.mkdir()
    store = RunStore(tmp_path / "olympus.db")
    artifacts = tmp_path / "runs"
    responder = _four_agent_responder(with_pending_decision=True)
    supervisor = RunSupervisor(
        store=store,
        workspace_root=ws_dir,
        artifacts_root=artifacts,
        provider_builder=lambda **_kw: pb.MockLLMProvider(responder=responder),
    )
    app = AriadneApp(
        store=store,
        workspace_root=ws_dir,
        artifacts_root=artifacts,
        supervisor=supervisor,
    )
    client = TestClient(create_fastapi_app(app))

    created = client.post(
        "/api/runs",
        json={
            "raw_input": "做一个小红书",
            "workflow_name": "deliberative_blueprint",
            "workspace_root": str(ws_dir),
            "workspace_mode": "greenfield",
            "sync": True,
        },
    )
    assert created.status_code == 200
    run_id = created.json()["run_id"]

    proj = client.get(f"/api/runs/{run_id}").json()["projection"]
    fa = proj["deliberation"]["stage1"]["four_agent"]
    assert len(fa["rounds"]) == 1
    assert len(fa["rounds"][0]["pending_decisions"]) == 1
    assert proj["spec"]["open_ambiguities"][0]["id"] == "HD-1"
    assert proj["spec"]["open_ambiguities"][0]["blocking"] is True
    assert proj["spec"]["open_ambiguities"][0]["answer"] is None

    # Submit human ruling on HD-1 (fast 1-turn Captain update, stays in round 0)
    ruling = client.post(
        f"/api/runs/{run_id}/command",
        json={
            "action": "ask_and_repair",
            "stage": "align_deliberation",
            "target_id": "human_rulings",
            "message": json.dumps(
                {
                    "rulings": {
                        "HD-1": {
                            "option_id": "opt-b",
                            "answer": "按页分页加载（每页20条）",
                        }
                    }
                },
                ensure_ascii=False,
            ),
        },
    )
    assert ruling.status_code == 200, ruling.text
    after_ruling = ruling.json()["projection"]
    fa_after = after_ruling["deliberation"]["stage1"]["four_agent"]
    assert len(fa_after["rounds"]) == 1
    assert fa_after["rounds"][0]["pending_decisions"][0]["chosen_option_id"] == "opt-b"
    assert (
        fa_after["rounds"][0]["pending_decisions"][0]["chosen_answer"]
        == "按页分页加载（每页20条）"
    )
    assert after_ruling["spec"]["open_ambiguities"][0]["answer"] == "按页分页加载（每页20条）"
    assert any("分页" in item for item in after_ruling["spec"]["constraints"])

    # Veto / override an AI auto-resolved conflict CF-1
    veto = client.post(
        f"/api/runs/{run_id}/command",
        json={
            "action": "ask_and_repair",
            "stage": "align_deliberation",
            "target_id": "CF-1",
            "message": "首版保留收藏按钮与我的收藏列表页",
        },
    )
    assert veto.status_code == 200, veto.text
    after_veto = veto.json()["projection"]
    cf1 = after_veto["deliberation"]["stage1"]["four_agent"]["rounds"][0]["resolved_conflicts"][0]
    assert cf1["overridden_by_human"] is True
    assert "[人工改判]" in cf1["resolution"]
    assert any("保留收藏" in item for item in after_veto["spec"]["constraints"])


def _seed_spec(store: RunStore, run_id: str, raw_goal: str) -> c.GoalSpec:
    seed = c.GoalSpec(
        spec_id="spec-xhs",
        goal=raw_goal,
        deliverable_kind=c.DeliverableKind.WEB_APP,
        observable_surfaces=["发现页信息流"],
        actors=["访客"],
        test_seams=["GET /api/notes"],
        requirements=[
            c.RequirementItem(
                id="R1",
                actor="访客",
                description=raw_goal,
                ears_criteria=[
                    c.AcceptanceCriterion(
                        id="AC-1",
                        pattern=c.EarsPattern.EVENT_DRIVEN,
                        condition="访客访问发现页",
                        outcome="返回笔记列表",
                    )
                ],
            )
        ],
        status=c.SpecStatus.AWAITING_HUMAN,
    )
    store.save_spec(run_id, seed, actor="align")
    store.set_run_status(run_id, c.RunStatus.AWAITING_HUMAN, actor="align", stage="align")
    return seed


def test_four_agent_rejects_stale_write_on_concurrent_pause(tmp_path: Path) -> None:
    import pytest

    from olympus.core.store import ConcurrencyConflictError
    from olympus.stages.align import AlignStage

    store = RunStore(tmp_path / "olympus.db")
    rid = store.create_run(title="并发暂停保护", workflow_name="deliberative_blueprint")
    base = _four_agent_responder()

    def pausing_responder(
        msgs: Sequence[pb.ChatMessage], tools: Sequence[pb.ToolSpec]
    ) -> pb.LLMResponse:
        if msgs and "Step 4 (Final Synthesis)" in msgs[0].content:
            store.set_run_status(rid, c.RunStatus.PAUSED, actor="zeus", stage="graph")
        return base(msgs, tools)

    stage = AlignStage(
        store=store,
        provider=pb.MockLLMProvider(responder=pausing_responder),
        workspace_root=tmp_path,
        trace_dir=tmp_path / "runs",
    )
    seed = _seed_spec(store, rid, "做一个小红书")
    with pytest.raises(ConcurrencyConflictError):
        stage.run_four_agent_deliberation(
            run_id=rid,
            raw_goal="做一个小红书",
            workspace_mode="greenfield",
        )
    after = store.get_run(rid)
    assert after["status"] == c.RunStatus.PAUSED
    assert after["spec"].content_hash == seed.content_hash


def test_four_agent_strict_validation_exhausted_fails_closed(tmp_path: Path) -> None:
    import pytest

    from olympus.stages.align import AlignStage

    store = RunStore(tmp_path / "olympus.db")
    rid = store.create_run(title="严格校验失败保护", workflow_name="deliberative_blueprint")
    base = _four_agent_responder()

    def invalid_synth_responder(
        msgs: Sequence[pb.ChatMessage], tools: Sequence[pb.ToolSpec]
    ) -> pb.LLMResponse:
        if msgs and "Step 4 (Final Synthesis)" in msgs[0].content:
            invalid_spec = c.GoalSpec(
                spec_id="spec-bad",
                goal="Invalid spec missing canonical fields",
                requirements=[
                    c.RequirementItem(
                        id="R1",
                        description="Do something vague",
                        acceptance_criteria=["it works"],
                    )
                ],
                status=c.SpecStatus.AWAITING_HUMAN,
            )
            return pb.LLMResponse(
                content=json.dumps(
                    {
                        "executive_summary": "Bad candidate",
                        "resolved_conflicts": [],
                        "pending_decisions": [],
                        "adopted_insights": [],
                        "spec": invalid_spec.model_dump(mode="json"),
                    }
                )
            )
        return base(msgs, tools)

    stage = AlignStage(
        store=store,
        provider=pb.MockLLMProvider(responder=invalid_synth_responder),
        workspace_root=tmp_path,
        trace_dir=tmp_path / "runs",
    )
    seed = _seed_spec(store, rid, "做一个小红书")
    with pytest.raises(ValueError, match="failed validation"):
        stage.run_four_agent_deliberation(
            run_id=rid,
            raw_goal="做一个小红书",
            workspace_mode="greenfield",
            strict_canonical=True,
        )
    assert store.get_run(rid)["spec"].content_hash == seed.content_hash
    assert store.get_run(rid)["status"] == c.RunStatus.AWAITING_HUMAN
    assert any(ev.event_type == "spec.validation_failed" for ev in store.list_events(rid))


def test_projection_handles_corrupted_deliberation_align_json_gracefully(tmp_path: Path) -> None:
    store = RunStore(tmp_path / "olympus.db")
    rid = store.create_run(title="损坏JSON容错", workflow_name="deliberative_blueprint")
    bad_file = tmp_path / "runs" / rid / "deliberation-align.json"
    bad_file.parent.mkdir(parents=True, exist_ok=True)
    bad_file.write_text("{broken json", encoding="utf-8")

    proj = build_run_projection(
        store,
        run_id=rid,
        workspace_root=tmp_path,
        artifacts_root=tmp_path / "runs",
    )
    assert proj["deliberation"] is not None
    assert proj["deliberation"]["stage1"]["choices"] == []
    assert proj["deliberation"]["stage1"]["four_agent"] is None


def test_four_agent_entry_guard_preserves_paused_status(tmp_path: Path) -> None:
    import pytest

    from olympus.core.store import ConcurrencyConflictError
    from olympus.stages.align import AlignStage

    store = RunStore(tmp_path / "olympus.db")
    rid = store.create_run(title="入口暂停保护", workflow_name="deliberative_blueprint")
    stage = AlignStage(
        store=store,
        provider=pb.MockLLMProvider(responder=_four_agent_responder(with_pending_decision=True)),
        workspace_root=tmp_path,
        trace_dir=tmp_path / "runs",
    )
    _seed_spec(store, rid, "做一个小红书")
    store.set_run_status(rid, c.RunStatus.PAUSED, actor="zeus", stage="graph")

    with pytest.raises(ConcurrencyConflictError):
        stage.run_four_agent_deliberation(
            run_id=rid,
            raw_goal="做一个小红书",
            workspace_mode="greenfield",
        )
    assert store.get_run(rid)["status"] == c.RunStatus.PAUSED

    # Resume, run round 0, then pause again and verify apply_four_agent_ruling also refuses entry.
    store.set_run_status(rid, c.RunStatus.RUNNING, actor="zeus", stage="graph")
    stage.run_four_agent_deliberation(
        run_id=rid,
        raw_goal="做一个小红书",
        workspace_mode="greenfield",
    )
    store.set_run_status(rid, c.RunStatus.PAUSED, actor="zeus", stage="graph")
    with pytest.raises(ConcurrencyConflictError):
        stage.apply_four_agent_ruling(
            run_id=rid,
            raw_goal="做一个小红书",
            target_id="HD-1",
            message="按页分页加载",
        )
    assert store.get_run(rid)["status"] == c.RunStatus.PAUSED


def test_four_agent_normalizes_colliding_decision_id_and_deterministic_version(
    tmp_path: Path,
) -> None:
    from olympus.stages.align import AlignStage

    store = RunStore(tmp_path / "olympus.db")
    rid = store.create_run(title="ID碰撞与版本号保护", workflow_name="deliberative_blueprint")
    base = _four_agent_responder(with_pending_decision=True)

    def colliding_responder(
        msgs: Sequence[pb.ChatMessage], tools: Sequence[pb.ToolSpec]
    ) -> pb.LLMResponse:
        resp = base(msgs, tools)
        if msgs and "Step 4 (Final Synthesis)" in msgs[0].content:
            payload = json.loads(resp.content)
            payload["pending_decisions"][0]["decision_id"] = "A1"
            payload["resolved_conflicts"][0]["conflict_id"] = "CONFLICT_FAV"
            payload["spec"]["version"] = 99
            return pb.LLMResponse(content=json.dumps(payload, ensure_ascii=False))
        return resp

    stage = AlignStage(
        store=store,
        provider=pb.MockLLMProvider(responder=colliding_responder),
        workspace_root=tmp_path,
        trace_dir=tmp_path / "runs",
    )
    locked_spec = c.GoalSpec(
        spec_id="spec-xhs",
        version=2,
        goal="构建小红书图文社区",
        deliverable_kind=c.DeliverableKind.WEB_APP,
        observable_surfaces=["发现页信息流"],
        actors=["访客"],
        test_seams=["GET /api/notes"],
        requirements=[
            c.RequirementItem(
                id="R1",
                actor="访客",
                description="浏览发现页",
                ears_criteria=[
                    c.AcceptanceCriterion(
                        id="AC-1",
                        pattern=c.EarsPattern.EVENT_DRIVEN,
                        condition="访客访问发现页",
                        outcome="返回笔记列表",
                    )
                ],
            )
        ],
        open_ambiguities=[
            c.AmbiguityItem(
                id="A1",
                question="首版核心产品形态是什么？",
                impact="决定首版页面集合与核心交互闭环",
                blocking=True,
                answer="移动端优先图文笔记社区",
            )
        ],
        status=c.SpecStatus.AWAITING_HUMAN,
    )
    store.save_spec(rid, locked_spec, actor="human")

    final_spec = stage.run_four_agent_deliberation(
        run_id=rid,
        raw_goal="做一个小红书",
        workspace_mode="greenfield",
    )
    summary = stage.load_deliberation_summary(rid)
    assert final_spec.version == 3
    assert summary is not None and summary.four_agent is not None
    r0 = summary.four_agent.rounds[0]
    assert r0.pending_decisions[0].decision_id == "HD-1"
    assert r0.resolved_conflicts[0].conflict_id == "RC-1"

    amb_by_id = {amb.id: amb for amb in final_spec.open_ambiguities}
    assert "A1" in amb_by_id
    assert amb_by_id["A1"].answer == "移动端优先图文笔记社区"
    assert "HD-1" in amb_by_id
    assert amb_by_id["HD-1"].answer is None


def test_four_agent_preserves_rulings_across_rounds_and_rejects_unknown_ids(
    tmp_path: Path,
) -> None:
    ws_dir = tmp_path / "app"
    ws_dir.mkdir()
    store = RunStore(tmp_path / "olympus.db")
    artifacts = tmp_path / "runs"
    base = _four_agent_responder(with_pending_decision=True)
    captured_ruling_prompts: list[str] = []
    captured_round2_prefixes: list[str] = []

    def tracking_responder(
        msgs: Sequence[pb.ChatMessage], tools: Sequence[pb.ToolSpec]
    ) -> pb.LLMResponse:
        sys_txt = msgs[0].content if msgs else ""
        user_txt = "\n".join(m.content for m in msgs[1:])
        if "applying authoritative HUMAN rulings" in sys_txt:
            captured_ruling_prompts.append(user_txt)
        if "AUTHORITATIVE USER FOLLOW-UP" in user_txt:
            captured_round2_prefixes.append(user_txt)
        return base(msgs, tools)

    supervisor = RunSupervisor(
        store=store,
        workspace_root=ws_dir,
        artifacts_root=artifacts,
        provider_builder=lambda **_kw: pb.MockLLMProvider(responder=tracking_responder),
    )
    app = AriadneApp(
        store=store,
        workspace_root=ws_dir,
        artifacts_root=artifacts,
        supervisor=supervisor,
    )
    client = TestClient(create_fastapi_app(app))

    created = client.post(
        "/api/runs",
        json={
            "raw_input": "做一个小红书",
            "workflow_name": "deliberative_blueprint",
            "workspace_root": str(ws_dir),
            "workspace_mode": "greenfield",
            "sync": True,
        },
    )
    assert created.status_code == 200
    run_id = created.json()["run_id"]

    # 1. Rule on HD-1
    r1 = client.post(
        f"/api/runs/{run_id}/command",
        json={
            "action": "ask_and_repair",
            "stage": "align_deliberation",
            "target_id": "human_rulings",
            "message": json.dumps(
                {"rulings": {"HD-1": {"option_id": "opt-b", "answer": "按页分页加载（每页20条）"}}},
                ensure_ascii=False,
            ),
        },
    )
    assert r1.status_code == 200

    # 2. Override CF-1 using structured JSON payload
    r2 = client.post(
        f"/api/runs/{run_id}/command",
        json={
            "action": "ask_and_repair",
            "stage": "align_deliberation",
            "target_id": "CF-1",
            "message": json.dumps(
                {"conflict_id": "CF-1", "override": "首版保留收藏按钮与我的收藏列表页"},
                ensure_ascii=False,
            ),
        },
    )
    assert r2.status_code == 200

    # 3. Unknown / stale ruling ID must fail with 400 (never silently succeed)
    bad_ruling = client.post(
        f"/api/runs/{run_id}/command",
        json={
            "action": "ask_and_repair",
            "stage": "align_deliberation",
            "target_id": "human_rulings",
            "message": json.dumps(
                {"rulings": {"HD-999": {"answer": "不存在的决策"}}},
                ensure_ascii=False,
            ),
        },
    )
    assert bad_ruling.status_code == 400

    # 4. Second ruling on HD-1 must keep previous CF-1 override in Captain's prompt
    r3 = client.post(
        f"/api/runs/{run_id}/command",
        json={
            "action": "ask_and_repair",
            "stage": "align_deliberation",
            "target_id": "human_rulings",
            "message": json.dumps(
                {"rulings": {"HD-1": {"option_id": "opt-a", "answer": "改用单次全量返回"}}},
                ensure_ascii=False,
            ),
        },
    )
    assert r3.status_code == 200
    assert "首版保留收藏按钮与我的收藏列表页" in captured_ruling_prompts[-1]
    assert "改用单次全量返回" in captured_ruling_prompts[-1]

    # 5. Round 2 follow-up must inject BOTH prior HD-1 ruling AND CF-1 override as locked baseline
    r4 = client.post(
        f"/api/runs/{run_id}/command",
        json={
            "action": "ask_and_repair",
            "stage": "align_deliberation",
            "target_id": None,
            "message": "请增加按点赞数排序的热榜视图",
        },
    )
    assert r4.status_code == 200
    assert captured_round2_prefixes
    assert any(
        "改用单次全量返回" in prompt and "首版保留收藏按钮与我的收藏列表页" in prompt
        for prompt in captured_round2_prefixes
    )


def test_four_agent_brownfield_enables_readonly_tools_for_researcher_only(
    tmp_path: Path,
) -> None:
    from olympus.stages.align import AlignStage

    (tmp_path / "README.md").write_text("# Demo repo\n", encoding="utf-8")
    store = RunStore(tmp_path / "olympus.db")
    rid = store.create_run(title="查仓只读工具权限", workflow_name="deliberative_blueprint")
    base = _four_agent_responder()
    seen_tools: list[tuple[str, list[str]]] = []

    def tool_spy(
        msgs: Sequence[pb.ChatMessage], tools: Sequence[pb.ToolSpec]
    ) -> pb.LLMResponse:
        sys_txt = msgs[0].content if msgs else ""
        user_txt = "\n".join(m.content for m in msgs[1:])
        if "Step 1 (Decomposition)" in sys_txt:
            label = "captain:decompose"
        elif "Peer Review & Internal Debate" in sys_txt:
            label = "debate"
        elif "Step 4 (Final Synthesis)" in sys_txt:
            label = "captain:synthesize"
        elif "role='researcher'" in user_txt:
            label = "researcher:investigate"
        elif "role='logician'" in user_txt:
            label = "logician:investigate"
        else:
            label = "contrarian:investigate"
        seen_tools.append((label, [t.name for t in tools]))
        return base(msgs, tools)

    stage = AlignStage(
        store=store,
        provider=pb.MockLLMProvider(responder=tool_spy),
        workspace_root=tmp_path,
        trace_dir=tmp_path / "runs",
    )
    _seed_spec(store, rid, "在现有仓库补充限流")
    stage.run_four_agent_deliberation(
        run_id=rid,
        raw_goal="在现有仓库补充限流",
        workspace_mode="brownfield",
    )

    researcher_tools = [names for label, names in seen_tools if label == "researcher:investigate"]
    other_tools = [names for label, names in seen_tools if label != "researcher:investigate"]
    assert researcher_tools and len(researcher_tools[0]) > 0
    assert all("write" not in name and "edit" not in name for name in researcher_tools[0])
    assert all(len(names) == 0 for names in other_tools)


def test_four_agent_400_ruling_preserves_status_and_state_revision(tmp_path: Path) -> None:
    ws_dir = tmp_path / "app"
    ws_dir.mkdir()
    store = RunStore(tmp_path / "olympus.db")
    artifacts = tmp_path / "runs"
    responder = _four_agent_responder(with_pending_decision=True)
    supervisor = RunSupervisor(
        store=store,
        workspace_root=ws_dir,
        artifacts_root=artifacts,
        provider_builder=lambda **_kw: pb.MockLLMProvider(responder=responder),
    )
    app = AriadneApp(
        store=store,
        workspace_root=ws_dir,
        artifacts_root=artifacts,
        supervisor=supervisor,
    )
    client = TestClient(create_fastapi_app(app))

    created = client.post(
        "/api/runs",
        json={
            "raw_input": "做一个小红书",
            "workflow_name": "deliberative_blueprint",
            "workspace_root": str(ws_dir),
            "workspace_mode": "greenfield",
            "sync": True,
        },
    )
    assert created.status_code == 200
    run_id = created.json()["run_id"]

    before = store.get_run(run_id)
    assert before["status"] == c.RunStatus.AWAITING_HUMAN
    before_rev = before["state_revision"]

    # Unknown target ID -> 400 and MUST NOT mutate status to ALIGNING or bump state_revision
    bad_id = client.post(
        f"/api/runs/{run_id}/command",
        json={
            "action": "ask_and_repair",
            "stage": "align_deliberation",
            "target_id": "human_rulings",
            "message": json.dumps({"rulings": {"HD-999": {"answer": "无效"}}}, ensure_ascii=False),
        },
    )
    assert bad_id.status_code == 400
    after_bad_id = store.get_run(run_id)
    assert after_bad_id["status"] == c.RunStatus.AWAITING_HUMAN
    assert after_bad_id["state_revision"] == before_rev

    # Stale round_index / spec_hash -> 400 and status/revision stay untouched
    stale_round = client.post(
        f"/api/runs/{run_id}/command",
        json={
            "action": "ask_and_repair",
            "stage": "align_deliberation",
            "target_id": "human_rulings",
            "message": json.dumps(
                {
                    "round_index": 9,
                    "spec_hash": "deadbeef",
                    "rulings": {"HD-1": {"answer": "按页分页加载"}},
                },
                ensure_ascii=False,
            ),
        },
    )
    assert stale_round.status_code == 400
    after_stale = store.get_run(run_id)
    assert after_stale["status"] == c.RunStatus.AWAITING_HUMAN
    assert after_stale["state_revision"] == before_rev


def test_four_agent_mid_round_failure_recovers_status_and_projection_ready(
    tmp_path: Path,
) -> None:
    import pytest

    from olympus.stages.align import AlignStage

    store = RunStore(tmp_path / "olympus.db")
    rid = store.create_run(title="中途失败恢复", workflow_name="deliberative_blueprint")
    base = _four_agent_responder(with_pending_decision=True)

    def failing_step2_responder(
        msgs: Sequence[pb.ChatMessage], tools: Sequence[pb.ToolSpec]
    ) -> pb.LLMResponse:
        user_txt = "\n".join(m.content for m in msgs[1:])
        if "role='logician'" in user_txt and "STEP 2 MANDATE" in user_txt:
            raise RuntimeError("simulated upstream 503 outage")
        return base(msgs, tools)

    stage = AlignStage(
        store=store,
        provider=pb.MockLLMProvider(responder=failing_step2_responder),
        workspace_root=tmp_path,
        trace_dir=tmp_path / "runs",
    )
    _seed_spec(store, rid, "做一个小红书")

    with pytest.raises(RuntimeError, match="simulated upstream 503 outage"):
        stage.run_four_agent_deliberation(
            run_id=rid,
            raw_goal="做一个小红书",
            workspace_mode="greenfield",
        )

    assert store.get_run(rid)["status"] == c.RunStatus.AWAITING_HUMAN
    events = store.list_events(rid)
    assert any(ev.event_type == "deliberation.round_failed" for ev in events)

    proj = build_run_projection(
        store,
        run_id=rid,
        workspace_root=tmp_path,
        artifacts_root=tmp_path / "runs",
    )
    fa = proj["deliberation"]["stage1"]["four_agent"]
    assert fa is not None
    assert fa["active_phase"] == "ready"
    assert not any(turn["status"] == "running" for turn in fa["agent_runs"])


def test_four_agent_rejects_concurrent_reentry_in_align_and_supervisor(
    tmp_path: Path,
) -> None:
    import threading

    import pytest

    from olympus.core.store import ConcurrencyConflictError
    from olympus.stages.align import AlignStage

    ws_dir = tmp_path / "app"
    ws_dir.mkdir()
    store = RunStore(tmp_path / "olympus.db")
    artifacts = tmp_path / "runs"
    base = _four_agent_responder(with_pending_decision=True)

    entered = threading.Event()
    release = threading.Event()

    def slow_ruling_responder(
        msgs: Sequence[pb.ChatMessage], tools: Sequence[pb.ToolSpec]
    ) -> pb.LLMResponse:
        if msgs and "applying authoritative HUMAN rulings" in msgs[0].content:
            entered.set()
            assert release.wait(timeout=10.0)
        return base(msgs, tools)

    supervisor = RunSupervisor(
        store=store,
        workspace_root=ws_dir,
        artifacts_root=artifacts,
        provider_builder=lambda **_kw: pb.MockLLMProvider(responder=slow_ruling_responder),
    )
    app = AriadneApp(
        store=store,
        workspace_root=ws_dir,
        artifacts_root=artifacts,
        supervisor=supervisor,
    )
    client = TestClient(create_fastapi_app(app))

    created = client.post(
        "/api/runs",
        json={
            "raw_input": "做一个小红书",
            "workflow_name": "deliberative_blueprint",
            "workspace_root": str(ws_dir),
            "workspace_mode": "greenfield",
            "sync": True,
        },
    )
    assert created.status_code == 200
    run_id = created.json()["run_id"]

    # Direct AlignStage entry guard must reject RunStatus.ALIGNING
    stage = AlignStage(
        store=store,
        provider=pb.MockLLMProvider(responder=base),
        workspace_root=ws_dir,
        trace_dir=artifacts,
    )
    store.set_run_status(run_id, c.RunStatus.ALIGNING, actor="test", stage="align")
    with pytest.raises(ConcurrencyConflictError):
        stage.run_four_agent_deliberation(
            run_id=run_id, raw_goal="做一个小红书", workspace_mode="greenfield"
        )
    with pytest.raises(ConcurrencyConflictError):
        stage.apply_four_agent_ruling(
            run_id=run_id, raw_goal="做一个小红书", target_id="HD-1", message="按页分页加载"
        )
    store.set_run_status(run_id, c.RunStatus.AWAITING_HUMAN, actor="test", stage="align")

    # Concurrent execute_ask_and_repair on the same run_id must be rejected immediately
    results: list[object] = []

    def first_call() -> None:
        try:
            results.append(
                supervisor.execute_ask_and_repair(
                    run_id,
                    stage="align_deliberation",
                    target_id="human_rulings",
                    message=json.dumps(
                        {"rulings": {"HD-1": {"option_id": "opt-b", "answer": "按页分页加载"}}},
                        ensure_ascii=False,
                    ),
                    actor="human",
                    expected_revision=None,
                )
            )
        except Exception as exc:  # pragma: no cover - surfaced via assertion below
            results.append(exc)

    t1 = threading.Thread(target=first_call)
    t1.start()
    try:
        assert entered.wait(timeout=10.0)
        with pytest.raises(ConcurrencyConflictError):
            supervisor.execute_ask_and_repair(
                run_id,
                stage="align_deliberation",
                target_id=None,
                message="并发第二条追问",
                actor="human",
                expected_revision=None,
            )
    finally:
        release.set()
        t1.join(timeout=10.0)
    assert len(results) == 1 and isinstance(results[0], dict)


def test_four_agent_round_two_monotonic_ids_and_preserves_round_one_rulings(
    tmp_path: Path,
) -> None:
    ws_dir = tmp_path / "app"
    ws_dir.mkdir()
    store = RunStore(tmp_path / "olympus.db")
    artifacts = tmp_path / "runs"
    base = _four_agent_responder(with_pending_decision=True)
    ruling_prompts: list[str] = []

    def tracking_responder(
        msgs: Sequence[pb.ChatMessage], tools: Sequence[pb.ToolSpec]
    ) -> pb.LLMResponse:
        if msgs and "applying authoritative HUMAN rulings" in msgs[0].content:
            ruling_prompts.append("\n".join(m.content for m in msgs[1:]))
        return base(msgs, tools)

    supervisor = RunSupervisor(
        store=store,
        workspace_root=ws_dir,
        artifacts_root=artifacts,
        provider_builder=lambda **_kw: pb.MockLLMProvider(responder=tracking_responder),
    )
    app = AriadneApp(
        store=store,
        workspace_root=ws_dir,
        artifacts_root=artifacts,
        supervisor=supervisor,
    )
    client = TestClient(create_fastapi_app(app))

    created = client.post(
        "/api/runs",
        json={
            "raw_input": "做一个小红书",
            "workflow_name": "deliberative_blueprint",
            "workspace_root": str(ws_dir),
            "workspace_mode": "greenfield",
            "sync": True,
        },
    )
    assert created.status_code == 200
    run_id = created.json()["run_id"]

    # Round 0 rulings: HD-1 + CF-1 override
    assert (
        client.post(
            f"/api/runs/{run_id}/command",
            json={
                "action": "ask_and_repair",
                "stage": "align_deliberation",
                "target_id": "human_rulings",
                "message": json.dumps(
                    {
                        "rulings": {
                            "HD-1": {"option_id": "opt-b", "answer": "按页分页加载（每页20条）"}
                        }
                    },
                    ensure_ascii=False,
                ),
            },
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/api/runs/{run_id}/command",
            json={
                "action": "ask_and_repair",
                "stage": "align_deliberation",
                "target_id": "CF-1",
                "message": json.dumps(
                    {"conflict_id": "CF-1", "override": "首版保留收藏按钮与我的收藏列表页"},
                    ensure_ascii=False,
                ),
            },
        ).status_code
        == 200
    )

    # Trigger Round 1 follow-up; mock LLM tries to reuse HD-1 and CF-1 -> must become HD-2 / RC-2
    r2 = client.post(
        f"/api/runs/{run_id}/command",
        json={
            "action": "ask_and_repair",
            "stage": "align_deliberation",
            "target_id": None,
            "message": "请增加按点赞数排序的热榜视图",
        },
    )
    assert r2.status_code == 200
    proj_r2 = r2.json()["projection"]
    rounds = proj_r2["deliberation"]["stage1"]["four_agent"]["rounds"]
    assert len(rounds) == 2
    r2_decision_id = rounds[1]["pending_decisions"][0]["decision_id"]
    r2_conflict_id = rounds[1]["resolved_conflicts"][0]["conflict_id"]
    assert r2_decision_id == "HD-2"
    assert r2_conflict_id == "RC-2"

    # Submitting stale Round 0 ID HD-1 against Round 1 must be rejected (400)
    stale_id_res = client.post(
        f"/api/runs/{run_id}/command",
        json={
            "action": "ask_and_repair",
            "stage": "align_deliberation",
            "target_id": "human_rulings",
            "message": json.dumps({"rulings": {"HD-1": {"answer": "过期"}}}, ensure_ascii=False),
        },
    )
    assert stale_id_res.status_code == 400

    # Submitting Round 1 ruling on HD-2 with exact round_index + spec_hash must preserve R0 rulings
    r2_ruling = client.post(
        f"/api/runs/{run_id}/command",
        json={
            "action": "ask_and_repair",
            "stage": "align_deliberation",
            "target_id": "human_rulings",
            "message": json.dumps(
                {
                    "round_index": 1,
                    "spec_hash": proj_r2["spec"]["content_hash"],
                    "rulings": {
                        "HD-2": {"option_id": "opt-a", "answer": "热榜按近7天点赞数排序"}
                    },
                },
                ensure_ascii=False,
            ),
        },
    )
    assert r2_ruling.status_code == 200
    latest_prompt = ruling_prompts[-1]
    assert "HISTORICAL LOCKED ALIGNMENT & PRIOR-ROUND RULINGS" in latest_prompt
    assert "按页分页加载（每页20条）" in latest_prompt
    assert "首版保留收藏按钮与我的收藏列表页" in latest_prompt
    assert "热榜按近7天点赞数排序" in latest_prompt

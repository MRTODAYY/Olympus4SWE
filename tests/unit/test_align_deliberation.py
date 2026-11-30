"""Tests for Stage 1 multi-perspective deliberation, drivers, and read-only boundary."""

from __future__ import annotations

import json
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import olympus.core.contracts as c
import olympus.graph.loader as gl
import olympus.harness.driver as hd
import olympus.providers.base as pb
from olympus.core.store import RunStore
from olympus.graph.engine import run_graph
from olympus.stages.align import AlignStage


def _seed() -> c.GoalSpec:
    crit = c.AcceptanceCriterion(
        id="AC-1", pattern=c.EarsPattern.EVENT_DRIVEN, condition="打开首页", outcome="返回20条"
    )
    req = c.RequirementItem(id="R1", actor="读者", description="浏览信息流", ears_criteria=[crit])
    return c.GoalSpec(
        goal="构建图文笔记社区", deliverable_kind=c.DeliverableKind.WEB_APP,
        observable_surfaces=["Web"], actors=["读者"], test_seams=["GET /api/feed"],
        requirements=[req], out_of_scope=["私信"], status=c.SpecStatus.AWAITING_HUMAN,
    )


def _role(msgs: Sequence[pb.ChatMessage]) -> str:
    joined = "\n".join(m.content for m in msgs)
    return next(p for p in ("product", "engineering", "qa") if f"perspective='{p}'" in joined)


def _setup(tmp: Path, *, responder: Any = None, **kw: Any) -> tuple[RunStore, str, AlignStage]:
    store = RunStore(tmp / "olympus.db")
    rid = store.create_run(title="t", workflow_name="deliberative_blueprint")
    store.save_spec(rid, _seed(), actor="align")
    prov = pb.MockLLMProvider(responder=responder)
    return store, rid, AlignStage(
        store=store, provider=prov, workspace_root=tmp, trace_dir=tmp / "runs", **kw
    )


def _j(**kw: object) -> str:
    return json.dumps({"notes": [], **kw})


_PAYLOADS = {
    "product": _j(
        notes=[{"id": "N1", "perspective": "product", "severity": "warning",
                "summary": "Publisher onboarding flow is missing from core scope"}],
        choices=[{"choice_id": "CH1", "question": "是否开放注册？", "options": ["自助", "预置"]}],
    ),
    "qa": _j(notes=[{"id": "N2", "perspective": "qa", "severity": "blocking",
                     "summary": "Missing publisher onboarding flow in core scope!",
                     "evidence_refs": ["docs/spec.md:7"]}]),
    "engineering": _j(code_conflicts=[{"conflict_id": "CF1", "summary": "Router freezes /api/feed",
                                       "evidence_refs": ["app/r.py:31"], "blocking": True}]),
}


def test_stage1_deliberation_dedupes_fuses_blockers_and_resynthesizes(tmp_path: Path) -> None:
    def responder(msgs: Sequence[pb.ChatMessage], _t: Sequence[pb.ToolSpec]) -> pb.LLMResponse:
        if "Requirements Alignment Architect" in msgs[0].content:
            fused = _seed().model_copy(
                update={"goal": "图文社区（预置）", "test_seams": ["GET /api/v2/feed"]}
            )
            return pb.LLMResponse(content=fused.model_dump_json())
        assert "CritiqueOutput" in msgs[0].content
        return pb.LLMResponse(content=_PAYLOADS[_role(msgs)])

    store, rid, stage = _setup(tmp_path, responder=responder)
    up = stage.critique_spec(run_id=rid, aggregate=True)
    assert {n.id for n in up.minority_notes} == {"N1", "N2", "CF1"}
    assert [a.id for a in up.open_ambiguities] == ["CH1"]
    assert set(up.unresolved_blockers()) == {"ambiguity:CH1", "critique:N2", "critique:CF1"}

    s = json.loads((tmp_path / "runs" / rid / "deliberation-align.json").read_text("utf-8"))
    assert s["stage"] == "align_deliberation" and s["suppressed_duplicates"] == 1
    assert s["merged_notes"][0]["severity"] == "blocking"
    assert s["choices"][0]["choice_id"] == "CH1"
    assert s["code_conflicts"][0]["conflict_id"] == "CF1"
    assert [e.event_type for e in store.list_events(rid) if e.event_type.startswith("delib")] == [
        "deliberation.round_started", "deliberation.round_completed",
    ]
    cl = stage.apply_clarifications(
        run_id=rid, answers={"CH1": "预置"}, resolutions={"N2": "预置", "CF1": "/api/v2/feed"}
    )
    res = stage.resynthesize_after_clarification(run_id=rid, raw_goal="图文", strict_canonical=True)
    assert not cl.unresolved_blockers() and res.test_seams == ["GET /api/v2/feed"]


def test_critique_without_deliberation_stays_compatible_and_yaml_opts_in(tmp_path: Path) -> None:
    store, run1, stage = _setup(
        tmp_path, responder=lambda m, _t: pb.LLMResponse(content=_PAYLOADS[_role(m)])
    )
    legacy = stage.critique_spec(run_id=run1)
    assert [n.id for n in legacy.minority_notes] == ["N1", "N2"] and not legacy.open_ambiguities
    assert not [e for e in store.list_events(run1) if e.event_type.startswith("deliberation.")]
    wf = gl.WorkflowDefinition.model_validate({
        "name": "opt_in",
        "nodes": [{"name": "critic", "type": "critic_parallel", "params": {"deliberation": True}}],
        "edges": [{"source": "START", "target": "critic"}, {"source": "critic", "target": "END"}],
    })
    run2 = store.create_run(title="optin", workflow_name="opt_in")
    store.save_spec(run2, _seed(), actor="align")
    rt = gl.WorkflowRuntime(
        store=store, workspace_root=tmp_path, artifacts_root=tmp_path / "r", provider=stage.provider
    )
    assert run_graph(gl.build_graph(wf), {"run_id": run2, "_runtime": rt})["route"] == "blocked"
    assert any(e.event_type == "deliberation.round_completed" for e in store.list_events(run2))


def test_heterogeneous_role_drivers_and_read_only_hard_boundary(tmp_path: Path) -> None:
    seen: dict[str, str | None] = {}

    class _Recorder:
        name, records_usage_internally = "recorder", True

        def run_turn(self, req: hd.DriverTurnRequest, **kw: object) -> hd.TurnOutcome:
            del kw
            seen[req.actor] = req.model
            return hd.TurnOutcome(
                completed=True, stop_reason="done", final_content='{"notes":[]}', steps_taken=1
            )

    drivers = hd.ExecutionDriversConfig(
        stage_driver="recorder@default",
        role_drivers={"critic:product": "recorder@gpt-5-mini", "critic:qa": "recorder@sonnet"},
    )
    _, run1, stage1 = _setup(
        tmp_path, execution_drivers=drivers,
        driver_registry=hd.DriverRegistry({"recorder": _Recorder()}),
    )
    stage1.critique_spec(run_id=run1, aggregate=True)
    assert seen == {
        "align:critic-product": "gpt-5-mini", "align:critic-engineering": "default",
        "align:critic-qa": "sonnet",
    }

    target = tmp_path / "src" / "existing.py"
    target.parent.mkdir(parents=True)
    target.write_text("VALUE = 1\n", encoding="utf-8")
    exposed, blocked = [], []

    calls: dict[str, tuple[str, dict[str, Any]]] = {
        "product": ("write_file", {"path": "p.py", "content": "x"}),
        "qa": ("edit_file", {"path": "src/existing.py", "old_string": "1"}),
        "engineering": ("run_bash", {"command": "echo x > p.txt"}),
    }

    def malicious(msgs: Sequence[pb.ChatMessage], tools: Sequence[pb.ToolSpec]) -> pb.LLMResponse:
        exposed.append({t.name for t in tools})
        if tool_msgs := [m for m in msgs if m.role == "tool"]:
            blocked.extend(m.content for m in tool_msgs)
            return pb.LLMResponse(content='{"notes": [], "choices": [], "code_conflicts": []}')
        fn, raw = calls[_role(msgs)]
        args = {**raw, "new_string": "2"} if fn == "edit_file" else raw
        return pb.LLMResponse(content="", tool_calls=[pb.ToolCall(id="t", name=fn, arguments=args)])

    _, run2, stage2 = _setup(tmp_path, responder=malicious)
    stage2.critique_spec(run_id=run2, aggregate=True)
    assert all(n <= {"read_file", "glob_files", "grep_files"} for n in exposed)
    assert len(blocked) == 3 and all("BLOCKED:" in r and "read-only" in r for r in blocked)
    assert not (tmp_path / "p.py").exists() and not (tmp_path / "p.txt").exists()
    assert target.read_text(encoding="utf-8") == "VALUE = 1\n"

"""Contract and gate-policy tests for the deliberation layer (#224 PR 1)."""

from __future__ import annotations

from pathlib import Path

import pytest
from pydantic import ValidationError

import olympus.core.contracts as c
import olympus.graph.loader as gl
from olympus.core.store import RunStore
from olympus.graph.engine import run_graph
from olympus.providers.base import MockLLMProvider

_REQ = c.RequirementItem(
    id="R1", actor="client", description="post",
    ears_criteria=[c.AcceptanceCriterion(
        id="AC1", pattern=c.EarsPattern.EVENT_DRIVEN, condition="post", outcome="201"
    )],
)


def _route(oid: str, paths: list[str], seams: list[str] | None = None) -> c.RouteOption:
    return c.RouteOption(
        option_id=oid, constraint_axis="minimal_diff", summary="r", target_paths=paths,
        key_seams=seams or [], assumptions=["sync"], estimated_blast_radius="small",
    )


def _ch(
    cid: str, kind: c.ChallengeKind = "risk",
    sev: c.CritiqueSeverity = c.CritiqueSeverity.WARNING, refs: list[str] | None = None,
) -> c.ChallengeItem:
    return c.ChallengeItem(
        challenge_id=cid, target_option_id="o1", kind=kind, severity=sev, summary="concern",
        evidence_refs=refs or [], affected_premise="single process" if kind == "risk" else None,
    )


def _note(nid: str, *, blk: bool = False, msg: str = "x", ref: str | None = None) -> c.CritiqueNote:
    sev = c.CritiqueSeverity.BLOCKING if blk else c.CritiqueSeverity.WARNING
    return c.CritiqueNote(
        id=nid, perspective=c.CritiquePerspective.QA, severity=sev,
        summary=msg, evidence_refs=[ref] if ref else [],
    )


def test_deliberation_models_and_anti_handwaving() -> None:
    assert c.RepoContextBrief(summary="SQLite WAL", relevant_paths=["src/store.py"]).summary
    rb: dict[str, object] = {"option_id": "o1", "constraint_axis": "clean_seam", "summary": "s"}
    cb: dict[str, object] = {"challenge_id": "c", "target_option_id": "o1", "summary": "x"}
    dp: dict[str, object] = {"divergence_id": "d", "axis": "s", "statement": "x"}
    for cls, kw in (
        (c.RouteOption, {**rb, "target_paths": [" "]}),
        (c.RouteOption, {**rb, "target_paths": ["a.py"], "invalidated": True}),
        (c.ChallengeItem, {**cb, "kind": "risk", "affected_premise": ""}),
        (c.DivergencePoint, {**dp, "option_ids": ["o1", "o1"]}),
        (c.ChallengeResponse, {"challenge_id": "c1", "decision": "revised"}),
        (c.ChallengeResponse, {"challenge_id": "c1", "decision": "accepted_tradeoff"}),
        (c.DissentDispositionRecord, {"challenge_id": "c1", "disposition": "adopt", "reason": " "}),
        (c.OptionRevision, {"option_id": "o1", "target_paths": ["a.py"], "invalidated": True}),
    ):
        with pytest.raises(ValidationError):
            cls(**kw)  # type: ignore[operator]
    for bad in ([], ["src/a.py"], ["/abs/a.py:4"], ["../a.py:2"], ["a.py:9-3"], ["a.py:0"]):
        with pytest.raises(ValidationError):
            _ch("c1", kind="fact_verification", refs=bad)
    fact = _ch("c4", kind="fact_verification", refs=["src/app.py:12-18"])
    div = c.DivergencePoint(**dp, option_ids=["o1", "o2"])  # type: ignore[arg-type]
    rev = c.DeliberationReview(challenges=[fact], divergences=[div])
    assert fact.fact_verified and len(rev.divergences) == 1

    prev, chs = _route("o1", ["src/a.py"], ["SeamA"]), [_ch("c1"), _ch("c2")]
    r1 = c.ChallengeResponse(challenge_id="c1", decision="revised", diff_summary="prose")
    same = c.OptionRevision(
        option_id="o1", target_paths=["./src/a.py"], key_seams=["SeamA"],
        assumptions=["sync"], responses=[r1],
    )
    errs = c.validate_revision_answers(same, chs, previous=prev)
    assert any("c2" in v for v in errs) and any("structural" in v for v in errs)
    r2 = c.ChallengeResponse(challenge_id="c2", decision="accepted_tradeoff", claimed_tradeoff="h")
    ok = same.model_copy(update={"target_paths": ["src/a.py", "src/b.py"], "responses": [r1, r2]})
    assert c.validate_revision_answers(ok, chs, previous=prev) == []

    n1 = _note("n1", msg="Publisher onboarding flow is missing from core scope")
    n2 = _note("n2", blk=True, msg="Missing publisher onboarding flow in core scope!", ref="a:7")
    merged, sup = c.merge_critique_notes([n1, n2])
    assert sup == 1 and len(merged) == 1
    assert merged[0].severity == c.CritiqueSeverity.BLOCKING and merged[0].evidence_refs == ["a:7"]
    routes = [_route("o1", ["./s.py"]), _route("o2", ["s.py"]), _route("o3", ["b.py"], ["G"])]
    assert c.detect_near_duplicate_routes(routes) == [("o1", "o2")]
    blk = _ch("c1", sev=c.CritiqueSeverity.BLOCKING)
    disp = blk.model_copy(update={"challenge_id": "c2", "disposition": "accept_risk"})
    f2 = _ch("c3", kind="fact_verification", refs=["src/s.py:9"])
    assert c.pending_blocking_challenge_ids([blk, disp, f2]) == ["c1"]
    assert c.unresolved_fact_challenge_ids([blk, disp, f2]) == ["c3"]
    assert c.DirectionDecision(spec_hash="sha256:1", selected_option_id="o1").content_hash


def test_design_spec_refs_and_stage_gate_policy(tmp_path: Path) -> None:
    props = c.DesignSpec.model_json_schema()["properties"]
    assert "selected_option_id" not in props and "decision_ref" not in props
    m_kw = {"id": "m1", "name": "C", "responsibility": "n", "requirement_refs": ["R1"]}
    base = c.DesignSpec(
        spec_id="s1", spec_hash="sha256:1", architecture_summary="Cohesive.",
        modules=[c.DesignModule(**m_kw, target_paths=["a"])],  # type: ignore[arg-type]
        shared_invariants=[c.GlobalInvariant(id="I1", category="validation", rule="strict")],
        execution_strategy=c.ExecutionStrategy.SERIAL_HANDOFF, strategy_rationale="Cohesive.",
    )
    assert "selected_option_id" not in base.model_dump(mode="json")
    bound = base.model_copy(update={"selected_option_id": "opt_min", "decision_ref": "dec-1"})
    assert bound.content_hash != base.content_hash and "opt_min" in bound.to_markdown()
    cl = bound.model_copy(update={"selected_option_id": None, "decision_ref": None})
    assert cl.content_hash == base.content_hash

    yp = tmp_path / "p.yaml"
    yp.write_text(
        "name: p\nnodes: [{name: gs, type: human_gate, params: {gate: spec}}]\n"
        "edges: [{source: START, target: gs}, {source: gs, target: END}]\n"
        "gate_policy: {gate_spec: auto_if_clean, gate_direction: auto_if_clean, gate_plan: auto}\n",
        encoding="utf-8",
    )
    loaded = gl.load_workflow(yp)
    assert loaded.gate_policy and loaded.gate_policy.mode_for("design") == "require_human"

    clean = c.GoalSpec(
        goal="Svc", deliverable_kind=c.DeliverableKind.REST_API, observable_surfaces=["HTTP"],
        actors=["client"], test_seams=["POST /notes"], out_of_scope=["fed"], requirements=[_REQ],
    )
    warned = clean.model_copy(update={"minority_notes": [_note("w1")]})
    bad = c.GoalSpec(goal="bad", requirements=[
        c.RequirementItem(id="R1", actor="x", description="x", acceptance_criteria=["y"])
    ])
    rev = c.DeliberationReview(challenges=[_ch("f1", kind="fact_verification", refs=["a.py:1"])])
    summary = c.DeliberationSummary(
        stage="design_deliberation", blocking_notes=[_note("b1", blk=True)],
        choices=[c.DeliberationChoice(choice_id="ch1", question="Pick?")],
    )
    for mode, gate, art, exp in (
        ("require_human", "spec", clean, "await_human"),
        ("auto_if_clean", "spec", clean, "auto_approve"),
        ("auto_if_clean", "spec", warned, "await_human"), ("auto", "spec", warned, "auto_approve"),
        ("auto", "spec", bad, "await_human"), ("auto", "direction", rev, "await_human"),
        ("auto", "direction", summary, "await_human"),
    ):
        assert gl._decide_stage_gate(mode, gate, art, None, "r1") == exp

    store = RunStore(tmp_path / "g.db")
    rid = store.create_run(title="gate", workflow_name="p")
    store.save_spec(rid, warned, actor="align")
    rt = gl.WorkflowRuntime(
        store=store, workspace_root=tmp_path, artifacts_root=tmp_path / "runs",
        provider=MockLLMProvider(), gate_policy=gl.StageGatePolicy(gate_spec="auto_if_clean"),
    )
    out = run_graph(gl.build_graph(loaded), {"run_id": rid, "_runtime": rt})
    assert out["_paused_node"] == "gs"

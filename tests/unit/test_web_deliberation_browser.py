"""Browser regression for Stage 2 deliberation panel and Gate 2a interactions."""

from __future__ import annotations

import importlib
import os
import threading
import time
from pathlib import Path

import pytest
import uvicorn

from olympus.core import contracts as c
from olympus.core.store import RunStore
from olympus.providers.base import LLMResponse, MockLLMProvider
from olympus.stages.deliberation import DesignDeliberationState
from olympus.web.server import AriadneApp, create_fastapi_app
from olympus.web.supervisor import RunSupervisor

playwright = (
    importlib.import_module("playwright.sync_api")
    if os.environ.get("OLYMPUS_REQUIRE_BROWSER_TESTS") == "1"
    else pytest.importorskip("playwright.sync_api")
)


def _seed_stage2_run(store: RunStore, artifacts_root: Path) -> str:
    spec = c.GoalSpec(
        spec_id="spec-delib-ui",
        goal="Build a paginated catalog API",
        requirements=[
            c.RequirementItem(
                id="R1",
                description="List catalog items with cursor",
                acceptance_criteria=["GET /api/items returns cursor-paginated items"],
            )
        ],
        status=c.SpecStatus.CONFIRMED,
    )
    run_id = store.create_run(title="Catalog API", workflow_name="deliberative_blueprint")
    store.save_spec(run_id, spec, actor="align")
    store.record_approval(
        c.ApprovalRecord(
            run_id=run_id,
            target=c.ApprovalTarget.GOAL_SPEC,
            target_id=spec.spec_id,
            target_hash=spec.content_hash,
            decision=c.ApprovalDecision.APPROVED,
            approver="human",
        )
    )
    state = DesignDeliberationState(
        run_id=run_id,
        spec_id=spec.spec_id,
        spec_hash=spec.content_hash,
        repo_brief=c.RepoContextBrief(
            summary="Clean greenfield catalog module",
            relevant_paths=["src/catalog.py"],
            key_seams=["GET /api/items"],
        ),
        options=[
            c.RouteOption(
                option_id="opt-1", constraint_axis="minimal_diff",
                summary="Single-module cursor handler", target_paths=["src/catalog.py"],
                key_seams=["GET /api/items"], tradeoffs=["Tight coupling"],
                estimated_blast_radius="small",
            ),
            c.RouteOption(
                option_id="opt-2", constraint_axis="clean_seam",
                summary="Layered CatalogService and repository",
                target_paths=["src/service.py", "src/repo.py"],
                key_seams=["CatalogService.list"], tradeoffs=["Extra file"],
                estimated_blast_radius="medium",
            ),
        ],
        review=c.DeliberationReview(
            challenges=[
                c.ChallengeItem(
                    challenge_id="CH-1", target_option_id="opt-1", kind="fact_verification",
                    severity=c.CritiqueSeverity.BLOCKING,
                    summary="Handler skips cursor bounds check",
                    evidence_refs=["src/catalog.py:12"],
                )
            ],
            divergences=[
                c.DivergencePoint(
                    divergence_id="DIV-1", axis="layering", option_ids=["opt-1", "opt-2"],
                    statement="Inline handler vs dedicated CatalogService",
                )
            ],
        ),
    )
    run_dir = artifacts_root / run_id
    run_dir.mkdir(parents=True, exist_ok=True)
    (run_dir / "deliberation-design.json").write_text(state.model_dump_json(), encoding="utf-8")
    store.append_event(
        run_id=run_id, stage="design_deliberation", event_type="deliberation.round_completed",
        actor="deliberate_design",
        payload={"stage": "design_deliberation", "round_index": 0, "trigger": "initial"},
    )
    store.set_run_status(run_id, c.RunStatus.AWAITING_HUMAN)
    return run_id


@pytest.fixture
def delib_server(tmp_path: Path):
    repo = tmp_path / "repo"
    repo.mkdir()
    store, artifacts_root = RunStore(tmp_path / "runs.db"), tmp_path / "artifacts"
    run_id = _seed_stage2_run(store, artifacts_root)
    supervisor = RunSupervisor(
        store=store, workspace_root=repo, artifacts_root=artifacts_root,
        provider_builder=lambda _cfg: MockLLMProvider(
            responder=lambda *_a, **_k: LLMResponse(content="{}")
        ),
    )
    app = AriadneApp(
        store=store, workspace_root=repo, artifacts_root=artifacts_root, supervisor=supervisor
    )
    server = uvicorn.Server(
        uvicorn.Config(create_fastapi_app(app), host="127.0.0.1", port=0, log_level="warning")
    )
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    deadline = time.monotonic() + 10.0
    while not server.started:
        assert time.monotonic() <= deadline, "uvicorn server did not start within 10s"
        time.sleep(0.01)
    try:
        yield f"http://127.0.0.1:{server.servers[0].sockets[0].getsockname()[1]}", run_id
    finally:
        server.should_exit = True
        thread.join(timeout=10.0)
        supervisor.shutdown()


def test_stage2_panel_blocks_until_disposition_then_selects_direction(delib_server) -> None:
    url, run_id = delib_server
    expect = playwright.expect
    with playwright.sync_playwright() as runtime:
        chrome = os.environ.get("CHROME_PATH")
        browser = (
            runtime.chromium.launch(executable_path=chrome)
            if chrome
            else runtime.chromium.launch()
        )
        try:
            page = browser.new_page(viewport={"width": 1440, "height": 900})
            page.goto(f"{url}/?run={run_id}&lang=zh#topology")
            panel = page.locator("#delib-stage2")
            expect(panel).to_be_visible()
            ch_card = panel.locator("[data-challenge-id='CH-1']")
            expect(ch_card).to_contain_text("R2 独立审稿 Agent")
            expect(ch_card).to_contain_text("opt-1")
            panel.get_by_role("tab", name="候选路线对照 (2)").click()
            expect(panel.locator("#btn-select-direction")).to_be_disabled()
            panel.get_by_role("tab", name="对抗质疑与分歧 (1 / 1)").click()
            ch_card.get_by_role("button", name="采纳并修复").click()
            expect(ch_card).to_contain_text("已采纳并要求修复")
            panel.get_by_role("tab", name="候选路线对照 (2)").click()
            expect(panel.locator("#btn-select-direction")).to_be_enabled()
            opt2 = panel.locator("[data-option-id='opt-2']")
            opt2.get_by_role("button", name="选为主路线").click()
            panel.locator("#btn-select-direction").click()
            expect(panel).to_contain_text("已选定 opt-2")
        finally:
            browser.close()

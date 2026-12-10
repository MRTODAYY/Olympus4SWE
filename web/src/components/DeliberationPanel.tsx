import { useState } from "react";

import { useT } from "../i18n";
import type { Workbench, WorkbenchState } from "../state/workbench";
import { Stage2DeliberationPanel } from "./Stage2DeliberationPanel";

export function DeliberationPanel({ workbench, state }: { workbench: Workbench; state: WorkbenchState }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const projection = state.projection;
  const stage2 = projection?.deliberation?.stage2 ?? null;
  if (!projection || !stage2) return null;
  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); } finally { setBusy(false); }
  };
  return (
    <div className="delib-shell" id="deliberation-panel" aria-label={t("多体讨论工作台")}>
      <Stage2DeliberationPanel
        stage2={stage2}
        pausedNode={projection.workflow?.current_node || null}
        busy={busy}
        runAction={runAction}
        workbench={workbench}
      />
    </div>
  );
}

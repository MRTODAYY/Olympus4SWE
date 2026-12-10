import { useState } from "react";

import type { DissentDisposition } from "../api/types";
import { useT } from "../i18n";
import { Badge } from "./ui";

const DISPOSITION_LABELS: Record<DissentDisposition, string> = {
  adopt: "已采纳并要求修复",
  accept_risk: "已带风险放行",
  defer_out_of_scope: "已移出本期范围",
};

export function CompactItemActions({
  resolved, disposition, resolutionNote, repairLabel, repairPlaceholder, disabled, onDispose, onRepair,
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
      <div className="delib-row-between">
        {resolved ? (
          <div className="delib-row">
            <Badge variant="ok">{disposition ? t(DISPOSITION_LABELS[disposition]) : t("已处置")}</Badge>
            {resolutionNote ? <span className="card-note">{resolutionNote}</span> : null}
          </div>
        ) : (
          <div className="delib-row">
            <button type="button" className="btn btn-primary delib-btn-sm" disabled={disabled}
              onClick={() => void onDispose("adopt", reason)}>{t("采纳并修复")}</button>
            <button type="button" className="btn delib-btn-sm" disabled={disabled}
              onClick={() => void onDispose("accept_risk", reason)}>{t("已知风险放行")}</button>
            <button type="button" className="btn delib-btn-sm" disabled={disabled}
              onClick={() => void onDispose("defer_out_of_scope", reason)}>{t("移出本期范围")}</button>
            <button type="button" className="btn btn-quiet delib-btn-sm" disabled={disabled}
              onClick={() => setMode((m) => (m === "reason" ? "none" : "reason"))}>{t("备注理由")}</button>
          </div>
        )}
        <button type="button" className="btn btn-quiet delib-btn-sm" disabled={disabled}
          onClick={() => setMode((m) => (m === "repair" ? "none" : "repair"))}>
          {mode === "repair" ? t("收起") : repairLabel}
        </button>
      </div>
      {mode === "reason" && !resolved ? (
        <input type="text" className="field" value={reason} disabled={disabled}
          placeholder={t("可选：填写理由后再点上方处置按钮…")} onChange={(e) => setReason(e.target.value)} />
      ) : null}
      {mode === "repair" ? (
        <div className="delib-row">
          <input type="text" className="field delib-grow" value={repairMsg} disabled={disabled}
            placeholder={repairPlaceholder} onChange={(e) => setRepairMsg(e.target.value)} />
          <button type="button" className="btn btn-primary delib-btn-sm"
            disabled={disabled || !repairMsg.trim()} onClick={() => void submitRepair()}>{t("提交修订")}</button>
        </div>
      ) : null}
    </div>
  );
}

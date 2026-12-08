import { assert, it } from "@effect/vitest";
import { relayActionNeedsApproval, type RelayAction } from "./PlanGatePolicy.ts";

it("requires approval for gated actions even when an allowed class also applies", () => {
  const allowed: RelayAction[] = ["fix", "ui_change", "requested_feature", "approved_plan_step"];
  const gated: RelayAction[] = [
    "outside_approved_plan",
    "install_or_restart",
    "push_to_main",
    "live_data_migration",
    "deletion",
    "new_spend",
  ];
  for (const action of allowed) assert.isFalse(relayActionNeedsApproval([action]));
  for (const action of gated)
    assert.isTrue(relayActionNeedsApproval(["approved_plan_step", action]));
  assert.isTrue(relayActionNeedsApproval([]));
});

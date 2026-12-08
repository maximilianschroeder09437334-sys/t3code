export type RelayAction =
  | "fix"
  | "ui_change"
  | "requested_feature"
  | "approved_plan_step"
  | "outside_approved_plan"
  | "install_or_restart"
  | "push_to_main"
  | "live_data_migration"
  | "deletion"
  | "new_spend";

export const relayActionNeedsApproval = (actions: ReadonlyArray<RelayAction>): boolean =>
  actions.length === 0 ||
  actions.some((action) => {
    switch (action) {
      case "fix":
      case "ui_change":
      case "requested_feature":
      case "approved_plan_step":
        return false;
      default:
        return true;
    }
  });

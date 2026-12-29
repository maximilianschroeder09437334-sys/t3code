import type { HookEvent } from "@t3tools/contracts/hooks";

export const HOOK_EVENT_LABELS: Readonly<Record<HookEvent, string>> = {
  before_file_write: "Before T3 file write",
  before_provider_turn_start: "Before provider starts",
  turn_end: "After agent turn",
  before_github_push: "Before T3 branch push",
  before_browser_action: "Before T3 browser mutation",
  before_tool: "Before provider tool",
  after_tool: "After provider tool",
  resource_start: "Before managed resource use",
  resource_expired: "Resource estimate expired",
  resource_end: "Resource released",
  thread_stalled: "Work obligation stalled",
  usage_updated: "Reported usage changed",
  before_app_launch: "Before registered app launch",
  after_app_launch: "After registered app launch",
  before_handoff: "Before structured handoff",
  handoff_completed: "After verified handoff",
};

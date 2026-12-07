import { createFileRoute } from "@tanstack/react-router";

<<<<<<< ours
// The _chat layout owns ChatView so draft promotion keeps it mounted.
export const Route = createFileRoute("/_chat/$environmentId/$threadId")({
  // `item` reveals one turn item, e.g. a subagent a waiting thread is waiting on.
  validateSearch: (raw: Record<string, unknown>): { item?: string } =>
    typeof raw.item === "string" ? { item: raw.item } : {},
  component: () => null,
});
||||||| base
// The _chat layout owns ChatView so draft promotion keeps it mounted.
export const Route = createFileRoute("/_chat/$environmentId/$threadId")({
  component: () => null,
});
=======
// _chat owns ChatView; omitting component avoids fetching an empty code-split chunk on entry.
export const Route = createFileRoute("/_chat/$environmentId/$threadId")({});
>>>>>>> theirs

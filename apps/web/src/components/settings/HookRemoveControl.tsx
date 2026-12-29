import type { HookDefinition } from "@t3tools/contracts/hooks";
import { Button } from "../ui/button";
import { T, useGT } from "gt-react";

export function HookRemoveControl({
  hook,
  supported,
  disabled,
  onRemove,
}: {
  readonly hook: Pick<HookDefinition, "enabled" | "name">;
  readonly supported: boolean;
  readonly disabled: boolean;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  if (hook.enabled || !supported) return null;
  return (
    <Button
      variant="ghost-destructive"
      size="sm"
      disabled={disabled}
      aria-label={gt`Remove ${{ name: hook.name }}`}
      onClick={onRemove}
    >
      <T>Remove</T>
    </Button>
  );
}

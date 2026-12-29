import * as Schema from "effect/Schema";
import { useId, useRef, useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import {
  HOOK_EVENT_COVERAGE,
  HookRecipe,
  type HookCondition,
} from "@t3tools/contracts/hookAutomation";
import { HookEvent } from "@t3tools/contracts/hooks";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { compileHookRecipe, hookRecipeTemplates } from "@t3tools/shared/hookRecipe";
import { codexHookBridgeConfig } from "@t3tools/shared/hookToolBridge";
import { randomUUID } from "~/lib/utils";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { hookCreateDraft } from "~/state/hooks";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "../ui/number-field";
import { Textarea } from "../ui/textarea";
import { Select, SelectTrigger, SelectValue, SelectPopup, SelectItem } from "../ui/select";
import { Switch } from "../ui/switch";
import { HookFold } from "./HookFold";
import { HOOK_EVENT_LABELS } from "./hookEventLabels";
import { T, Var, useGT } from "gt-react";

const COMPARISON_LABELS = {
  equals: "equals",
  "not-equals": "not equals",
  includes: "includes",
  exists: "exists",
  "at-least": "at least",
  "at-most": "at most",
} satisfies Record<HookCondition["operator"], string>;

type EditableCondition = HookCondition & { readonly uiId: string };
type EditableRecipe = Omit<HookRecipe, "when" | "check"> & {
  readonly when: readonly EditableCondition[];
  readonly check: readonly EditableCondition[];
};
function editableRecipe(recipe: HookRecipe): EditableRecipe {
  return {
    ...recipe,
    when: recipe.when.map((condition) => ({ ...condition, uiId: randomUUID() })),
    check: recipe.check.map((condition) => ({ ...condition, uiId: randomUUID() })),
  };
}

function conditionValue(text: string): string | number | boolean | null {
  try {
    const value: unknown = JSON.parse(text);
    if (
      value === null ||
      typeof value === "number" ||
      typeof value === "boolean" ||
      typeof value === "string"
    )
      return value;
  } catch {
    /* Unquoted text is a string value. */
  }
  return text;
}
function Conditions({
  label,
  conditions,
  onChange,
}: {
  readonly label: string;
  readonly conditions: readonly EditableCondition[];
  readonly onChange: (conditions: readonly EditableCondition[]) => void;
}) {
  const gt = useGT();
  const update = (index: number, patch: Partial<HookCondition>) =>
    onChange(
      conditions.map((condition, i) => (i === index ? { ...condition, ...patch } : condition)),
    );
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-2 text-sm font-medium">{label}</legend>
      {conditions.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {label === "When" ? gt`Every matching event.` : gt`No conditions yet.`}
        </p>
      ) : null}
      {conditions.map((condition, index) => (
        <div key={condition.uiId} className="flex flex-wrap items-center gap-2">
          <div className="min-w-36 flex-1">
            <Input
              aria-label={`${label} field ${index + 1}`}
              placeholder={gt`Payload field, e.g. branch`}
              value={condition.path}
              onChange={(event) => update(index, { path: event.target.value })}
            />
          </div>
          <Select
            value={condition.operator}
            items={COMPARISON_LABELS}
            onValueChange={(operator) => {
              if (operator !== null) update(index, { operator });
            }}
          >
            <SelectTrigger aria-label={`${label} comparison ${index + 1}`} size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {Object.entries(COMPARISON_LABELS).map(([value, text]) => (
                <SelectItem key={value} value={value}>
                  {text}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <div className="min-w-24 flex-1">
            <Input
              aria-label={`${label} value ${index + 1}`}
              placeholder={gt`Value`}
              value={
                typeof condition.value === "string"
                  ? condition.value
                  : JSON.stringify(condition.value ?? "")
              }
              onChange={(event) => update(index, { value: conditionValue(event.target.value) })}
            />
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onChange(conditions.filter((_, i) => i !== index))}
            aria-label={gt`Remove ${{ value: label.toLowerCase() }} condition ${{ value2: index + 1 }}`}
          >
            <T>Remove</T>
          </Button>
        </div>
      ))}
      <div>
        <Button
          variant="outline"
          size="sm"
          disabled={conditions.length >= 20}
          onClick={() =>
            onChange([
              ...conditions,
              { path: "", operator: "equals", value: "", uiId: randomUUID() },
            ])
          }
        >
          <T>Add condition</T>
        </Button>
      </div>
    </fieldset>
  );
}

function RepairLimitField({
  label,
  max,
  step,
  value,
  onChange,
}: {
  readonly label: string;
  readonly max: number;
  readonly step: number;
  readonly value: number;
  readonly onChange: (value: number) => void;
}) {
  const gt = useGT();
  const id = useId();
  const [empty, setEmpty] = useState(false);
  // Clearing the box passes through shorter numbers (300, 30, 3). An emptied box
  // goes back to the number it had before the edit, never to a leftover digit.
  const beforeEdit = useRef(value);
  return (
    <NumberField
      id={id}
      className="w-auto"
      min={1}
      max={max}
      step={step}
      smallStep={1}
      value={empty ? null : value}
      onValueChange={(next) => {
        setEmpty(next === null);
        onChange(next ?? beforeEdit.current);
      }}
      onValueCommitted={(next) => {
        setEmpty(false);
        if (next !== null) beforeEdit.current = next;
      }}
    >
      <label htmlFor={id}>{label}</label>
      <NumberFieldGroup className="w-36">
        <NumberFieldDecrement aria-label={gt`Decrease ${{ label }}`} />
        <NumberFieldInput
          onFocus={() => {
            beforeEdit.current = value;
          }}
        />
        <NumberFieldIncrement aria-label={gt`Increase ${{ label }}`} />
      </NumberFieldGroup>
    </NumberField>
  );
}

export function HookBuilder({
  environmentId,
  projectId,
  scope,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly scope: "project" | "all-projects";
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const [recipe, setRecipe] = useState<EditableRecipe>(() =>
    editableRecipe(hookRecipeTemplates[0]!.recipe),
  );
  const [name, setName] = useState(hookRecipeTemplates[0]!.name);
  const [expert, setExpert] = useState(false);
  const [script, setScript] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const createDraft = useAtomCommand(hookCreateDraft, "save inactive hook draft");
  const canCreate = useAtomValue(hookCreateDraft.permissionAtom(environmentId));
  let generated = "";
  let invalid: string | null = null;
  try {
    generated = compileHookRecipe(decodeRecipe(recipe));
  } catch (error) {
    invalid = error instanceof Error ? error.message : "Complete the recipe fields.";
  }
  const save = async () => {
    if (busy || !canCreate || (!expert && invalid !== null)) return;
    setBusy(true);
    setFeedback(null);
    const result = await createDraft({
      environmentId,
      input: { projectId, scope, name, event: recipe.event, script: expert ? script : generated },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) setFeedback(String(squashAtomCommandFailure(result)));
      return;
    }
    setFeedback(
      "Saved an inactive draft. Review the exact script, event and scope below before approving.",
    );
    onSaved();
  };
  return (
    <div className="flex min-w-0 flex-col gap-5 px-4 py-5">
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">
          <T>Build a hook</T>
        </h3>
        <p className="text-sm text-muted-foreground">
          <T>Start with a template, edit its checks, and save a draft for review.</T>
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {hookRecipeTemplates.map((template) => (
          <Button
            key={template.id}
            variant="outline"
            size="sm-multiline"
            className="max-w-full"
            onClick={() => {
              setRecipe(editableRecipe(template.recipe));
              setName(template.name);
              setExpert(false);
              setFeedback(null);
            }}
          >
            {template.name}
          </Button>
        ))}
      </div>
      <label className="flex flex-col gap-2 text-sm">
        <T>Name</T>
        <Input value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <label className="flex flex-col gap-2 text-sm">
        <T>Event</T>
        <Select
          value={recipe.event}
          items={HOOK_EVENT_LABELS}
          onValueChange={(event) => {
            if (isHookEvent(event)) setRecipe({ ...recipe, event });
          }}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectPopup>
            {HookEvent.literals.map((event) => (
              <SelectItem key={event} value={event}>
                {HOOK_EVENT_LABELS[event]}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </label>
      <p className="text-sm text-muted-foreground" role="note">
        <T>
          Coverage: <Var>{HOOK_EVENT_COVERAGE[recipe.event].level}</Var>.{" "}
          <Var>{HOOK_EVENT_COVERAGE[recipe.event].boundary}</Var>
        </T>
      </p>
      {recipe.event === "before_tool" ||
      recipe.event === "after_tool" ||
      recipe.event.startsWith("resource_") ? (
        <HookFold label={<T>Provider bridge setup and limits</T>}>
          <p className="mt-3 text-sm text-muted-foreground">
            <T>
              Codex must load and trust this exact bridge separately. Merge it with existing hooks;
              review it in Codex /hooks. Hosted tools and unavailable hook servers may bypass it.
              Timer expiry does not prove the native backend ended.
            </T>
          </p>
          <pre className="mt-3 overflow-x-auto whitespace-pre-wrap break-words text-xs">
            {JSON.stringify(codexHookBridgeConfig(), null, 2)}
          </pre>
        </HookFold>
      ) : null}
      <label className="flex items-center justify-between gap-3 text-sm">
        <T>Expert JavaScript</T>
        <Switch
          checked={expert}
          onCheckedChange={(checked) => {
            setExpert(checked);
            if (checked && script === "") setScript(generated);
          }}
        />
      </label>
      {expert ? (
        <label className="flex flex-col gap-2 text-sm">
          <T>Script</T>
          <Textarea
            value={script}
            onChange={(event) => setScript(event.target.value)}
            rows={12}
            spellCheck={false}
          />
        </label>
      ) : (
        <>
          <label className="flex flex-col gap-2 text-sm">
            <T>What it does</T>
            <Input
              value={recipe.description}
              onChange={(event) => setRecipe({ ...recipe, description: event.target.value })}
            />
          </label>
          <Conditions
            label={gt`When`}
            conditions={recipe.when}
            onChange={(when) => setRecipe({ ...recipe, when })}
          />
          <Conditions
            label={gt`Check`}
            conditions={recipe.check}
            onChange={(check) => setRecipe({ ...recipe, check })}
          />
          <label className="flex flex-col gap-2 text-sm">
            <T>If a check fails</T>
            <Select
              value={recipe.onFailure}
              items={{
                block: gt`Block this action`,
                warn: gt`Warn and continue`,
                repair: gt`Repair and verify within limits`,
              }}
              onValueChange={(onFailure) => {
                if (onFailure !== null)
                  setRecipe({
                    ...recipe,
                    onFailure,
                    ...(onFailure === "repair" && recipe.repair === undefined
                      ? {
                          repair: {
                            prompt:
                              "Repair the authorized step and verify the result. Preserve Stop and approval limits.",
                            maxAttempts: 2,
                            deadlineSeconds: 300,
                          },
                        }
                      : {}),
                  });
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="block">
                  <T>Block this action</T>
                </SelectItem>
                <SelectItem value="warn">
                  <T>Warn and continue</T>
                </SelectItem>
                <SelectItem value="repair">
                  <T>Repair and verify within limits</T>
                </SelectItem>
              </SelectPopup>
            </Select>
          </label>
          <label className="flex flex-col gap-2 text-sm">
            <T>Feedback to the agent</T>
            <Textarea
              rows={2}
              value={recipe.message}
              onChange={(event) => setRecipe({ ...recipe, message: event.target.value })}
            />
          </label>
          {recipe.onFailure === "repair" && recipe.repair !== undefined ? (
            <div className="flex flex-col gap-3 text-sm">
              <label className="flex flex-col gap-2">
                <T>Repair instruction</T>
                <Textarea
                  rows={3}
                  value={recipe.repair.prompt}
                  onChange={(event) =>
                    setRecipe({
                      ...recipe,
                      repair: { ...recipe.repair!, prompt: event.target.value },
                    })
                  }
                />
              </label>
              <RepairLimitField
                label={gt`Maximum attempts`}
                max={2}
                step={1}
                value={recipe.repair.maxAttempts}
                onChange={(maxAttempts) =>
                  setRecipe({ ...recipe, repair: { ...recipe.repair!, maxAttempts } })
                }
              />
              <RepairLimitField
                label={gt`Time limit in seconds`}
                max={300}
                step={10}
                value={recipe.repair.deadlineSeconds}
                onChange={(deadlineSeconds) =>
                  setRecipe({ ...recipe, repair: { ...recipe.repair!, deadlineSeconds } })
                }
              />
              {recipe.event === "thread_stalled" ? (
                <label className="flex items-center justify-between gap-3">
                  <T>Resume idle unfinished work</T>
                  <Switch
                    checked={recipe.repair.allowIdleResume === true}
                    onCheckedChange={(allowIdleResume) =>
                      setRecipe({ ...recipe, repair: { ...recipe.repair!, allowIdleResume } })
                    }
                  />
                </label>
              ) : null}
              <span className="text-muted-foreground">
                <T>Human Stop, questions, queues, permissions and usage limits always win.</T>
              </span>
            </div>
          ) : null}
          <HookFold label={<T>Review generated script</T>}>
            <pre className="mt-3 overflow-x-auto whitespace-pre-wrap break-words text-xs">
              {generated}
            </pre>
          </HookFold>
        </>
      )}
      {invalid !== null && !expert ? (
        <p role="alert" className="text-sm text-destructive">
          {invalid}
        </p>
      ) : null}
      {feedback !== null ? (
        <p role="status" className="text-sm">
          {feedback}
        </p>
      ) : null}
      <div>
        <Button
          disabled={
            busy ||
            !canCreate ||
            name.trim() === "" ||
            (expert ? script.trim() === "" : invalid !== null)
          }
          onClick={() => void save()}
        >
          {busy ? gt`Saving draft…` : gt`Save inactive draft`}
        </Button>
      </div>
    </div>
  );
}

const decodeRecipe = Schema.decodeSync(HookRecipe);

const isHookEvent = Schema.is(HookEvent);

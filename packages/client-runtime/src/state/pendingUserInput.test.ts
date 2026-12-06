import { describe, expect, it } from "vite-plus/test";

import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  resolvePendingUserInputAnswer,
  setPendingUserInputCustomAnswer,
  surveyRootRequestId,
  togglePendingUserInputOptionSelection,
} from "./pendingUserInput.ts";

const singleSelectQuestion = {
  id: "scope",
  header: "Scope",
  question: "What should the plan target first?",
  options: [
    { label: "Orchestration-first", description: "Focus on orchestration first" },
    { label: "Node.js", description: "Reuse TypeScript" },
  ],
  multiSelect: false,
} as const;

const nativeChoiceQuestion = {
  id: "result",
  header: "Result",
  question: "Which result should be used?",
  options: [
    { value: " first\t", label: "Result", description: "First result" },
    { value: "second", label: "Result", description: "Second result" },
  ],
  allowCustomAnswer: false,
  multiSelect: false,
} as const;

describe("resolvePendingUserInputAnswer", () => {
  it("preserves exact editor text, including a deliberately cleared answer", () => {
    const question = { ...singleSelectQuestion, initialAnswer: "  Proposed message\n" };
    expect(resolvePendingUserInputAnswer(question, { customAnswer: question.initialAnswer })).toBe(
      question.initialAnswer,
    );
    expect(resolvePendingUserInputAnswer(question, { customAnswer: "  Edited message\n\n" })).toBe(
      "  Edited message\n\n",
    );
    expect(resolvePendingUserInputAnswer(question, { customAnswer: "" })).toBe("");
    expect(resolvePendingUserInputAnswer(question, { customAnswer: " \n" })).toBe(" \n");
    expect(
      setPendingUserInputCustomAnswer(
        question,
        { selectedOptionValues: ["Orchestration-first"] },
        "",
      ),
    ).toEqual({ customAnswer: "" });
  });

  it("appends a custom answer to the selected options", () => {
    expect(
      resolvePendingUserInputAnswer(singleSelectQuestion, {
        selectedOptionValues: ["Orchestration-first"],
        customAnswer: "Keep the existing envelope for one release",
      }),
    ).toBe("Orchestration-first. Note: Keep the existing envelope for one release");
  });

  it("does not replace a required choice with a custom answer", () => {
    expect(
      resolvePendingUserInputAnswer(nativeChoiceQuestion, {
        selectedOptionValues: ["second"],
        customAnswer: "Use another result",
      }),
    ).toBe("second");
  });

  it("does not submit labels or unknown values when an option has a value", () => {
    expect(
      resolvePendingUserInputAnswer(nativeChoiceQuestion, {
        selectedOptionValues: ["Result", "unknown"],
      }),
    ).toBeNull();
  });

  it("matches a label only for an option without a value", () => {
    expect(
      resolvePendingUserInputAnswer(singleSelectQuestion, { selectedOptionValues: [" Node.js "] }),
    ).toBe("Node.js");
  });

  it("lets an optional text question stay blank", () => {
    const textQuestion = { id: "notes", options: [] };
    expect(resolvePendingUserInputAnswer({ ...textQuestion, required: false }, undefined)).toBe("");
    expect(
      resolvePendingUserInputAnswer({ ...textQuestion, required: false }, { customAnswer: " " }),
    ).toBe("");
    expect(resolvePendingUserInputAnswer(textQuestion, { customAnswer: " " })).toBeNull();
    expect(
      resolvePendingUserInputAnswer({ ...textQuestion, required: true }, { customAnswer: "" }),
    ).toBeNull();
  });

  it("accepts ready attachment-only answers while preserving selected options", () => {
    expect(resolvePendingUserInputAnswer(singleSelectQuestion, { attachmentCount: 1 })).toBe("");
    expect(
      resolvePendingUserInputAnswer(singleSelectQuestion, {
        attachmentCount: 1,
        selectedOptionValues: ["Node.js"],
      }),
    ).toBe("Node.js");
    expect(
      resolvePendingUserInputAnswer(singleSelectQuestion, {
        attachmentCount: 1,
        attachmentsBlocked: true,
      }),
    ).toBeNull();
    expect(
      resolvePendingUserInputAnswer(
        { ...singleSelectQuestion, allowCustomAnswer: false },
        { attachmentCount: 1 },
      ),
    ).toBeNull();
  });
});

describe("togglePendingUserInputOptionSelection", () => {
  it("selects and removes options with the same label independently", () => {
    const question = { ...nativeChoiceQuestion, multiSelect: true };
    const firstSelected = togglePendingUserInputOptionSelection(question, undefined, " first\t");
    const bothSelected = togglePendingUserInputOptionSelection(question, firstSelected, "second");

    expect(buildPendingUserInputAnswers([question], { result: bothSelected })).toEqual({
      result: [" first\t", "second"],
    });

    const secondSelected = togglePendingUserInputOptionSelection(
      question,
      bothSelected,
      " first\t",
    );
    expect(buildPendingUserInputAnswers([question], { result: secondSelected })).toEqual({
      result: ["second"],
    });
  });

  it("submits raw option values and leaves the draft alone for an unknown option", () => {
    const first = togglePendingUserInputOptionSelection(
      nativeChoiceQuestion,
      undefined,
      " first\t",
    );
    expect(isPendingUserInputOptionSelected(nativeChoiceQuestion, first, " first\t")).toBe(true);
    expect(isPendingUserInputOptionSelected(nativeChoiceQuestion, first, "second")).toBe(false);
    expect(buildPendingUserInputAnswers([nativeChoiceQuestion], { result: first })).toEqual({
      result: " first\t",
    });
    expect(togglePendingUserInputOptionSelection(nativeChoiceQuestion, first, "Result")).toBe(
      first,
    );
  });
});

describe("deselecting a single-select option", () => {
  it("clears the selection when the selected option is pressed again and keeps the note", () => {
    const picked = togglePendingUserInputOptionSelection(
      singleSelectQuestion,
      undefined,
      "Node.js",
    );
    expect(isPendingUserInputOptionSelected(singleSelectQuestion, picked, "Node.js")).toBe(true);

    const cleared = togglePendingUserInputOptionSelection(singleSelectQuestion, picked, "Node.js");
    expect(isPendingUserInputOptionSelected(singleSelectQuestion, cleared, "Node.js")).toBe(false);
    expect(resolvePendingUserInputAnswer(singleSelectQuestion, cleared)).toBeNull();

    const noted = setPendingUserInputCustomAnswer(singleSelectQuestion, picked, "my note");
    const clearedWithNote = togglePendingUserInputOptionSelection(
      singleSelectQuestion,
      noted,
      "Node.js",
    );
    expect(clearedWithNote).toEqual({ customAnswer: "my note" });
    expect(resolvePendingUserInputAnswer(singleSelectQuestion, clearedWithNote)).toBe("my note");
  });

  it("still switches to a different option and can select again after clearing", () => {
    const first = togglePendingUserInputOptionSelection(singleSelectQuestion, undefined, "Node.js");
    const other = togglePendingUserInputOptionSelection(
      singleSelectQuestion,
      first,
      "Orchestration-first",
    );
    expect(other.selectedOptionValues).toEqual(["Orchestration-first"]);
    const cleared = togglePendingUserInputOptionSelection(
      singleSelectQuestion,
      other,
      "Orchestration-first",
    );
    expect(
      togglePendingUserInputOptionSelection(singleSelectQuestion, cleared, "Node.js")
        .selectedOptionValues,
    ).toEqual(["Node.js"]);
  });
});

describe("setPendingUserInputCustomAnswer", () => {
  it("rejects arbitrary text when the provider only accepts offered options", () => {
    expect(setPendingUserInputCustomAnswer(nativeChoiceQuestion, undefined, "Other")).toEqual({});
    expect(
      buildPendingUserInputAnswers([nativeChoiceQuestion], { result: { customAnswer: "Other" } }),
    ).toBeNull();
    expect(
      buildPendingUserInputAnswers([nativeChoiceQuestion], {
        result: { selectedOptionValues: ["second"], customAnswer: "stale draft" },
      }),
    ).toEqual({ result: "second" });
  });
});

describe("option selection combined with a free note", () => {
  const multiQuestion = { ...singleSelectQuestion, multiSelect: true };

  it("sends the selected labels followed by the note", () => {
    const selected = togglePendingUserInputOptionSelection(multiQuestion, undefined, "Node.js");
    const both = togglePendingUserInputOptionSelection(
      multiQuestion,
      selected,
      "Orchestration-first",
    );
    const withNote = setPendingUserInputCustomAnswer(multiQuestion, both, "  keep it small  ");

    expect(resolvePendingUserInputAnswer(multiQuestion, withNote)).toBe(
      "Node.js, Orchestration-first. Note: keep it small",
    );
    expect(isPendingUserInputOptionSelected(multiQuestion, withNote, "Node.js")).toBe(true);
    expect(
      resolvePendingUserInputAnswer(singleSelectQuestion, {
        selectedOptionValues: ["Node.js"],
        customAnswer: "but no Express",
      }),
    ).toBe("Node.js. Note: but no Express");
  });

  it("keeps the note when an option is picked and the option when a note is typed", () => {
    const noted = setPendingUserInputCustomAnswer(singleSelectQuestion, undefined, "my note");
    const picked = togglePendingUserInputOptionSelection(singleSelectQuestion, noted, "Node.js");
    expect(picked).toEqual({ customAnswer: "my note", selectedOptionValues: ["Node.js"] });
    expect(setPendingUserInputCustomAnswer(singleSelectQuestion, picked, "longer note")).toEqual({
      customAnswer: "longer note",
      selectedOptionValues: ["Node.js"],
    });
    expect(setPendingUserInputCustomAnswer(singleSelectQuestion, picked, "")).toEqual({
      customAnswer: "",
      selectedOptionValues: ["Node.js"],
    });
  });

  it("uses the option label for options that carry a separate value", () => {
    const question = { ...nativeChoiceQuestion, allowCustomAnswer: true };
    expect(
      resolvePendingUserInputAnswer(question, {
        selectedOptionValues: ["second"],
        customAnswer: "why",
      }),
    ).toBe("Result. Note: why");
  });

  it("still sends the note alone, or the options alone", () => {
    expect(resolvePendingUserInputAnswer(singleSelectQuestion, { customAnswer: "just text" })).toBe(
      "just text",
    );
    expect(
      resolvePendingUserInputAnswer(multiQuestion, { selectedOptionValues: ["Node.js"] }),
    ).toEqual(["Node.js"]);
  });

  it("keeps a suggested answer exclusive with the options", () => {
    const question = { ...singleSelectQuestion, initialAnswer: "Suggested" };
    const picked = togglePendingUserInputOptionSelection(
      question,
      { customAnswer: "Suggested" },
      "Node.js",
    );
    expect(picked).toEqual({ customAnswer: "", selectedOptionValues: ["Node.js"] });
    expect(
      isPendingUserInputOptionSelected(question, { ...picked, customAnswer: "Edited" }, "Node.js"),
    ).toBe(false);
  });
});

const compatQuestion = {
  id: "compat",
  header: "Compat",
  question: "How strict should compatibility be?",
  options: [{ label: "Keep current envelope", description: "Preserve current wire format" }],
  multiSelect: false,
} as const;

describe("buildPendingUserInputAnswers", () => {
  it("returns a canonical answer map for complete prompts", () => {
    expect(
      buildPendingUserInputAnswers([singleSelectQuestion, compatQuestion], {
        scope: { selectedOptionValues: ["Orchestration-first"] },
        compat: { customAnswer: "Keep the current envelope for one release window" },
      }),
    ).toEqual({
      scope: "Orchestration-first",
      compat: "Keep the current envelope for one release window",
    });
  });
});

it.each([
  ["single-select", singleSelectQuestion, ["Orchestration-first"], '"Orchestration-first"'],
  [
    "multi-select",
    {
      ...singleSelectQuestion,
      multiSelect: true,
      options: [{ label: "Server" }, { label: "Web" }],
    },
    ["Server", "Web"],
    '["Server","Web"]',
  ],
])("sends a %s answer to a question with the id __proto__", (_kind, question, selected, json) => {
  const answers = buildPendingUserInputAnswers(
    [
      { ...question, id: "__proto__" },
      { ...singleSelectQuestion, id: "name" },
    ],
    {
      ["__proto__"]: { selectedOptionValues: selected },
      name: { selectedOptionValues: ["Orchestration-first"] },
    },
  );

  expect(JSON.stringify(answers)).toBe(`{"__proto__":${json},"name":"Orchestration-first"}`);
});

it("maps a waiting survey back to the id it was hidden under", () => {
  expect(surveyRootRequestId("request:1:waiting")).toBe("request:1");
  expect(surveyRootRequestId("request:1")).toBe("request:1");
});

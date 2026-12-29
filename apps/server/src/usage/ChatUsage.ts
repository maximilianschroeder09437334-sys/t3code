import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import {
  type ChatUsage as ChatUsageResult,
  type ChatUsageByModel,
  type ChatUsageByProject,
  type ChatUsageByThread,
  type ChatUsageInput,
  type ChatUsageTotals,
  ChatUsageReadError,
} from "@t3tools/contracts/chatUsage";
import { UsageService } from "./UsageService.ts";

export interface ChatUsageCost {
  readonly threadId: string;
  readonly projectId: string;
  readonly provider: string;
  readonly costUsd: number | null;
}

export class ChatUsage extends Context.Service<
  ChatUsage,
  {
    readonly read: (input: ChatUsageInput) => Effect.Effect<ChatUsageResult, ChatUsageReadError>;
    readonly readCosts: (input: {
      readonly sinceTime?: string | undefined;
    }) => Effect.Effect<ReadonlyArray<ChatUsageCost>, ChatUsageReadError>;
  }
>()("t3/usage/ChatUsage") {}

interface UsageRow {
  readonly thread_id: string;
  readonly project_id: string;
  readonly thread_title: string;
  readonly project_title: string | null;
  readonly deleted_at: string | null;
  readonly provider: string;
  readonly model: string;
  readonly turns: number;
  readonly unreported_turns: number;
  readonly input_tokens: number;
  readonly cached_input_tokens: number;
  readonly output_tokens: number;
  readonly other_input_tokens: number;
  readonly other_output_tokens: number;
}

type MutableTotals = { -readonly [K in keyof ChatUsageTotals]: ChatUsageTotals[K] };

const emptyTotals = (): MutableTotals => ({
  inputTokens: 0,
  cachedInputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  turns: 0,
  unreportedTurns: 0,
});

function addRow(totals: MutableTotals, row: UsageRow, costUsd: number | null) {
  totals.inputTokens += row.input_tokens;
  totals.cachedInputTokens += row.cached_input_tokens;
  totals.outputTokens += row.output_tokens;
  totals.totalTokens += row.input_tokens + row.output_tokens;
  totals.turns += row.turns;
  totals.unreportedTurns += row.unreported_turns;
  if (costUsd !== null) totals.costUsd = (totals.costUsd ?? 0) + costUsd;
}

const byUsageDesc = (
  a: { readonly totals: ChatUsageTotals },
  b: { readonly totals: ChatUsageTotals },
) =>
  (b.totals.costUsd ?? 0) - (a.totals.costUsd ?? 0) || b.totals.totalTokens - a.totals.totalTokens;

const normalizeTime = (value: string | undefined) =>
  value === undefined
    ? Effect.undefined
    : Effect.fromOption(DateTime.make(value)).pipe(
        Effect.map(DateTime.formatIso),
        Effect.mapError(() => new ChatUsageReadError({ cause: `Invalid time: ${value}` })),
      );

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const usage = yield* UsageService;

  const priced = Effect.fn("ChatUsage.priced")(function* (input: ChatUsageInput) {
    const since = yield* normalizeTime(input.sinceTime);
    const until = yield* normalizeTime(input.untilTime);
    const sinceClause =
      since === undefined
        ? sql``
        : sql`AND COALESCE(turn.started_at, turn.completed_at) >= ${since}`;
    const threadClause =
      input.threadIds === undefined ? sql`` : sql`AND turn.thread_id IN ${sql.in(input.threadIds)}`;
    const untilClause =
      until === undefined
        ? sql``
        : sql`AND COALESCE(turn.started_at, turn.completed_at) < ${until}`;

    // Threads are inner-joined so every row has a project. One pass over provider turns, never turn items; local commands report no model work.
    // Forks and imports can copy a provider turn into another thread; each native turn counts once, in its earliest row.
    const rows = yield* sql<UsageRow>`
      WITH ranked AS (
        SELECT turn.*,
          json_extract(turn.payload_json, '$.nativeTurnRef.nativeId') AS native_id,
          ROW_NUMBER() OVER (
            PARTITION BY json_extract(turn.payload_json, '$.nativeTurnRef.driver'),
              json_extract(turn.payload_json, '$.nativeTurnRef.nativeId')
            ORDER BY turn.rowid
          ) AS native_copy
        FROM orchestration_v2_projection_provider_turns AS turn
        WHERE COALESCE(json_extract(turn.payload_json, '$.turnTokenUsage.localCommand'), 0) = 0
          ${sinceClause}
          ${untilClause}
      )
      SELECT turn.thread_id AS thread_id,
        thread.project_id AS project_id,
        thread.title AS thread_title,
        project.title AS project_title,
        thread.deleted_at AS deleted_at,
        COALESCE(
          json_extract(turn.payload_json, '$.nativeTurnRef.driver'),
          thread.default_provider,
          'unknown'
        ) AS provider,
        COALESCE(
          json_extract(turn.payload_json, '$.model'),
          json_extract(turn.payload_json, '$.turnTokenUsage.models[0]'),
          'unknown'
        ) AS model,
        SUM(CASE WHEN json_extract(turn.payload_json, '$.turnTokenUsage.usageStatus') IN ('complete', 'partial') THEN 1 ELSE 0 END) AS turns,
        SUM(CASE WHEN json_extract(turn.payload_json, '$.turnTokenUsage.usageStatus') IN ('complete', 'partial') THEN 0 ELSE 1 END) AS unreported_turns,
        SUM(COALESCE(json_extract(turn.payload_json, '$.turnTokenUsage.inputTokens'), 0)) AS input_tokens,
        SUM(COALESCE(json_extract(turn.payload_json, '$.turnTokenUsage.cachedInputTokens'), 0)) AS cached_input_tokens,
        SUM(COALESCE(json_extract(turn.payload_json, '$.turnTokenUsage.outputTokens'), 0)) AS output_tokens,
        SUM(COALESCE(json_extract(turn.payload_json, '$.turnTokenUsage.otherUsage.inputTokens'), 0)) AS other_input_tokens,
        SUM(COALESCE(json_extract(turn.payload_json, '$.turnTokenUsage.otherUsage.outputTokens'), 0)) AS other_output_tokens
      FROM ranked AS turn
      INNER JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = turn.thread_id
      LEFT JOIN projection_projects AS project ON project.project_id = thread.project_id
      WHERE (turn.native_id IS NULL OR turn.native_copy = 1)
        ${threadClause}
      GROUP BY turn.thread_id, provider, model
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => new ChatUsageReadError({ cause })),
    );

    const costs = yield* usage.priceModelTokens(
      rows.map((row) => ({
        model: row.model,
        inputTokens: row.input_tokens,
        cachedInputTokens: row.cached_input_tokens,
        outputTokens: row.output_tokens,
      })),
    );
    return { rows, costs } as const;
  });

  const read = Effect.fn("ChatUsage.read")(function* (input: ChatUsageInput) {
    const { rows, costs } = yield* priced(input);
    const threads = new Map<string, { row: UsageRow; totals: MutableTotals }>();
    const projects = new Map<
      string,
      { row: UsageRow; totals: MutableTotals; threadIds: Set<string> }
    >();
    const models = new Map<string, { row: UsageRow; totals: MutableTotals }>();
    const other = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
    for (const [index, row] of rows.entries()) {
      const cost = costs[index] ?? null;
      other.inputTokens += row.other_input_tokens;
      other.outputTokens += row.other_output_tokens;
      const thread = threads.get(row.thread_id) ?? { row, totals: emptyTotals() };
      threads.set(row.thread_id, thread);
      addRow(thread.totals, row, cost);
      const project = projects.get(row.project_id) ?? {
        row,
        totals: emptyTotals(),
        threadIds: new Set(),
      };
      projects.set(row.project_id, project);
      addRow(project.totals, row, cost);
      project.threadIds.add(row.thread_id);
      const modelKey = `${row.provider}|${row.model}`;
      const model = models.get(modelKey) ?? { row, totals: emptyTotals() };
      models.set(modelKey, model);
      addRow(model.totals, row, cost);
    }

    const sortedThreads = [...threads.values()]
      .map(({ row, totals }): ChatUsageByThread => ({
        threadId: row.thread_id,
        projectId: row.project_id,
        title: row.thread_title,
        ...(row.deleted_at === null ? {} : { deleted: true }),
        totals,
      }))
      .toSorted(byUsageDesc);
    return {
      readAt: DateTime.formatIso(yield* DateTime.now),
      threads:
        input.threadLimit === undefined ? sortedThreads : sortedThreads.slice(0, input.threadLimit),
      threadCount: sortedThreads.length,
      ...(other.inputTokens + other.outputTokens === 0
        ? {}
        : { other: { ...other, totalTokens: other.inputTokens + other.outputTokens } }),
      projects: [...projects.values()]
        .map(({ row, totals, threadIds }): ChatUsageByProject => ({
          projectId: row.project_id,
          title: row.project_title ?? "",
          threads: threadIds.size,
          totals,
        }))
        .toSorted(byUsageDesc),
      models: [...models.values()]
        .map(({ row, totals }): ChatUsageByModel => ({
          provider: row.provider,
          model: row.model,
          totals,
        }))
        .toSorted(byUsageDesc),
    } satisfies ChatUsageResult;
  });

  const readCosts = Effect.fn("ChatUsage.readCosts")(function* (input: {
    readonly sinceTime?: string | undefined;
  }) {
    const { rows, costs } = yield* priced(
      input.sinceTime === undefined ? {} : { sinceTime: input.sinceTime },
    );
    return rows.map((row, index): ChatUsageCost => ({
      threadId: row.thread_id,
      projectId: row.project_id,
      provider: row.provider,
      costUsd: costs[index] ?? null,
    }));
  });

  return ChatUsage.of({ read, readCosts });
});

export const layer = Layer.effect(ChatUsage, make);

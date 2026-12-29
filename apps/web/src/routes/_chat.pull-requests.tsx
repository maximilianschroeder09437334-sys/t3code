import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  boundPullRequestFilterText,
  type PullRequestListSort,
} from "../components/pullRequest/pullRequestListPreferences";
import { SORT_OPTIONS } from "../components/pullRequest/pullRequestListOptions";
import { type PullRequestsSearch } from "../components/pullRequest/usePullRequestListView";
import { PullRequestsPage } from "../components/pullRequest/PullRequestsPage";

const MAX_SEARCH_LABEL_CANDIDATES = 100;
const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeProjectId = Schema.decodeUnknownOption(ProjectId);

function searchString(value: unknown, maxLength: number) {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLength) : undefined;
}

function pullRequestSearchLabels(raw: unknown): PullRequestsSearch["labels"] {
  const values = (Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : []).slice(
    0,
    MAX_SEARCH_LABEL_CANDIDATES,
  );
  const labels: Array<string> = [];
  const seen = new Set<string>();
  for (const rawValue of values) {
    if (typeof rawValue !== "string") continue;
    const value = boundPullRequestFilterText(rawValue.trim());
    const key = value.toLowerCase();
    if (value.length === 0 || seen.has(key)) continue;
    labels.push(value);
    seen.add(key);
    if (labels.length === 10) break;
  }
  return labels.length === 0 ? undefined : labels;
}

const gitObject = Schema.Struct({
  name: Schema.String.check(Schema.isMaxLength(4096)),
  sha: Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}$/)),
});
const decodeBlob = Schema.decodeUnknownOption(gitObject);
const decodeFolders = Schema.decodeUnknownOption(Schema.Array(gitObject));

function gitHubSearch(raw: Record<string, unknown>) {
  const repository = searchString(raw.repository, 200);
  const repo =
    raw.browse === true &&
    repository &&
    /^[a-z\d][a-z\d-]*\/(?!\.{1,2}$)[a-z\d._-]+$/i.test(repository)
      ? repository
      : undefined;
  const branch =
    repo &&
    typeof raw.branch === "string" &&
    raw.branch.length <= 1024 &&
    /^[^?\s]+$/.test(raw.branch)
      ? raw.branch
      : undefined;
  const commit =
    branch && typeof raw.commit === "string" && /^[a-f0-9]{40}$/.test(raw.commit)
      ? raw.commit
      : undefined;
  const folders =
    commit && Array.isArray(raw.folders) && raw.folders.length > 0 && raw.folders.length <= 256
      ? Option.getOrUndefined(decodeFolders(raw.folders))
      : undefined;
  const blob =
    commit && (raw.folders === undefined || folders)
      ? Option.getOrUndefined(decodeBlob(raw.blob))
      : undefined;
  return {
    repository: raw.browse === true ? repo : repository,
    branch,
    commit,
    folders,
    blob,
    page:
      raw.browse === true &&
      !folders &&
      !blob &&
      typeof raw.page === "number" &&
      Number.isSafeInteger(raw.page) &&
      raw.page > 0
        ? raw.page
        : undefined,
  };
}

export type GitHubPlace = Partial<ReturnType<typeof gitHubSearch>>;

export const Route = createFileRoute("/_chat/pull-requests")({
  // Include every optional key as explicit undefined when invalid so raw parent search values do
  // not survive the router's search merge.
  validateSearch: (raw: Record<string, unknown>): PullRequestsSearch & GitHubPlace => ({
    browse: raw.browse === true ? true : undefined,
    selectedUrl: searchString(raw.selectedUrl, 4096),
    involvement:
      raw.involvement === "reviewing" || raw.involvement === "authored" ? raw.involvement : "all",
    state:
      raw.state === "closed" || raw.state === "merged" || raw.state === "all" ? raw.state : "open",
    sort: SORT_OPTIONS.some((option) => option.value === raw.sort)
      ? (raw.sort as PullRequestListSort)
      : undefined,
    ...gitHubSearch(raw),
    number:
      typeof raw.number === "number" && Number.isInteger(raw.number) && raw.number > 0
        ? raw.number
        : undefined,
    projectId: Option.getOrUndefined(decodeProjectId(raw.projectId)),
    environmentId: Option.getOrUndefined(decodeEnvironmentId(raw.environmentId)),
    host:
      typeof raw.host === "string"
        ? boundPullRequestFilterText(raw.host.trim()) || undefined
        : undefined,
    selectedProjectId: Option.getOrUndefined(decodeProjectId(raw.selectedProjectId)),
    selectedHost: searchString(raw.selectedHost, 200),
    selectedEnvironmentId: Option.getOrUndefined(decodeEnvironmentId(raw.selectedEnvironmentId)),
    q:
      typeof raw.q === "string" && raw.q
        ? (raw.browse === true ? raw.q.slice(0, 1024) : boundPullRequestFilterText(raw.q)) ||
          undefined
        : undefined,
    draft: raw.draft === "only" || raw.draft === "hide" ? raw.draft : undefined,
    review:
      raw.review === "approved" ||
      raw.review === "changes-requested" ||
      raw.review === "review-required" ||
      raw.review === "none"
        ? raw.review
        : undefined,
    checks: raw.checks === "passing" || raw.checks === "failing" ? raw.checks : undefined,
    author:
      typeof raw.author === "string"
        ? boundPullRequestFilterText(raw.author.trim()) || undefined
        : undefined,
    labels: pullRequestSearchLabels(raw.labels),
  }),
  component: PullRequestsPage,
});

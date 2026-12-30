import {
  gitHubRepositoryName,
  gitHubRepositoryOwner,
  type GitHubProject,
  type GitHubStep,
} from "@t3tools/client-runtime/state/source-control";

/** The way from the repositories down to the open page, which is the last step. */
export type GitHubSteps = readonly [GitHubStep, ...GitHubStep[]];

export const GITHUB_ROOT: GitHubSteps = [
  { title: "", input: { repository: "", view: "repositories", revision: "", page: 1 } },
];
export const ALL_REPOSITORIES = "all";

export function gitHubRepositorySteps(repository: string): GitHubSteps {
  const [root] = GITHUB_ROOT;
  return [root, { title: repository, input: { ...root.input, view: "branches", repository } }];
}

/** The steps down to one level of the path, counted from the repositories. */
export function gitHubStepsTo([root, ...below]: GitHubSteps, level: number): GitHubSteps {
  return [root, ...below.slice(0, level)];
}

/** One step up, or null on the list of repositories, where Back leaves the page. */
export function gitHubStepsUp(steps: GitHubSteps): GitHubSteps | null {
  return steps.length > 1 ? gitHubStepsTo(steps, steps.length - 2) : null;
}

/** Whether a path ends on a page the user came through, so it opens where it was left. */
export function gitHubLeadsBack(from: GitHubSteps, to: GitHubSteps): boolean {
  return from.includes(to.at(-1)!);
}

/** Another page of the same list is no step of its own, so Back still leads up. */
export function gitHubStepsToPage(steps: GitHubSteps, page: number): GitHubSteps {
  const turn = (step: GitHubStep): GitHubStep => ({ ...step, input: { ...step.input, page } });
  const [root, ...below] = steps;
  const last = below.at(-1);
  return last ? [root, ...below.slice(0, -1), turn(last)] : [turn(root)];
}

/** The last three levels fit on one line; the older ones go into a menu. */
export function gitHubPathParts(steps: GitHubSteps) {
  return { older: steps.slice(0, -3), shown: steps.slice(-3) };
}

/**
 * An open patch is one native view as tall as its lines, and iOS draws and keeps all of it at
 * once, up to 16,384 pixels tall. So a file shows its first lines only and offers the file view.
 */
const PATCH_LINES = 120;
/** All open patches of a commit together: five full ones. */
const COMMIT_LINES = 600;
/** Long code wraps on a phone, so its length decides how many lines it takes. */
const LINE_COLUMNS = 40;

const drawnLines = (code: string) => Math.max(1, Math.ceil(code.length / LINE_COLUMNS));

/** How many of the code lines, from the first on, fit into the given number of drawn lines. */
export function gitHubLinesThatFit(code: readonly string[], limit: number) {
  let drawn = 0;
  const cut = code.findIndex((line) => (drawn += drawnLines(line)) > limit);
  return cut === -1 ? code.length : cut;
}

/** The open files of a commit, each with the drawn lines it may take. */
export type GitHubOpenPatches = ReadonlyMap<string, number>;

/** Folds a file open or closed. Files opened after the room is used up show no lines. */
export function toggleGitHubPatch(open: GitHubOpenPatches, file: string, patch: string) {
  const next = new Map(open);
  if (next.delete(file)) return next;
  const used = [...open.values()].reduce((sum, lines) => sum + lines, 0);
  const wanted = patch.split("\n").reduce((sum, line) => sum + drawnLines(line), 0);
  return next.set(file, Math.min(wanted, PATCH_LINES, COMMIT_LINES - used));
}

/** How tall patches were drawn. Wrapped code is taller than its lines, and only the native view knows by how much. */
export type GitHubPatchHeights = {
  /** Names the open page, so the same file of another commit keeps its own height. */
  readonly page: string;
  readonly known: ReadonlyMap<string, number>;
  readonly onMeasure: (key: string, height: number) => void;
};

/** The files that start open: the only one of a commit. */
export function gitHubOpenPatches(
  files: readonly { readonly name: string; readonly patch?: string | undefined }[],
): GitHubOpenPatches {
  const [only, second] = files;
  return only?.patch && !second
    ? toggleGitHubPatch(new Map(), only.name, only.patch)
    : new Map<string, number>();
}

/** Inside a repository the button names it. */
export function gitHubProjectsLabel(repository: string, projects: string) {
  return gitHubRepositoryName(repository) || projects;
}

/** One menu entry per repository, the open one checked, and the way back to all of them last. */
export function gitHubProjectActions(
  projects: readonly GitHubProject[],
  repository: string,
  allRepositories: string,
) {
  const owners = new Set(projects.map((p) => gitHubRepositoryOwner(p.repository).toLowerCase()));
  const state = (on: boolean) => (on ? ("on" as const) : ("off" as const));
  return [
    ...projects.map((project) => {
      const name = gitHubRepositoryName(project.repository);
      const more = project.names.length > 1 ? ` +${project.names.length - 1}` : "";
      return {
        id: project.id as string,
        title: owners.size > 1 ? project.repository : name,
        state: state(project.repository.toLowerCase() === repository.toLowerCase()),
        ...(more || project.name.toLowerCase() !== name.toLowerCase()
          ? { subtitle: project.name + more }
          : {}),
      };
    }),
    { id: ALL_REPOSITORIES, title: allRepositories, state: state(repository === "") },
  ];
}

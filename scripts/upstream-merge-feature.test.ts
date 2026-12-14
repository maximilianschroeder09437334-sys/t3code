// oxlint-disable effecttsgo/node-builtin-import -- synchronous Node builtin outside an Effect context
import { assert, describe, it } from "@effect/vitest";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  appendChangeListEntry,
  applyFeature,
  commitsForPrs,
  dryRunFeature,
  type GitRunner,
  markdownPathFor,
  parsePrSpec,
  readChangeList,
  renderChangeListMarkdown,
  runCli,
  runGit,
} from "./upstream-merge-feature.ts";

const NOW = () => "2026-12-05T00:00:00.000Z";

interface TestRepo {
  readonly dir: string;
  readonly git: (...args: string[]) => string;
  readonly write: (file: string, content: string) => void;
  readonly commit: (message: string) => string;
}

function makeRepo(): TestRepo {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-merge-helper-"));
  const git = (...args: string[]) => {
    const result = runGit(dir, args);
    if (result.code !== 0) {
      throw new Error(`git ${args.join(" ")} failed: ${result.stderr}${result.stdout}`);
    }
    return result.stdout.trim();
  };
  git("init", "-q", "-b", "ship");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  const write = (file: string, content: string) => {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(dir, file)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(dir, file), content);
  };
  const commit = (message: string) => {
    git("add", "-A");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  return { dir, git, write, commit };
}

function cleanup(repo: TestRepo) {
  NodeFS.rmSync(repo.dir, { recursive: true, force: true });
}

/** ship: base commit; up: branches off base. Returns to ship afterwards. */
function withBase(repo: TestRepo, files: Record<string, string>) {
  for (const [file, content] of Object.entries(files)) repo.write(file, content);
  repo.commit("base");
  repo.git("branch", "up");
}

const onUp = (repo: TestRepo, run: () => string): string => {
  repo.git("checkout", "-q", "up");
  try {
    return run();
  } finally {
    repo.git("checkout", "-q", "ship");
  }
};

describe("parsePrSpec", () => {
  it("expands numbers and ranges and rejects junk", () => {
    assert.deepStrictEqual(parsePrSpec("5,7-9,5"), [5, 7, 8, 9]);
    assert.throws(() => parsePrSpec("abc"));
    assert.throws(() => parsePrSpec("9-3"));
    assert.throws(() => parsePrSpec("1-9999"));
  });
});

describe("applyFeature", () => {
  it("applies a clean commit with no dropped files", () => {
    const repo = makeRepo();
    try {
      withBase(repo, { "a.txt": "one\n" });
      const sha = onUp(repo, () => {
        repo.write("new.txt", "hello\n");
        return repo.commit("feat: add new (#10)");
      });
      const { entry } = applyFeature(
        runGit,
        repo.dir,
        { feature: "new", commits: [sha] },
        "ship",
        NOW,
      );
      assert.strictEqual(entry.status, "applied");
      assert.strictEqual(entry.commits[0]?.result, "applied");
      assert.deepStrictEqual(entry.droppedFiles, []);
      assert.strictEqual(
        NodeFS.readFileSync(NodePath.join(repo.dir, "new.txt"), "utf8"),
        "hello\n",
      );
      assert.strictEqual(repo.git("rev-parse", "HEAD"), entry.endHead);
      assert.include(repo.git("log", "-1", "--format=%B"), "cherry picked from commit");
    } finally {
      cleanup(repo);
    }
  });

  it("keeps our file when both sides added the same path", () => {
    const repo = makeRepo();
    try {
      withBase(repo, { "base.txt": "base\n" });
      const sha = onUp(repo, () => {
        repo.write("new.txt", "upstream added\n");
        return repo.commit("feat: add new (#12)");
      });
      repo.write("new.txt", "ours added\n");
      repo.commit("ours add");
      const { entry } = applyFeature(
        runGit,
        repo.dir,
        { feature: "f", commits: [sha] },
        "ship",
        NOW,
      );
      assert.strictEqual(
        NodeFS.readFileSync(NodePath.join(repo.dir, "new.txt"), "utf8"),
        "ours added\n",
      );
      assert.strictEqual(entry.droppedFiles.length, 1);
      assert.strictEqual(entry.droppedFiles[0]!.path, "new.txt");
      assert.strictEqual(repo.git("status", "--porcelain"), "");
    } finally {
      cleanup(repo);
    }
  });

  it("keeps our side on a content conflict and still applies the clean files", () => {
    const repo = makeRepo();
    try {
      withBase(repo, { "a.txt": "one\ntwo\nthree\n" });
      const sha = onUp(repo, () => {
        repo.write("a.txt", "one\nUPSTREAM\nthree\n");
        repo.write("b.txt", "upstream only\n");
        return repo.commit("fix: change a and add b (#11)");
      });
      repo.write("a.txt", "one\nOURS\nthree\n");
      repo.commit("ours change");
      const { entry } = applyFeature(
        runGit,
        repo.dir,
        { feature: "f", commits: [sha] },
        "ship",
        NOW,
      );
      assert.strictEqual(entry.status, "applied");
      assert.strictEqual(
        NodeFS.readFileSync(NodePath.join(repo.dir, "a.txt"), "utf8"),
        "one\nOURS\nthree\n",
      );
      assert.strictEqual(
        NodeFS.readFileSync(NodePath.join(repo.dir, "b.txt"), "utf8"),
        "upstream only\n",
      );
      assert.strictEqual(entry.droppedFiles.length, 1);
      const dropped = entry.droppedFiles[0]!;
      assert.strictEqual(dropped.path, "a.txt");
      assert.strictEqual(dropped.reason, "content_conflict");
      assert.deepStrictEqual(dropped.upstream, { insertions: 1, deletions: 1, binary: false });
      assert.strictEqual(repo.git("status", "--porcelain"), "");
    } finally {
      cleanup(repo);
    }
  });

  it("keeps our file when upstream deleted it, and our deletion when upstream changed it", () => {
    const repo = makeRepo();
    try {
      withBase(repo, { "keep.txt": "a\nb\nc\n", "gone.txt": "x\ny\nz\n" });
      const sha = onUp(repo, () => {
        NodeFS.rmSync(NodePath.join(repo.dir, "keep.txt"));
        repo.write("gone.txt", "x\nY2\nz\n");
        return repo.commit("refactor: delete keep, edit gone (#12)");
      });
      repo.write("keep.txt", "a\nb changed by us\nc\n");
      NodeFS.rmSync(NodePath.join(repo.dir, "gone.txt"));
      repo.commit("ours: edit keep, delete gone");
      const { entry } = applyFeature(
        runGit,
        repo.dir,
        { feature: "f", commits: [sha] },
        "ship",
        NOW,
      );
      assert.strictEqual(entry.status, "applied");
      assert.isTrue(NodeFS.existsSync(NodePath.join(repo.dir, "keep.txt")));
      assert.isFalse(NodeFS.existsSync(NodePath.join(repo.dir, "gone.txt")));
      assert.deepStrictEqual(entry.droppedFiles.map((f) => [f.path, f.reason]).toSorted(), [
        ["gone.txt", "modify_delete"],
        ["keep.txt", "modify_delete"],
      ]);
      assert.strictEqual(repo.git("status", "--porcelain"), "");
    } finally {
      cleanup(repo);
    }
  });

  it("keeps our version of a binary file", () => {
    const repo = makeRepo();
    try {
      repo.write("img.bin", "base\0bytes");
      withBase(repo, {});
      const sha = onUp(repo, () => {
        NodeFS.writeFileSync(NodePath.join(repo.dir, "img.bin"), Buffer.from([0, 1, 2, 3, 4]));
        return repo.commit("chore: new image (#13)");
      });
      NodeFS.writeFileSync(NodePath.join(repo.dir, "img.bin"), Buffer.from([0, 9, 9, 9]));
      repo.commit("ours image");
      const { entry } = applyFeature(
        runGit,
        repo.dir,
        { feature: "f", commits: [sha] },
        "ship",
        NOW,
      );
      assert.strictEqual(entry.status, "applied");
      assert.deepStrictEqual(
        [...NodeFS.readFileSync(NodePath.join(repo.dir, "img.bin"))],
        [0, 9, 9, 9],
      );
      assert.strictEqual(entry.droppedFiles[0]?.upstream.binary, true);
      assert.strictEqual(repo.git("status", "--porcelain"), "");
    } finally {
      cleanup(repo);
    }
  });

  it("skips a commit that is empty once ours wins and notes the dropped file", () => {
    const repo = makeRepo();
    try {
      withBase(repo, { "a.txt": "one\ntwo\nthree\n" });
      const sha = onUp(repo, () => {
        repo.write("a.txt", "one\nUP\nthree\n");
        return repo.commit("fix: only a (#14)");
      });
      repo.write("a.txt", "one\nOURS\nthree\n");
      const ours = repo.commit("ours");
      const { entry } = applyFeature(
        runGit,
        repo.dir,
        { feature: "f", commits: [sha] },
        "ship",
        NOW,
      );
      assert.strictEqual(entry.commits[0]?.result, "emptied");
      assert.strictEqual(entry.droppedFiles.length, 1);
      assert.strictEqual(repo.git("rev-parse", "HEAD"), ours);
      assert.strictEqual(repo.git("status", "--porcelain"), "");
    } finally {
      cleanup(repo);
    }
  });

  it("applies commits oldest first, skips ones already in the branch, and takes a merge commit", () => {
    const repo = makeRepo();
    try {
      withBase(repo, { "a.txt": "one\n" });
      repo.git("checkout", "-q", "up");
      repo.write("f1.txt", "1\n");
      const c1 = repo.commit("feat: first (#20)");
      repo.git("checkout", "-q", "-b", "side");
      repo.write("f2.txt", "2\n");
      const c2 = repo.commit("feat: side (#21)");
      repo.git("checkout", "-q", "up");
      repo.git("merge", "--no-ff", "-q", "-m", "Merge side (#21)", "side");
      const mergeSha = repo.git("rev-parse", "HEAD");
      repo.git("checkout", "-q", "ship");
      repo.git("cherry-pick", "-x", c1);
      const { entry } = applyFeature(
        runGit,
        repo.dir,
        { feature: "f", commits: [c1, mergeSha] },
        "ship",
        NOW,
      );
      assert.deepStrictEqual(
        entry.commits.map((c) => c.result),
        ["already_applied", "applied"],
      );
      assert.isTrue(NodeFS.existsSync(NodePath.join(repo.dir, "f2.txt")));
      assert.notStrictEqual(c2, "");
    } finally {
      cleanup(repo);
    }
  });

  it("selects the commits of pull requests, oldest first", () => {
    const repo = makeRepo();
    try {
      withBase(repo, { "a.txt": "one\n" });
      const [x = "", y = "", z = ""] = onUp(repo, () => {
        repo.write("x.txt", "x\n");
        const first = repo.commit("feat: x (#30)");
        repo.write("y.txt", "y\n");
        const second = repo.commit("feat: y (#31)");
        repo.write("z.txt", "z\n");
        const third = repo.commit("feat: z (#32)");
        return [first, second, third].join(",");
      }).split(",");
      assert.deepStrictEqual(commitsForPrs(runGit, repo.dir, "up", [30, 32]), [x, z]);
      assert.notStrictEqual(y, "");
    } finally {
      cleanup(repo);
    }
  });

  it("aborts the cherry-pick cleanly on an unexpected error and reports it", () => {
    const repo = makeRepo();
    try {
      withBase(repo, { "keep.txt": "a\nb\nc\n", "other.txt": "1\n" });
      const [good, bad] = onUp(repo, () => {
        repo.write("other.txt", "2\n");
        const first = repo.commit("feat: good (#40)");
        NodeFS.rmSync(NodePath.join(repo.dir, "keep.txt"));
        const second = repo.commit("feat: delete keep (#41)");
        return `${first},${second}`;
      }).split(",");
      repo.write("keep.txt", "a\nb ours\nc\n");
      repo.commit("ours keep");
      const failing: GitRunner = (cwd, args) =>
        args[0] === "checkout" && args.includes("--ours")
          ? { code: 1, stdout: "", stderr: "simulated failure" }
          : runGit(cwd, args);
      const { entry } = applyFeature(
        failing,
        repo.dir,
        { feature: "f", commits: [good!, bad!] },
        "ship",
        NOW,
      );
      assert.strictEqual(entry.status, "failed");
      assert.include(entry.error ?? "", "simulated failure");
      assert.include(entry.error ?? "", "aborted");
      assert.strictEqual(entry.commits.length, 1);
      assert.isFalse(NodeFS.existsSync(NodePath.join(repo.dir, ".git", "CHERRY_PICK_HEAD")));
      assert.strictEqual(repo.git("status", "--porcelain"), "");
      assert.strictEqual(NodeFS.readFileSync(NodePath.join(repo.dir, "other.txt"), "utf8"), "2\n");
    } finally {
      cleanup(repo);
    }
  });

  it("refuses a different checked-out branch and a dirty tree", () => {
    const repo = makeRepo();
    try {
      withBase(repo, { "a.txt": "one\n" });
      assert.throws(
        () => applyFeature(runGit, repo.dir, { feature: "f", commits: [] }, "other-branch", NOW),
        /never switches branches/,
      );
      repo.write("a.txt", "dirty\n");
      assert.throws(
        () => applyFeature(runGit, repo.dir, { feature: "f", commits: [] }, "ship", NOW),
        /uncommitted/,
      );
    } finally {
      cleanup(repo);
    }
  });
});

describe("dryRunFeature", () => {
  it("reports what would be dropped and leaves branch, tree and worktrees alone", () => {
    const repo = makeRepo();
    try {
      withBase(repo, { "a.txt": "one\ntwo\nthree\n" });
      const sha = onUp(repo, () => {
        repo.write("a.txt", "one\nUP\nthree\n");
        repo.write("b.txt", "b\n");
        return repo.commit("fix: a and b (#50)");
      });
      repo.write("a.txt", "one\nOURS\nthree\n");
      const ours = repo.commit("ours");
      const { entry } = dryRunFeature(runGit, repo.dir, { feature: "f", commits: [sha] }, NOW);
      assert.strictEqual(entry.status, "applied");
      assert.strictEqual(entry.droppedFiles[0]?.path, "a.txt");
      assert.strictEqual(repo.git("rev-parse", "HEAD"), ours);
      assert.isFalse(NodeFS.existsSync(NodePath.join(repo.dir, "b.txt")));
      assert.strictEqual(repo.git("worktree", "list").split("\n").length, 1);
      assert.strictEqual(repo.git("status", "--porcelain"), "");
    } finally {
      cleanup(repo);
    }
  });
});

describe("change list", () => {
  it("writes JSON and Markdown, and replaces a re-run of the same feature", () => {
    const repo = makeRepo();
    try {
      withBase(repo, { "a.txt": "one\ntwo\nthree\n" });
      const sha = onUp(repo, () => {
        repo.write("a.txt", "one\nUP\nthree\n");
        return repo.commit("fix: a (#60)");
      });
      repo.write("a.txt", "one\nOURS\nthree\n");
      repo.commit("ours");
      const file = NodePath.join(repo.dir, "..", `list-${NodePath.basename(repo.dir)}.json`);
      const { entry } = applyFeature(
        runGit,
        repo.dir,
        { feature: "Feature A", commits: [sha] },
        "ship",
        NOW,
      );
      appendChangeListEntry(file, entry);
      appendChangeListEntry(file, { ...entry, feature: "Feature B" });
      appendChangeListEntry(file, entry);
      const list = readChangeList(file);
      assert.deepStrictEqual(
        list.entries.map((e) => e.feature),
        ["Feature B", "Feature A"],
      );
      const markdown = NodeFS.readFileSync(markdownPathFor(file), "utf8");
      assert.include(markdown, "This is what upstream changed, want theirs?");
      assert.include(markdown, "`a.txt`: +1/-1");
      assert.strictEqual(markdown, renderChangeListMarkdown(list));
      NodeFS.rmSync(file);
      NodeFS.rmSync(markdownPathFor(file));
    } finally {
      cleanup(repo);
    }
  });

  it("CLI: applies, writes the list, exits 1 on a refused run and 2 on bad arguments", () => {
    const repo = makeRepo();
    try {
      withBase(repo, { "a.txt": "one\n" });
      const sha = onUp(repo, () => {
        repo.write("n.txt", "n\n");
        return repo.commit("feat: n (#70)");
      });
      const file = NodePath.join(repo.dir, "..", `cli-${NodePath.basename(repo.dir)}.json`);
      const common = ["--repo", repo.dir, "--feature", "N", "--change-list", file];
      const silent = (run: () => number) => {
        const log = console.log;
        const err = console.error;
        console.log = () => {};
        console.error = () => {};
        try {
          return run();
        } finally {
          console.log = log;
          console.error = err;
        }
      };
      assert.strictEqual(
        silent(() => runCli(["--repo", repo.dir])),
        2,
      );
      assert.strictEqual(
        silent(() => runCli([...common, "--branch", "wrong", "--commits", sha])),
        1,
      );
      assert.strictEqual(
        silent(() => runCli([...common, "--branch", "ship", "--commits", sha, "--dry-run"])),
        0,
      );
      assert.isFalse(NodeFS.existsSync(file));
      assert.strictEqual(
        silent(() => runCli([...common, "--branch", "ship", "--commits", sha])),
        0,
      );
      assert.strictEqual(readChangeList(file).entries[0]?.status, "applied");
      NodeFS.rmSync(file);
      NodeFS.rmSync(markdownPathFor(file));
    } finally {
      cleanup(repo);
    }
  });
});

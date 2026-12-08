"""Build, verify and publish the Windows installer. Never installs.

build:   <worktree> clean, at a pushed commit that contains origin/main -> <stage>/windows-release,
         <stage>/win-unpacked and <stage>/artifact-verification.json.
publish: copy that build into the ready-update folder and print what t3_safe_update needs.

Keep <worktree> short (C:/t3s/...): makensis fails on paths over 260 characters."""

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)
MIN_FREE = 12 * 1024**3


def run(command, cwd, log, env=None):
    with open(log, "w", encoding="utf-8") as out:
        code = subprocess.run(
            command, cwd=cwd, stdout=out, stderr=subprocess.STDOUT, env=env, creationflags=HIDDEN
        ).returncode
    if code:
        tail = Path(log).read_text(encoding="utf-8", errors="replace").splitlines()[-30:]
        sys.exit("\n".join(tail) + f"\nexit {code}, full log {log}")


def git(worktree, *args):
    return subprocess.run(
        ["git", "-C", str(worktree), *args], capture_output=True, text=True, check=True, creationflags=HIDDEN
    ).stdout.strip()


def sha256(path):
    with open(path, "rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest().upper()


def build(args, worktree, stage):
    head = git(worktree, "rev-parse", "HEAD")
    if git(worktree, "status", "--porcelain", "--untracked-files=all"):
        sys.exit("worktree is dirty")
    git(worktree, "fetch", "--no-tags", "origin")
    if not git(worktree, "branch", "-r", "--contains", head):
        sys.exit(f"{head} is not pushed")
    # Building without everything that is installed would silently drop fork work.
    git(worktree, "merge-base", "--is-ancestor", "origin/main", head)
    if shutil.disk_usage(stage).free < MIN_FREE:
        sys.exit("need 12 GiB free")

    temp = stage / "build-temp"
    shutil.rmtree(temp, ignore_errors=True)
    temp.mkdir()
    local = Path(os.environ["LOCALAPPDATA"])
    package_manager = json.loads((worktree / "package.json").read_text(encoding="utf-8"))["packageManager"]
    pnpm_bin = local / "vite-plus/data/package_manager/pnpm" / package_manager.split("@")[1] / "pnpm/bin"
    node = Path(args.node).resolve() / "node.exe"
    env = {
        **os.environ,
        "PATH": os.pathsep.join(
            [str(node.parent), str(pnpm_bin), str(worktree / "node_modules/.bin"), os.environ["PATH"]]
        ),
        "TEMP": str(temp),
        "TMP": str(temp),
        # The default store follows the worktree's drive and can end up empty.
        "pnpm_config_store_dir": str(local / "pnpm/store"),
        "T3CODE_DESKTOP_SKIP_SERVER_COMPILE_CACHE": "true",
        "CI": "1",
    }
    run([str(pnpm_bin / "pnpm.exe"), "install", "--frozen-lockfile"], worktree, stage / "deps.log", env)
    release = stage / "windows-release"
    build_log = stage / "desktop-build.log"
    run(
        [str(node), "scripts/build-desktop-artifact.ts", "--platform", "win", "--target", "nsis", "--arch", "x64",
         "--keep-stage", "--build-version", args.version, "--output-dir", str(release)],
        worktree,
        build_log,
        env,
    )
    if "Done. Artifacts:" not in build_log.read_text(encoding="utf-8", errors="replace"):
        sys.exit(f"build did not finish, see {build_log}")
    stages = list(temp.glob("t3code-desktop-win-stage-*"))
    if len(stages) != 1:
        sys.exit(f"expected one build stage in {temp}, found {len(stages)}")
    run(
        [str(node), str(HERE / "verify-artifact.cjs"), str(worktree), str(stages[0]), str(stage), args.version,
         head, str(Path(args.markers).resolve())],
        worktree,
        stage / "verify.log",
        env,
    )
    unpacked = stage / "win-unpacked"
    shutil.rmtree(unpacked, ignore_errors=True)
    shutil.move(stages[0] / "app/dist/win-unpacked", unpacked)
    shutil.rmtree(temp)
    print((stage / "verify.log").read_text(encoding="utf-8").strip())


def publish(args, worktree, stage):
    ready = Path(args.ready_dir).resolve()
    verification = json.loads((stage / "artifact-verification.json").read_text(encoding="utf-8"))
    installer = stage / "windows-release" / f"T3-Code-{verification['version']}-x64.exe"
    run(
        ["node", "scripts/write-ready-update-manifest.ts", "--installer", str(installer), "--dir", str(ready)],
        worktree,
        stage / "publish.log",
    )
    # The safe update's preflight runs this unpacked build and refuses an install without it.
    shutil.rmtree(ready / "win-unpacked", ignore_errors=True)
    shutil.copytree(stage / "win-unpacked", ready / "win-unpacked")
    for name, expected in verification["payloadHashes"].items():
        if sha256(ready / "win-unpacked" / name) != expected:
            sys.exit(f"payload hash mismatch: {name}")
    for old in ready.glob("artifact-verification-*.json"):
        old.unlink()
    counter = verification["version"].rsplit(".", 1)[1]
    shutil.copy2(stage / "artifact-verification.json", ready / f"artifact-verification-{counter}.json")
    manifest = json.loads((ready / "ready-update.json").read_text(encoding="utf-8"))
    print(json.dumps({
        "installerPath": str(ready / manifest["installerPath"]),
        "sha256": manifest["sha256"],
        "targetVersion": manifest["version"],
    }, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("build", "publish"):
        command = commands.add_parser(name)
        command.add_argument("--worktree", required=True)
        command.add_argument("--stage", required=True, help="output folder outside the worktree")
    commands.choices["build"].add_argument("--version", required=True)
    commands.choices["build"].add_argument("--node", required=True, help="folder of the pinned node.exe")
    commands.choices["build"].add_argument("--markers", default=str(HERE / "desktop-markers.json"))
    commands.choices["publish"].add_argument("--ready-dir", default=str(Path.home() / ".t3/ready-update"))
    args = parser.parse_args()
    stage = Path(args.stage).resolve()
    stage.mkdir(parents=True, exist_ok=True)
    {"build": build, "publish": publish}[args.command](args, Path(args.worktree).resolve(), stage)


if __name__ == "__main__":
    main()

"""Used by apk-build.sh: config <expo.json> <package> <versionCode> | signing <build.gradle> | apk <apk> <sha>."""

import json
import sys
import zipfile
from pathlib import Path

SIGNING = """        maxiRelease {
            storeFile file(System.getenv('T3_MAXI_KEYSTORE'))
            storePassword System.getenv('T3_MAXI_KEY_PASSWORD')
            keyAlias 't3-maxi-release'
            keyPassword System.getenv('T3_MAXI_KEY_PASSWORD')
        }
"""
RELEASE = """        release {
            // Caution! In production, you need to generate your own keystore file.
            // see https://reactnative.dev/docs/signed-apk-android.
            signingConfig signingConfigs.debug"""


def config(path, package, version_code):
    expo = json.loads(Path(path).read_text(encoding="utf-8"))
    assert expo["android"]["package"] == package, expo["android"]["package"]
    assert expo["android"]["versionCode"] == int(version_code), expo["android"]["versionCode"]
    assert expo["updates"]["enabled"] is False


def signing(path):
    gradle = Path(path)
    text = gradle.read_text(encoding="utf-8")
    needle = "    signingConfigs {\n"
    assert text.count(needle) == 1, "signingConfigs block not found exactly once"
    assert text.count(RELEASE) == 1, "release block not found exactly once"
    text = text.replace(RELEASE, RELEASE.replace("signingConfigs.debug", "signingConfigs.maxiRelease"))
    gradle.write_text(text.replace(needle, needle + SIGNING), encoding="utf-8")


def apk(path, sha, label):
    archive = zipfile.ZipFile(path)
    names = archive.namelist()
    assert "assets/index.android.bundle" in names, "no JS bundle"
    assert not any(n.endswith((".jks", ".p12", ".keystore")) for n in names), "keystore inside apk"
    abis = sorted({n.split("/")[1] for n in names if n.startswith("lib/")})
    assert abis == ["arm64-v8a", "x86_64"], abis
    extra = json.loads(archive.read("assets/app.config")).get("extra", {})
    build_id = extra.get("apkBuildId")
    assert build_id == sha, f"apkBuildId {build_id} != {sha}"
    # Settings > About and the PC's device list name the build with it; i65 was once built without.
    assert extra.get("apkBuildLabel") == label, f"apkBuildLabel {extra.get('apkBuildLabel')} != {label}"


if __name__ == "__main__":
    {"config": config, "signing": signing, "apk": apk}[sys.argv[1]](*sys.argv[2:])
    print(f"{sys.argv[1]} ok")

"""Check a built APK. Usage: check-apk.py <apk> <40-char sha>
Env (optional, '|' separated): T3_APK_MARKERS_PRESENT = strings the JS bundle must contain (also the positive
control that the bundle search works), T3_APK_MARKERS_ABSENT = strings it must not contain (needs a present marker)."""
import json
import os
import sys
import zipfile


def markers(name):
    return [m for m in os.environ.get(name, "").split("|") if m]


present, absent = markers("T3_APK_MARKERS_PRESENT"), markers("T3_APK_MARKERS_ABSENT")
assert present or not absent, "T3_APK_MARKERS_ABSENT needs a T3_APK_MARKERS_PRESENT positive control"
z = zipfile.ZipFile(sys.argv[1])
n = z.namelist()
assert "assets/index.android.bundle" in n, "no JS bundle"
assert not any(x.endswith((".jks", ".p12", ".keystore")) for x in n), "keystore inside apk"
abis = sorted({x.split("/")[1] for x in n if x.startswith("lib/")})
assert abis == ["arm64-v8a", "x86_64"], abis
build_id = json.loads(z.read("assets/app.config")).get("extra", {}).get("apkBuildId")
assert build_id == sys.argv[2], f"apkBuildId {build_id} != {sys.argv[2]}"
bundle = z.read("assets/index.android.bundle")
for m in present:
    assert m.encode() in bundle, f"bundle is missing {m!r}"
for m in absent:
    assert m.encode() not in bundle, f"bundle still contains {m!r}"
print("apk contents ok; abis", abis, "apkBuildId", build_id, "; present", present, "absent", absent)

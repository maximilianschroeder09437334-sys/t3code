import sys
from pathlib import Path

p = Path(sys.argv[1])
s = p.read_text(encoding="utf-8")
needle = "    signingConfigs {\n"
assert s.count(needle) == 1, "signingConfigs block not found exactly once"
if "        maxiRelease {" not in s:
    s = s.replace(
        needle,
        needle
        + "        maxiRelease {\n"
        + "            storeFile file(System.getenv('T3_MAXI_KEYSTORE'))\n"
        + "            storePassword System.getenv('T3_MAXI_KEY_PASSWORD')\n"
        + "            keyAlias 't3-maxi-release'\n"
        + "            keyPassword System.getenv('T3_MAXI_KEY_PASSWORD')\n"
        + "        }\n",
    )
rel = (
    "        release {\n"
    "            // Caution! In production, you need to generate your own keystore file.\n"
    "            // see https://reactnative.dev/docs/signed-apk-android.\n"
    "            signingConfig signingConfigs.debug"
)
if "signingConfig signingConfigs.maxiRelease" not in s:
    assert s.count(rel) == 1, "release block not found exactly once"
    s = s.replace(rel, rel.replace("signingConfigs.debug", "signingConfigs.maxiRelease"))
p.write_text(s, encoding="utf-8")
print("signing patched")

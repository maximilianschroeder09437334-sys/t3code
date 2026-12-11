"""Compare relay + clerk public config in two APKs' assets/app.config. Usage: compare-config.py <a.apk> <b.apk>"""
import json
import sys
import zipfile


def extra(path):
    e = json.loads(zipfile.ZipFile(path).read("assets/app.config")).get("extra", {})
    return {"relay": e.get("relay"), "clerk": e.get("clerk")}


a, b = extra(sys.argv[1]), extra(sys.argv[2])
print("a", a)
print("b", b)
assert a == b, "public config differs"
print("public config identical")

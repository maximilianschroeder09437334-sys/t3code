import json
import sys

c = json.load(open(sys.argv[1]))
assert c["name"] == "T3 Code Maxi", c["name"]
assert c["android"]["package"] == "com.maximilian.t3code.mobile", c["android"]["package"]
assert c["android"]["versionCode"] == int(sys.argv[2]), c["android"]["versionCode"]
assert c["updates"]["enabled"] is False
print("config ok", c["version"], c["android"]["versionCode"])

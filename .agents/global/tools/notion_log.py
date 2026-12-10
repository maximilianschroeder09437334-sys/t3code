"""Compact Notion API client for the project-log skill (Pipeline and T3 logs).

Writes print only "ok <page-id>" after checking the API response; errors print
"error <status> <message>" and exit 1. Config (token path, log data source IDs,
API version) lives in notion_log.json next to this file. The token stays
outside git.

  find   --log t3 [--type "Daily entry"] [--date 2026-11-24] [--name TEXT] [--week 2026-W48]
  get    PAGE [--body]
  create --log t3 [--parent PAGE] --prop "Name=..." [--prop ...] [--body FILE|-]
  set    PAGE [--prop ...] [--body FILE|-] [--replace-body]

--prop values follow the live schema: select/multi_select (comma list), date
(start or start..end), relation (comma page IDs), url, rich_text, title.
An empty value clears the property. Body files use a small Markdown subset:
"## " / "### " headings, "- " bullets, "1. " numbered items, other lines as
paragraphs.
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
CFG = json.load(open(os.path.join(HERE, "notion_log.json"), encoding="utf-8"))
API = "https://api.notion.com/v1"
CHUNK = 2000  # Notion rich_text content limit per item


class ApiError(Exception):
    pass


def token():
    with open(CFG["token_file"], encoding="utf-8") as f:
        return f.read().strip()


def call(path, method="GET", body=None):
    req = urllib.request.Request(
        API + path, method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": "Bearer " + token(),
                 "Notion-Version": CFG["notion_version"],
                 "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as f:
            return json.load(f)
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read()).get("message", "")
        except ValueError:
            msg = ""
        raise ApiError(f"{e.code} {msg}")


def norm(pid):
    return pid.replace("-", "").split("?")[0][-32:]


def rich(text):
    return [{"type": "text", "text": {"content": text[i:i + CHUNK]}}
            for i in range(0, len(text), CHUNK)] if text else []


def plain(prop):
    ty = prop["type"]
    v = prop[ty]
    if ty in ("title", "rich_text"):
        return "".join(r["plain_text"] for r in v)
    if ty == "select":
        return v["name"] if v else ""
    if ty == "multi_select":
        return ",".join(o["name"] for o in v)
    if ty == "relation":
        return ",".join(norm(r["id"]) for r in v)
    if ty == "date":
        return "" if not v else v["start"] + (".." + v["end"] if v.get("end") else "")
    if ty == "url":
        return v or ""
    return json.dumps(v, ensure_ascii=False)


def encode(ty, val):
    if ty in ("title", "rich_text"):
        return {ty: rich(val)}
    if ty == "select":
        return {ty: {"name": val} if val else None}
    if ty == "multi_select":
        return {ty: [{"name": x.strip()} for x in val.split(",") if x.strip()]}
    if ty == "relation":
        return {ty: [{"id": x.strip()} for x in val.split(",") if x.strip()]}
    if ty == "date":
        if not val:
            return {ty: None}
        start, _, end = val.partition("..")
        return {ty: {"start": start, **({"end": end} if end else {})}}
    if ty == "url":
        return {ty: val or None}
    raise ApiError(f"0 property type {ty} not supported")


def schema(ds):
    """Property name -> (type, allowed option names or None)."""
    out = {}
    for k, v in call(f"/data_sources/{ds}")["properties"].items():
        opts = v.get(v["type"], {}).get("options") if v["type"] in ("select", "multi_select") else None
        out[k] = (v["type"], None if opts is None else {o["name"] for o in opts})
    return out


def build_props(sch, pairs):
    props, want = {}, {}
    for pair in pairs:
        key, sep, val = pair.partition("=")
        if not sep or key not in sch:
            raise ApiError(f"0 unknown property {key!r}; schema has {sorted(sch)}")
        ty, opts = sch[key]
        if opts is not None:
            new = {x.strip() for x in val.split(",") if x.strip()} - opts
            if new:  # Notion would silently add these as new options
                raise ApiError(f"0 {key}: unknown option(s) {sorted(new)}; allowed {sorted(opts)}")
        props[key] = encode(ty, val)
        want[key] = val
    return props, want


def same_time(a, b):
    """Notion normalises times (adds .000, may shift the offset)."""
    if "T" not in a:
        return b[:len(a)] == a
    try:
        return datetime.fromisoformat(a.replace("Z", "+00:00")) == datetime.fromisoformat(b.replace("Z", "+00:00"))
    except ValueError:
        return False


def check(page, want):
    for key, val in want.items():
        got = plain(page["properties"][key])
        ty = page["properties"][key]["type"]
        if ty == "relation":
            ok = set(map(norm, filter(None, val.split(",")))) <= set(got.split(","))
        elif ty == "multi_select":
            ok = {x.strip() for x in val.split(",") if x.strip()} == set(filter(None, got.split(",")))
        elif ty == "date":
            ok = [same_time(x, y) for x, y in zip(val.split(".."), got.split(".."))] == [True] * len(val.split(".."))
        else:
            ok = got == val
        if not ok:
            raise ApiError(f"0 write not confirmed on page {norm(page['id'])} for {key}: got {got[:80]!r}")


def blocks_from_md(text):
    out = []
    for line in text.splitlines():
        s = line.strip()
        if not s:
            continue
        for prefix, ty in (("### ", "heading_3"), ("## ", "heading_2"), ("# ", "heading_1"),
                           ("- ", "bulleted_list_item"), ("* ", "bulleted_list_item")):
            if s.startswith(prefix):
                s = s[len(prefix):]
                break
        else:
            head, dot, rest = s.partition(". ")
            ty = "numbered_list_item" if dot and head.isdigit() else "paragraph"
            if ty == "numbered_list_item":
                s = rest
        out.append({"object": "block", "type": ty, ty: {"rich_text": rich(s)}})
    return out


def read_body(arg):
    if arg is None:
        return None
    if arg == "-":
        return sys.stdin.read()
    with open(arg, encoding="utf-8") as f:
        return f.read()


def children(pid):
    res, cursor = [], None
    while True:
        q = f"/blocks/{pid}/children?page_size=100" + (f"&start_cursor={cursor}" if cursor else "")
        j = call(q)
        res += j["results"]
        if not j.get("has_more"):
            return res
        cursor = j["next_cursor"]


def write_body(pid, text, replace):
    if text is None:
        return
    if replace:
        for b in children(pid):
            call(f"/blocks/{b['id']}", "DELETE")
    blocks = blocks_from_md(text)
    for i in range(0, len(blocks), 100):
        j = call(f"/blocks/{pid}/children", "PATCH", {"children": blocks[i:i + 100]})
        if len(j.get("results", [])) < len(blocks[i:i + 100]):
            raise ApiError("0 body append not confirmed")


def page_ds(page):
    return page["parent"].get("data_source_id")


def cmd_find(a):
    ds = CFG["logs"][a.log]
    sch = schema(ds)
    filters = []
    if a.type:
        filters.append({"property": "Type", "select": {"equals": a.type}})
    if a.name:
        filters.append({"property": "Name", "title": {"contains": a.name}})
    if a.week and sch.get("Week", ("",))[0] == "rich_text":
        filters.append({"property": "Week", "rich_text": {"equals": a.week}})
    elif a.week:
        filters.append({"property": "Week", "select": {"equals": a.week}})
    if a.date:
        filters.append({"property": "Date", "date": {"equals": a.date}})
    body = {"page_size": a.limit, "sorts": [{"property": "Date", "direction": "descending"}]}
    if filters:
        body["filter"] = {"and": filters}
    for p in call(f"/data_sources/{ds}/query", "POST", body)["results"]:
        pr = p["properties"]
        print(norm(p["id"]), plain(pr.get("Type", {"type": "url", "url": ""})),
              plain(pr.get("Date", {"type": "url", "url": ""})), plain(pr["Name"]), sep=" | ")


def cmd_get(a):
    p = call(f"/pages/{norm(a.page)}")
    for k, v in p["properties"].items():
        print(f"{k}: {plain(v)}")
    if a.body:
        for b in children(norm(a.page)):
            t = b.get(b["type"], {}).get("rich_text")
            print(f"[{b['type']}] " + ("".join(r["plain_text"] for r in t) if t else ""))


def cmd_create(a):
    ds = CFG["logs"][a.log]
    sch = schema(ds)
    pairs = list(a.prop) + ([f"Parent item={a.parent}"] if a.parent else [])
    props, want = build_props(sch, pairs)
    page = call("/pages", "POST", {"parent": {"type": "data_source_id", "data_source_id": ds},
                                    "properties": props})
    check(page, want)
    write_body(page["id"], read_body(a.body), False)
    print("ok", norm(page["id"]))


def cmd_set(a):
    pid = norm(a.page)
    text = read_body(a.body)
    if a.prop:
        page = call(f"/pages/{pid}")
        props, want = build_props(schema(page_ds(page)), a.prop)
        check(call(f"/pages/{pid}", "PATCH", {"properties": props}), want)
    write_body(pid, text, a.replace_body)
    print("ok", pid)


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("find")
    f.add_argument("--log", required=True, choices=sorted(CFG["logs"]))
    f.add_argument("--type")
    f.add_argument("--date")
    f.add_argument("--name")
    f.add_argument("--week")
    f.add_argument("--limit", type=int, default=10)
    g = sub.add_parser("get")
    g.add_argument("page")
    g.add_argument("--body", action="store_true")
    c = sub.add_parser("create")
    c.add_argument("--log", required=True, choices=sorted(CFG["logs"]))
    c.add_argument("--parent")
    c.add_argument("--prop", action="append", default=[])
    c.add_argument("--body")
    s = sub.add_parser("set")
    s.add_argument("page")
    s.add_argument("--prop", action="append", default=[])
    s.add_argument("--body")
    s.add_argument("--replace-body", action="store_true")
    a = ap.parse_args()
    try:
        {"find": cmd_find, "get": cmd_get, "create": cmd_create, "set": cmd_set}[a.cmd](a)
    except ApiError as e:
        print("error", e)
        sys.exit(1)


if __name__ == "__main__":
    main()

// Screenshots the running dev app at PC width (Chromium) and on WebKit iPad / iPhone stand-ins
// (Playwright WebKit, not real iPadOS Safari). Run from the repository root:
//   node .agents/skills/test-t3-app/scripts/preship-capture.mjs --out <dir> [--thread <id>] [--only pc,iphone]
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeUtil from "node:util";

const { values: args } = NodeUtil.parseArgs({
  options: {
    out: { type: "string" },
    thread: { type: "string" },
    only: { type: "string" },
    "base-dir": { type: "string", default: ".t3" },
  },
});
if (!args.out) throw new Error("--out <dir> is required");
const baseDir = NodePath.resolve(args["base-dir"]);
const outDir = NodePath.resolve(args.out);
NodeFS.mkdirSync(outDir, { recursive: true });

const require = NodeModule.createRequire(NodePath.resolve("apps/web/package.json"));
const { chromium, webkit, devices } = require("playwright");

const profiles = {
  pc: { engine: chromium, options: { viewport: { width: 1440, height: 900 } } },
  "ipad-portrait": { engine: webkit, options: devices["iPad Pro 11"] },
  "ipad-landscape": { engine: webkit, options: devices["iPad Pro 11 landscape"] },
  iphone: { engine: webkit, options: devices["iPhone 15"] },
};

const environmentId = NodeFS.readFileSync(
  NodePath.join(baseDir, "userdata", "environment-id"),
  "utf8",
).trim();

const threadId = args.thread ?? latestThreadId();

function latestThreadId() {
  const db = new NodeSqlite.DatabaseSync(NodePath.join(baseDir, "userdata", "statev2.sqlite"), {
    readOnly: true,
  });
  const row = db
    .prepare(
      // A recent top-level thread with enough history to judge the timeline.
      `SELECT t.thread_id FROM orchestration_v2_projection_threads t
       WHERE json_extract(t.payload_json, '$.lineage.parentThreadId') IS NULL
         AND json_extract(t.payload_json, '$.deletedAt') IS NULL
         AND json_extract(t.payload_json, '$.archivedAt') IS NULL
         AND (SELECT COUNT(*) FROM orchestration_v2_projection_turn_items i
              WHERE i.thread_id = t.thread_id) >= 20
       ORDER BY t.updated_at DESC LIMIT 1`,
    )
    .get();
  db.close();
  return row.thread_id;
}

function pairingUrl() {
  const output = NodeChildProcess.execFileSync(
    process.execPath,
    ["apps/server/src/bin.ts", "pair", "--base-dir", baseDir, "--label", "preship"],
    { encoding: "utf8", windowsHide: true },
  );
  const url = output.match(/^Pairing URL: (\S+)/m)?.[1];
  if (!url) throw new Error("pair printed no Pairing URL");
  return url;
}

const screens = [
  { name: "home", path: "/" },
  { name: "usage", path: "/usage" },
  { name: "thread", path: `/${environmentId}/${encodeURIComponent(threadId)}` },
];

// Web clients stream a browser that runs on the server. Open it in the thread, release control,
// take it back, and type into the streamed page to show input reaches it.
async function takeControl(page, name, url, shot) {
  const press = (locator) => (name === "pc" ? locator.first().click() : locator.first().tap());
  const visible = (role, options) => page.getByRole(role, options).filter({ visible: true });
  await page.goto(new URL(screens.at(-1).path, url.origin).href);
  await page.waitForTimeout(5_000);
  const address = page.getByPlaceholder("Search or enter URL").filter({ visible: true });
  if ((await address.count()) === 0) {
    await press(visible("button", { name: "Toggle right panel" }));
    await page.waitForTimeout(1_500);
  }
  if ((await address.count()) === 0) {
    await press(visible("button", { name: /^Browser/ }));
    await page.waitForTimeout(4_000);
  }
  await address.first().fill(url.origin);
  await address.first().press("Enter");
  await page.waitForTimeout(8_000);

  const status = async (step) => {
    const text = (await visible("status").allTextContents()).join(" | ");
    results.push({ profile: name, step, status: text });
  };
  const take = visible("button", { name: "Take control" });
  const release = visible("button", { name: "Release control" });
  await status("opened");
  if ((await release.count()) > 0) {
    await press(release);
    await page.waitForTimeout(2_000);
    await status("released");
    await shot("browser-released");
  }
  await press(take);
  await page.waitForTimeout(2_000);
  await status("taken");
  const canvas = page.locator("[data-server-browser-surface] canvas").filter({ visible: true });
  // A blank corner, so Tab then lands on the page's first field at every size.
  const corner = { position: { x: 12, y: 12 } };
  await (name === "pc" ? canvas.first().click(corner) : canvas.first().tap(corner));
  await page.keyboard.press("Tab");
  await page.keyboard.type("preship", { delay: 60 });
  await page.waitForTimeout(3_000);
  await shot("browser-typed");
}

const wanted = args.only?.split(",") ?? Object.keys(profiles);
const results = [];
for (const name of wanted) {
  const { engine, options } = profiles[name];
  const browser = await engine.launch({ headless: true });
  try {
    const context = await browser.newContext({ ...options, colorScheme: "dark" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error.message).slice(0, 200)));
    const url = new URL(pairingUrl());
    await page.goto(url.href);
    await page.waitForURL((current) => !current.pathname.startsWith("/pair"), { timeout: 90_000 });
    const shot = async (screen) => {
      const file = NodePath.join(outDir, `${name}-${screen}.png`);
      await page.screenshot({ path: file });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      results.push({ profile: name, screen, file, overflow });
    };
    for (const screen of screens) {
      await page.goto(new URL(screen.path, url.origin).href);
      await page.waitForLoadState("load");
      // Provider usage arrives over the socket with no DOM-ready signal of its own.
      await page.waitForTimeout(8_000);
      // A dev server opens its bootstrap thread over "/", so go back through the header button.
      if (screen.name === "home" && new URL(page.url()).pathname !== "/") {
        await page.getByRole("button", { name: "Home", exact: true }).first().click();
        await page.waitForTimeout(3_000);
      }
      await shot(screen.name);
      if (screen.name === "home") {
        // Home ends with its own usage strip, below the fold on every size.
        const strip = page
          .getByRole("link", { name: /^Usage limits:/ })
          .or(page.getByRole("button", { name: /^Usage limits:/ }));
        if ((await strip.count()) > 0) {
          await strip.last().scrollIntoViewIfNeeded();
          await page.waitForTimeout(1_000);
          await shot("home-strip");
        }
      }
    }
    if (name === "iphone") {
      // The compact usage strip sits in the sidebar, which phone layouts keep closed.
      await page.locator('[data-slot="sidebar-trigger"]').filter({ visible: true }).first().tap();
      await page.waitForTimeout(2_000);
      await shot("sidebar");
    }
    await takeControl(page, name, url, shot);
    results.push({ profile: name, pageErrors: errors });
  } finally {
    await browser.close();
  }
}
console.log(JSON.stringify({ threadId, results }, null, 1));

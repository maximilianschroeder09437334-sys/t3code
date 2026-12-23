# Usage and limits

Track token usage, cache hit rates, estimated API-equivalent costs, and pooled subscription quotas across all connected environments.

- **Open Usage**: Click **Usage** in the sidebar, press `mod+u` (web/desktop outside terminals), or pick **Usage** on mobile.
- **Quick shortcuts** (web/desktop on Usage): `C` (Cost), `T` (Tokens), `L` (Limits), `mod+Shift+1/2/3/4` (24h / 7d / 30d / 90d), `Esc` (back).

## Understand your usage

Usage aggregates history across Codex, Claude Code, Grok Build, OpenCode, Antigravity, Pi, and Muse Code from your selected environments. Estimates reflect API-equivalent rates (not your subscription bill); **Premium** shows Fast/Ultrafast surcharge, and **Other** shows unsplit provider-reported costs.

- **Retention**: Servers keep usage history and limit history for **180 days** by default (preserving Claude history after Claude's 30-day cleanup). Change `usageHistoryRetentionDays` in `<t3-home>/userdata/settings.json` (e.g. `365` or `"unlimited"`; views show up to 90 days).
- **Custom data directories**: Honors `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `GROK_HOME`, `PI_CODING_AGENT_DIR` / `PI_CODING_AGENT_SESSION_DIR`, `OPENCODE_DATA_DIR`, `ANTIGRAVITY_DATA_DIR`, and `XDG_DATA_HOME` (Muse). Use absolute or `~/` paths. Set `T3CODE_HOST_ID` to pin a container's host identity.
- **Exclusions**: Codex and Claude Code 2.0.63+ text-generation runs (titles, commits, PR text, review guides) are not included.

## Read usage from the CLI

Run these commands on the machine hosting your T3 Code server. Each prints one JSON object for the running local environment. Use `--base-dir /path/to/t3-home` or `T3CODE_HOME` to select another local server.

```sh
t3 usage limits
t3 usage tokens
t3 usage cost --since 2026-09-01 --until 2026-09-26
```

`limits` reads cached quotas, counts duplicate accounts once, and reports remaining percentages, reset times, and when each account was checked. A `null` value means unknown: for `remainingPercent` the window has reset since the last reading, and for the `availableCount` of reset credits the last check could not confirm them. `failedAt` marks an account whose last check failed, so its numbers are the last known ones. HTTP quotas appear under `quotaSources`. Check `notices` for failed readings. The command never refreshes providers or spends reset credits.

`tokens` and `cost` report daily totals by model. Each date defaults to today in UTC. Both dates are inclusive. Token totals count reasoning tokens once. Costs estimate what the same usage would cost at API rates. In `cost`, check `cacheSavingsStatus` before using `cacheSavingsUsd`. Check `unpricedRecords` for records with no known price and `accessRequests` for providers awaiting usage access in the app.

## Custom model prices and filtering

- **Custom prices & model mapping**: Open the environment dropdown on **Usage → Model prices** (or click **Set price** on an unpriced model) to set USD per million input/output/cache tokens, or set **Map to** to merge a preview/alias model ID into a target model's totals.
- **Filter models**: Add `usageModelFilter` to `<t3-home>/userdata/settings.json` (applied before **Map to**):

```json
{
  "usageModelFilter": {
    "include": [{ "provider": "claude", "model": "orbit-1" }, { "model": "orbit-2" }],
    "exclude": [{ "model": "drift-9" }]
  }
}
```

## Estimate what subscription limits hold

**Usage → Usage** shows what your Claude Code and Codex work would cost at API prices, with the same
periods, model breakdown and totals as the Cost view. Press `u` on the Usage page to open it. Other
providers do not appear in this view.

T3 also estimates how much API-priced work a full weekly or 5-hour window holds. Budgets use that
figure to show what is left.

Providers publish limits only as percentages, so the cost that fills a whole window has to be
estimated. It comes from the first of these that is available:

1. **Calibrated:** this account's open window, comparing its live used percentage with the cost
   Usage sees from the window's start up to that reading. It needs at least 5% of a weekly or 10%
   of a 5-hour window, a successful limit check from the last 15 minutes, and complete usage from
   every environment that may use the same account. It is skipped when the selected environments
   use more than one account, or when another environment's usage can't be matched to an account.
   Transcripts don't record their account, so it is also skipped when a provider's history sits in
   a home T3 can't tie to the account (a disabled or signed-out instance, or a default home kept
   after the instance moved), and for a window that opened before this browser first saw the
   account on that instance, such as right after switching accounts.
2. **Earlier window:** the last calibration of the same account and plan from the past 21 days,
   kept in this browser.
3. **Public estimate:** third-party measurements for the plan, from November 2026. Claude Pro
   ($20) about $165 a week and $13 per 5 hours, Max 5x ($100) about $1,250 and $125, Max 20x /
   Ultra ($200) about $1,600 and $280. ChatGPT Plus about $55 and $7.50, Pro 100 about $350, Pro 200 about $700 and Pro 500
   about $1,650 a week. Pro 5-hour figures are derived from the weekly figure.

A window reads **No limit** only when a current, successful check of a plan known to drop that
window, such as ChatGPT Pro's 5-hour window, lists no such window, and never when the selected
environments use more than one account. Otherwise a missing window reads
as an estimate or **Unknown**.

Select the info icon under the headline to see which source each window uses and to set your plan.
The plan is detected from the account's sign-in when possible. A Claude sign-in that only says Max,
or no plan at all, counts as Max 5x ($100); Codex defaults to Plus. Models count by their API price, because providers publish no per-model weights for
the shared limits. Usage that Usage cannot see, such as the Claude or ChatGPT apps or other
machines, also fills the limits, so calibrated figures read low when you use those. These are
estimates, not provider figures.

## Subscription limits

**Usage → Limits** pools subscription quotas per provider across connected environments and hubs (deduplicating the same account signed in on multiple machines).

- **In chat**: Run `/usage-limits` in the composer to view the current model's snapshot without running the agent, or enable **Settings → Appearance → Thread details → Usage limits** (web/desktop). Drag the grip at an item's left edge to move it on the thread details card.
- **Unknown and last known limits**: A limit reads **Unknown** once its reset time has passed, until the next successful check. A pooled limit reads **Unknown** as soon as one of its accounts is unknown. After a failed check, the last good values stay visible with the time they were read.
- **Claude tokens**: A `claude setup-token` token cannot read its own limits, so T3 asks the stored Claude sign-in. If that sign-in is known to be another account or workspace, the token's limits stay unknown.
- **Reset credits**: Click an account segment/row to inspect plan details and redeem banked Codex/Claude reset credits via **Use reset** (Claude resets unavailable on macOS Keychain logins).
- **Provider notes**:
  - **OpenCode**: OpenCode 2 servers with usage reporting show Go allowances and Console budgets for the connected workspace. Local servers can also report Go usage from a Go API key (`OPENCODE_API_KEY`).
  - **Grok Build**: Reports monthly Auto + API quotas via `CURSOR_AUTH_TOKEN` or default-endpoint sign-in/`CURSOR_API_KEY`.
  - **Antigravity**: Google sign-ins report the Gemini and Claude/GPT 5-hour and weekly limits through `agy usage`, which needs Antigravity 1.5.22 or newer. The same Google account is not matched across environments, so it can appear once per environment.
  - **Muse Code**: Reports session/weekly limits after running in a thread (not persisted across restarts).
  - Pure API-key accounts generally do not report subscription limits.
- **Mobile widget**: Add the **Subscription usage** widget on iOS or Android to monitor Codex and Claude quotas from your home screen.

## Connect a CLIProxyAPI hub

Open **Settings → Providers → Usage providers → Add hub**, choose the environment, and enter the hub URL and management key. Pools Codex, Claude, and Grok accounts under **Usage → Limits** (including Codex **Use reset**). Configure the provider's endpoint to the same URL if you want threads to display that hub's limits.

## Connect an HTTP quota source

Open **Settings → Providers → Usage providers → Add HTTP source** with a GET endpoint (and optional bearer token) returning:

```json
{
  "version": 1,
  "accounts": [
    {
      "id": "primary",
      "label": "My coding plan",
      "providerInstanceId": "work-codex",
      "windows": [
        {
          "id": "monthly",
          "kind": "monthly",
          "label": "Monthly budget",
          "usedPercent": 35,
          "resetsAt": "2026-12-01T00:00:00Z"
        }
      ]
    }
  ]
}
```

`kind` is `session`, `weekly`, `monthly`, or `other`. Setting `providerInstanceId` binds the quota windows to that instance's thread details card.

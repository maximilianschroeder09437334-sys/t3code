import { expect, it } from "@effect/vitest";
import { UPDATE_WATCHDOG_PS1 } from "./watchdogScript.ts";

it("emits only refusal and diagnostic operations across try, catch and finally", () => {
  const source = UPDATE_WATCHDOG_PS1.replace(/<#[\s\S]*?#>/g, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  const permitted = [
    /^param\($/,
    /^\[Parameter\(Mandatory\)\] \[string\] \$PlanFile$/,
    /^\)$/,
    /^\$ErrorActionPreference = 'Stop'$/,
    /^\$refusal = 'native-adapter-unsupported'$/,
    /^try \{$/,
    /^} catch \{$/,
    /^} finally \{$/,
    /^}$/,
    /^throw "T3 watchdog refused: \$refusal; native-verification-adapter-unsupported\. Existing exclusion and evidence retained\."$/,
    /^\[Console\]::Error\.WriteLine\(\$_\.Exception\.Message\)$/,
    /^exit 1$/,
  ];
  for (const line of source)
    expect(
      permitted.some((pattern) => pattern.test(line)),
      line,
    ).toBe(true);
  expect(source.filter((line) => line.startsWith("throw "))).toHaveLength(1);
  expect(source).toContain("} catch {");
  expect(source).toContain("} finally {");
  expect(source.slice(source.indexOf("} finally {") + 1)).toEqual(["}"]);
  // No hash-refusal, restore, status failure or cleanup path can reach a native command.
  expect(UPDATE_WATCHDOG_PS1).not.toMatch(
    /Start-Process|Stop-Process|robocopy|schtasks|Remove-Item|Set-Content|Get-Content|Write-Status/,
  );
});

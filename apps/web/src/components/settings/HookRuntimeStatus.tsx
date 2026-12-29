import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { hooksRuntime } from "~/state/hooks";
import { useEnvironmentQuery } from "~/state/query";
import { Button } from "../ui/button";
import { HookFold } from "./HookFold";
import { T, Var, useGT } from "gt-react";

export function HookRuntimeStatus({
  environmentId,
  projectId,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(hooksRuntime({ environmentId, input: { projectId } }));
  return (
    <div className="px-3 py-3 sm:px-4">
      <HookFold
        label={
          <span className="font-medium">
            <T>Timers and recovery incidents</T>
          </span>
        }
      >
        <div className="flex flex-col gap-3 pt-3">
          <div>
            <Button variant="outline" size="sm" onClick={query.refresh}>
              <T>Refresh status</T>
            </Button>
          </div>
          {query.error !== null ? (
            <p role="alert" className="text-sm text-destructive">
              {query.error}
            </p>
          ) : null}
          {query.isPending ? (
            <p role="status" className="text-sm text-muted-foreground">
              <T>Loading runtime state...</T>
            </p>
          ) : null}
          {query.data !== null ? (
            <>
              {query.data.leases.length === 0 && query.data.incidents.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  <T>No timers or incidents recorded for this project.</T>
                </p>
              ) : null}
              {query.data.leases.map((lease) => (
                <div key={lease.id} className="flex flex-col gap-1 text-sm">
                  <p>
                    <T>
                      Computer use: <Var>{lease.status}</Var>; reminder{" "}
                      <Var>{lease.notification}</Var>.
                    </T>
                  </p>
                  <p className="text-muted-foreground">
                    <T>
                      Estimate ends <Var>{new Date(lease.expiresAt).toLocaleString()}</Var>. Native
                      release:{" "}
                      <Var>{lease.backendEnded ? gt`reported acknowledged` : gt`not proven`}</Var>.
                    </T>
                  </p>
                </div>
              ))}
              {query.data.incidents.map((incident) => (
                <div key={incident.id} className="flex flex-col gap-1 text-sm">
                  <p>
                    {incident.event.replaceAll("_", " ")}: {incident.status}
                  </p>
                  <p className="whitespace-pre-wrap text-muted-foreground">{incident.summary}</p>
                  <p className="text-xs text-muted-foreground">
                    <T>
                      <Var>{incident.attempts}</Var> repair attempts; updated{" "}
                      <Var>{new Date(incident.updatedAt).toLocaleString()}</Var>.
                    </T>
                  </p>
                </div>
              ))}
              <p className="text-xs text-muted-foreground">
                <T>
                  Checked <Var>{new Date(query.data.checkedAt).toLocaleString()}</Var>.
                </T>
              </p>
            </>
          ) : null}
        </div>
      </HookFold>
    </div>
  );
}

import * as HomeProjectScopes from "@t3tools/client-runtime/state/home-project-scopes";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SidebarProjectGroupingMode } from "@t3tools/contracts/settings";
import { m, type MessageResolver } from "../../i18n/messages";

export {
  homeProjectDisplayNamesByKey,
  homeProjectIconFallbacksByKey,
  resolveHomeProjectFilterScope,
  sortHomeProjectScopes,
  type HomeProjectScope,
  type HomeProjectSortOrder,
} from "@t3tools/client-runtime/state/home-project-scopes";

export function buildHomeProjectScopes(
  input: {
    readonly projects: ReadonlyArray<EnvironmentProject>;
    readonly environmentId: EnvironmentId | null;
    readonly projectGroupingMode: SidebarProjectGroupingMode;
  },
  resolve: MessageResolver = m,
): ReadonlyArray<HomeProjectScopes.HomeProjectScope> {
  return HomeProjectScopes.buildHomeProjectScopes(input, resolve);
}

/**
 * The scopes Home's project pills select. A key that no longer names a project is skipped, so a
 * removed project cannot filter the list down to nothing; no valid key selects every project (null).
 */
export function resolveHomeProjectFilterScopes(
  scopes: ReadonlyArray<HomeProjectScopes.HomeProjectScope>,
  projects: ReadonlyArray<EnvironmentProject>,
  options: {
    readonly selectedProjectKeys: ReadonlyArray<string>;
    readonly projectGroupingMode: SidebarProjectGroupingMode;
  },
): ReadonlyArray<HomeProjectScopes.HomeProjectScope> | null {
  const resolved = new Map<string, HomeProjectScopes.HomeProjectScope>();
  for (const key of options.selectedProjectKeys) {
    const scope = HomeProjectScopes.resolveHomeProjectFilterScope(scopes, projects, {
      selectedProjectKey: key,
      projectGroupingMode: options.projectGroupingMode,
    });
    if (scope !== null) resolved.set(scope.key, scope);
  }
  return resolved.size === 0 ? null : [...resolved.values()];
}

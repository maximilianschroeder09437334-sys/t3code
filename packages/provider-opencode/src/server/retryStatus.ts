import type { OrchestrationV2ProviderFailure } from "@t3tools/contracts/orchestrationV2";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";

// OpenCode retries a refused model connection for about a minute, but a port with no
// listener does not start one by itself, so waiting only hides the outage.
const REFUSED = /\bECONNREFUSED\b|connection refused/i;
const LOADING = /\bloading model\b|\bmodel (?:is )?(?:still )?loading\b/i;
const BUSY =
  /\b(?:429|503)\b|too many requests|overloaded|service unavailable|no (?:free |available )?slots?|server (?:is )?busy/i;

/** Why OpenCode is retrying a model request, as T3 reports it. */
export type OpenCodeRetryKind = "endpoint_unavailable" | "model_loading" | "waiting_for_compute";

export function classifyOpenCodeRetry(message: string): OpenCodeRetryKind | null {
  if (REFUSED.test(message)) return "endpoint_unavailable";
  if (LOADING.test(message)) return "model_loading";
  if (BUSY.test(message)) return "waiting_for_compute";
  return null;
}

/** The failure for a model endpoint with nothing listening; T3 never starts model servers itself. */
export function endpointUnavailableFailure(model: string): OrchestrationV2ProviderFailure {
  return makeProviderFailure({
    message: `Model server offline: nothing is listening at the endpoint for ${model} (connection refused). OpenCode is running, but its model server is not. Start that server (for a local model, its inference server), then send your message again.`,
    code: "endpoint_unavailable",
    class: "transport_error",
    retryable: false,
  });
}

/** The failure a running retry shows, naming whether the model is loading or waiting for compute. */
export function retryingFailure(message: string): OrchestrationV2ProviderFailure {
  const kind = classifyOpenCodeRetry(message);
  const prefix =
    kind === "model_loading"
      ? "Model server is starting and still loading the model. "
      : kind === "waiting_for_compute"
        ? "Model server is busy; waiting for compute. "
        : "";
  return makeProviderFailure({
    message: `${prefix}${message.trim() || "The model provider failed the request."}`,
    code: kind,
    class: "provider_error",
    retryable: true,
  });
}

import { useServerConfigs } from "~/state/entities";
import { useState } from "react";
import { webPushCompletionsEnabled } from "../../webPushPreferences";
import { isWebPushOrigin } from "@t3tools/shared/notificationCompanion";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type AtomCommand,
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { isInstalledWebApp } from "~/lib/installedWebApp";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  webPushInfo,
  webPushPrepare,
  webPushSubscribe,
  webPushTest,
  webPushUnsubscribe,
} from "~/state/webPush";
import { Button } from "../ui/button";
import { SettingsRow } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { msg, T, useGT } from "gt-react";
import { m } from "~/i18n/messages";

function applicationServerKey(value: string): Uint8Array<ArrayBuffer> {
  const text = atob(
    value.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - (value.length % 4)) % 4),
  );
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}
export function WebPushNotifications() {
  const { target } = useSettingsScope();
  const primary = usePrimaryEnvironmentId();
  const environmentId = target?.environmentId ?? primary;
  return environmentId === null ? null : (
    <DeviceWebPush key={environmentId} environmentId={environmentId} />
  );
}
function DeviceWebPush({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const serverSupported =
    useServerConfigs().get(environmentId)?.environment.capabilities.webPushNotifications === true;
  const info = useEnvironmentQuery(
    serverSupported ? webPushInfo({ environmentId, input: undefined }) : null,
  );
  const prepare = useAtomCommand(webPushPrepare);
  const subscribe = useAtomCommand(webPushSubscribe);
  const unsubscribe = useAtomCommand(webPushUnsubscribe);
  const test = useAtomCommand(webPushTest);
  const canSubscribe = useAtomValue(webPushSubscribe.permissionAtom(environmentId));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [currentId, setCurrentId] = useState<string | null>(() =>
    localStorage.getItem(`t3:web-push:${environmentId}`),
  );
  const supported =
    serverSupported &&
    isWebPushOrigin(window.location.protocol, window.isSecureContext) &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window;
  const isDesktopApp = window.location.protocol === "t3code:";
  const standalone = isInstalledWebApp();
  const isAppleMobile =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const enable = async () => {
    if (busy || !canSubscribe || !supported) return;
    setBusy(true);
    setMessage(null);
    const result = await registerBrowserPush({
      environmentId,
      prepare,
      subscribe,
      savedStatus: info.data?.subscriptions.find((value) => value.id === currentId)?.lastStatus,
    });
    setBusy(false);
    setMessage(result.message);
    if (result.id !== null) {
      setCurrentId(result.id);
      info.refresh();
    }
  };
  const sendTest = async () => {
    if (currentId === null) return;
    setBusy(true);
    const result = await test({ environmentId, input: { id: currentId } });
    setBusy(false);
    setMessage(
      result._tag === "Success"
        ? gt`Test queued. Confirm the notification appears on this device.`
        : String(squashAtomCommandFailure(result)),
    );
    info.refresh();
  };
  const disable = async () => {
    if (currentId === null) return;
    setBusy(true);
    const result = await unsubscribe({ environmentId, input: { id: currentId } });
    setBusy(false);
    if (result._tag === "Success") {
      localStorage.removeItem(`t3:web-push:${environmentId}`);
      setCurrentId(null);
      setMessage(gt`Companion notifications disabled for this environment.`);
      info.refresh();
    } else setMessage(String(squashAtomCommandFailure(result)));
  };
  return (
    <div>
      <SettingsRow
        title={gt`Background notifications`}
        description={gt`Receive direct replies, input requests and important agent pings. Routine agent updates stay muted.`}
        control={
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={busy || !canSubscribe || !supported || (isAppleMobile && !standalone)}
              onClick={() => void enable()}
            >
              {busy
                ? gt`Working...`
                : isDesktopApp
                  ? gt`Enable in a browser`
                  : currentId
                    ? gt`Refresh notifications`
                    : gt`Enable notifications`}
            </Button>
            {currentId !== null ? (
              <>
                <Button variant="outline" size="sm" disabled={busy} onClick={() => void sendTest()}>
                  <T>Send test</T>
                </Button>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => void disable()}>
                  <T>Disable</T>
                </Button>
              </>
            ) : null}
          </div>
        }
      />
      <div className="px-4 pb-4 text-sm text-muted-foreground">
        <span className="mt-2 block">
          <T>
            Install T3 Code Maxi from this server's HTTPS address using Add to Home Screen, then
            enable notifications from that app. Alerts open the matching chat here without switching
            apps.
          </T>
        </span>
        {!supported ? (
          <span className="mt-2 block">
            {isDesktopApp
              ? gt`Set up the companion on your iPad or phone in a browser using this server's HTTPS address. The desktop app uses Thread notifications above.`
              : gt`Use an updated T3 server, a supported browser and a valid HTTPS connection.`}
          </span>
        ) : null}
        {isAppleMobile && !standalone ? (
          <span className="mt-2 block">
            <T>Open the T3 Code Maxi Home Screen icon to enable iPad notifications.</T>
          </span>
        ) : null}
        {message !== null ? (
          <span className="mt-2 block" role="status">
            {message}
          </span>
        ) : null}
        {info.error !== null ? (
          <span className="mt-2 block" role="alert">
            {info.error}
          </span>
        ) : null}
        {info.data?.subscriptions.find((value) => value.id === currentId)?.lastStatus === 201 ? (
          <span className="mt-2 block">
            <T>
              The push service accepted the last notification. Confirm it appeared on this device.
            </T>
          </span>
        ) : null}
        {[404, 410].includes(
          info.data?.subscriptions.find((value) => value.id === currentId)?.lastStatus ?? -1,
        ) ? (
          <span className="mt-2 block">
            <T>This device registration expired. Enable it again to reconnect.</T>
          </span>
        ) : null}
      </div>
    </div>
  );
}

type RunCommand<C> =
  C extends AtomCommand<infer W, infer A, infer E>
    ? (value: W) => Promise<AtomCommandResult<A, E>>
    : never;

async function registerBrowserPush({
  environmentId,
  prepare,
  subscribe,
  savedStatus,
}: {
  readonly environmentId: EnvironmentId;
  readonly prepare: RunCommand<typeof webPushPrepare>;
  readonly subscribe: RunCommand<typeof webPushSubscribe>;
  readonly savedStatus: number | null | undefined;
}): Promise<{ readonly id: string | null; readonly message: string }> {
  try {
    // iPad requires the permission request to begin in this direct click handler.
    const permission = await Notification.requestPermission();
    if (permission !== "granted")
      throw new Error(
        "Allow notifications for this Home Screen app in iPad Settings, then try again.",
      );
    const configured = await prepare({ environmentId, input: undefined });
    if (configured._tag === "Failure")
      throw new Error(String(squashAtomCommandFailure(configured)));
    const registration = await navigator.serviceWorker.register("/notifications-sw.js", {
      scope: `/notifications/${encodeURIComponent(environmentId)}/`,
      updateViaCache: "none",
    });
    // This registration need not control the current page. `ready` would wait
    // for a controlling worker and hang outside this environment's scope.
    if (registration.active === null) {
      const worker = registration.installing ?? registration.waiting;
      if (worker === null)
        throw new Error("The notification worker did not start. Try enabling again.");
      await new Promise<void>((resolve, reject) => {
        const changed = () => {
          if (worker.state === "activated" || worker.state === "redundant") {
            worker.removeEventListener("statechange", changed);
            if (worker.state === "activated") resolve();
            else reject(new Error("The notification worker could not activate. Try again."));
          }
        };
        worker.addEventListener("statechange", changed);
        changed();
      });
    }
    let browserSubscription = await registration.pushManager.getSubscription();
    if (browserSubscription !== null && (savedStatus === 404 || savedStatus === 410)) {
      await browserSubscription.unsubscribe();
      browserSubscription = null;
    }
    if (browserSubscription === null)
      browserSubscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: applicationServerKey(configured.value.publicKey),
      });
    const json = browserSubscription.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth)
      throw new Error("This browser did not return a complete push subscription.");
    const saved = await subscribe({
      environmentId,
      input: {
        endpoint: json.endpoint,
        notifyOnCompletion: webPushCompletionsEnabled(),
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
        // oxlint-disable-next-line t3code/no-untranslated-copy -- device name stored on the server
        label: "T3 Code Maxi Home Screen",
      },
    });
    if (saved._tag === "Failure") throw new Error(String(squashAtomCommandFailure(saved)));
    localStorage.setItem(`t3:web-push:${environmentId}`, saved.value.id);
    return {
      id: saved.value.id,
      message: m(
        msg("Connected. Alerts open this app. Send a test to check delivery on this device."),
      ),
    };
  } catch (error) {
    return {
      id: null,
      message:
        error instanceof Error ? error.message : m(msg("Notifications could not be enabled.")),
    };
  }
}

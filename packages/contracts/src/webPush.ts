import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";
export const WebPushSubscription = Schema.Struct({
  endpoint: TrimmedNonEmptyString.check(Schema.isMaxLength(4096)),
  keys: Schema.Struct({
    p256dh: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
    auth: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  }),
  label: Schema.optional(Schema.String.check(Schema.isMaxLength(80))),
  notifyOnCompletion: Schema.optional(Schema.Boolean),
});
export type WebPushSubscription = typeof WebPushSubscription.Type;
// A preference update never creates, transfers or re-enables a subscription.
export const WebPushSubscribeInput = Schema.Union([
  WebPushSubscription,
  Schema.Struct({ id: TrimmedNonEmptyString, notifyOnCompletion: Schema.Boolean }),
]);
export type WebPushSubscribeInput = typeof WebPushSubscribeInput.Type;
export const WebPushInfo = Schema.Struct({
  publicKey: Schema.NullOr(Schema.String),
  subscriptions: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      label: Schema.String,
      enabled: Schema.Boolean,
      lastStatus: Schema.NullOr(Schema.Number),
    }),
  ),
});
export type WebPushInfo = typeof WebPushInfo.Type;
export class WebPushError extends Schema.TaggedError<WebPushError>()("WebPushError", {
  reason: Schema.Literals(["storage", "endpoint", "not-found", "delivery", "rate-limited"]),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message() {
    switch (this.reason) {
      case "endpoint":
        return "Use a valid HTTPS subscription from a supported browser push service.";
      case "not-found":
        return "This browser's push subscription was not found. Enable notifications on this device again.";
      case "delivery":
        return "The push service did not accept the notification. Check the delivery status and reconnect this device if needed.";
      case "rate-limited":
        return "A test was recently queued. Wait a minute before sending another.";
      case "storage":
        return "Notification registration could not be read or saved.";
    }
  }
}
// Android devices receive their pushes straight from this server through FCM, not a browser push service.
export const AndroidPushRegistration = Schema.Struct({
  deviceId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  // The native receiver only shows pushes that carry the identity it was configured with.
  userId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  token: TrimmedNonEmptyString.check(Schema.isMaxLength(4096)),
  packageName: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
  label: Schema.optional(Schema.String.check(Schema.isMaxLength(80))),
  notifyOnCompletion: Schema.optional(Schema.Boolean),
});
export type AndroidPushRegistration = typeof AndroidPushRegistration.Type;

package expo.modules.t3nativecontrols

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import java.io.File

/**
 * Reopens the app after it updated itself. The in-app update leaves its download folder in the
 * cache while the installer runs (apkUpdateSteps.ts), so only that update reopens the app.
 */
class T3PackageReplacedReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
    val download = File(context.cacheDir, UPDATE_DIRECTORY)
    if (!download.exists()) return
    download.deleteRecursively()
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    // Android may block an activity start from the background without telling us, so the
    // notification stays as the way back; the app clears it when it starts.
    postUpdatedNotification(context, launch)
    runCatching { context.startActivity(launch) }
  }
}

private const val UPDATE_DIRECTORY = "t3-apk-update"
private const val CHANNEL_ID = "t3-app-updated"
internal const val APP_UPDATED_NOTIFICATION_ID = 7344

// areNotificationsEnabled is false until the user grants notifications (Android 13+).
@SuppressLint("MissingPermission")
private fun postUpdatedNotification(context: Context, launch: Intent) {
  val notifications = NotificationManagerCompat.from(context)
  if (!notifications.areNotificationsEnabled()) return
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
    notifications.createNotificationChannel(
      NotificationChannel(CHANNEL_ID, "App updates", NotificationManager.IMPORTANCE_HIGH)
    )
  }
  val icon = context.resources
    .getIdentifier("notification_icon", "drawable", context.packageName)
    .takeIf { it != 0 } ?: context.applicationInfo.icon
  val open = PendingIntent.getActivity(
    context,
    APP_UPDATED_NOTIFICATION_ID,
    launch,
    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
  )
  val label = context.applicationInfo.loadLabel(context.packageManager)
  val notification = NotificationCompat.Builder(context, CHANNEL_ID)
    .setSmallIcon(icon)
    .setContentTitle("$label updated")
    .setContentText("Tap to open it.")
    .setContentIntent(open)
    .setAutoCancel(true)
    .setPriority(NotificationCompat.PRIORITY_HIGH)
    .build()
  runCatching { notifications.notify(APP_UPDATED_NOTIFICATION_ID, notification) }
}

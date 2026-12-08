package expo.modules.t3nativecontrols

import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/**
 * Downloads the app update through the system DownloadManager. Android drops an app's own sockets
 * once it leaves the screen, while the system download keeps going.
 */
internal object T3ApkDownload {
  private const val PREFS = "t3-apk-update"
  private const val KEY_ID = "downloadId"
  // DownloadManager only writes to shared or app-specific external storage.
  private const val STAGING_NAME = "t3-apk-update.apk"

  /** Removes the system download a run left behind, including its partial file. */
  fun cancel(context: Context) {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val id = prefs.getLong(KEY_ID, -1L)
    if (id >= 0) context.getSystemService(DownloadManager::class.java).remove(id)
    prefs.edit().remove(KEY_ID).apply()
  }

  /** Downloads [url] and copies the finished file to [target]. */
  suspend fun download(
    context: Context,
    url: String,
    target: File,
    onProgress: (bytesWritten: Long, totalBytes: Long) -> Unit
  ) {
    cancel(context)
    val manager = context.getSystemService(DownloadManager::class.java)
    val folder = context.getExternalFilesDir(null) ?: error("The app has no storage for the download.")
    val staging = File(folder, STAGING_NAME)
    staging.delete()
    val request = DownloadManager.Request(Uri.parse(url))
      .setDestinationUri(Uri.fromFile(staging))
      .setTitle(context.applicationInfo.loadLabel(context.packageManager))
      .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
    val id = manager.enqueue(request)
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putLong(KEY_ID, id).apply()
    try {
      while (true) {
        val state = query(manager, id) ?: error("The download was cancelled.")
        when (state.status) {
          DownloadManager.STATUS_SUCCESSFUL -> break
          DownloadManager.STATUS_FAILED -> error("The download failed (code ${state.reason}).")
          else -> onProgress(state.bytesWritten, state.totalBytes)
        }
        delay(500)
      }
      withContext(Dispatchers.IO) {
        target.parentFile?.mkdirs()
        staging.copyTo(target, overwrite = true)
      }
    } finally {
      cancel(context)
    }
  }

  private class State(val status: Int, val reason: Int, val bytesWritten: Long, val totalBytes: Long)

  private fun query(manager: DownloadManager, id: Long): State? =
    manager.query(DownloadManager.Query().setFilterById(id))?.use { cursor ->
      if (!cursor.moveToFirst()) return null
      fun long(column: String) = cursor.getLong(cursor.getColumnIndexOrThrow(column))
      State(
        status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS)),
        reason = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON)),
        bytesWritten = long(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR),
        totalBytes = long(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)
      )
    }
}

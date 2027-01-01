package expo.modules.t3nativecontrols

import android.app.Application
import android.content.Context
import com.facebook.react.modules.network.OkHttpClientFactory
import com.facebook.react.modules.network.OkHttpClientProvider
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package
import java.io.File
import okhttp3.Cache
import okhttp3.Protocol

/**
 * Keeps requests that run at the same time on separate connections. HTTP/2 puts all requests to a
 * host on one, and React Native sets no timeout or ping that would notice when it dies silently, as
 * it does behind a VPN that was paused. Each new attempt would then wait on the dead connection
 * until Android's own retransmission gets through, whose delay doubles each time. With HTTP/1.1 a
 * given-up attempt closes its connection and the next one opens another.
 *
 * Expo finds this class by its file name and runs it before React Native creates its first client.
 */
class T3NetworkPackage : Package {
  override fun createApplicationLifecycleListeners(context: Context) =
    listOf(
      object : ApplicationLifecycleListener {
        override fun onCreate(application: Application) {
          OkHttpClientProvider.setOkHttpClientFactory(http1ClientFactory(application.cacheDir))
        }
      }
    )
}

internal fun http1ClientFactory(cacheDir: File): OkHttpClientFactory {
  // React Native's own folder and size. One cache for all clients, since two must not share a folder.
  val cache = Cache(File(cacheDir, "http-cache"), HTTP_CACHE_BYTES)
  return OkHttpClientFactory {
    OkHttpClientProvider.createClientBuilder()
      .cache(cache)
      .protocols(listOf(Protocol.HTTP_1_1))
      .build()
  }
}

private const val HTTP_CACHE_BYTES = 10L * 1024 * 1024

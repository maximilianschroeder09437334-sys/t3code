package expo.modules.t3nativecontrols

import android.app.Application
import android.content.Context
import com.facebook.react.modules.network.OkHttpClientFactory
import com.facebook.react.modules.network.OkHttpClientProvider
import com.facebook.react.modules.network.ReactCookieJarContainer
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package
import java.util.concurrent.TimeUnit
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import okhttp3.Protocol

/**
 * Keeps a connection that died silently, as it does behind a VPN that was paused, from holding up
 * new requests. React Native sets no timeout or ping that would notice it, so whatever lands on it
 * waits for Android's own retransmission, whose delay doubles each time.
 *
 * Expo finds this class by its file name and runs it before React Native creates its first client.
 */
class T3NetworkPackage : Package {
  override fun createApplicationLifecycleListeners(context: Context) =
    listOf(
      object : ApplicationLifecycleListener {
        override fun onCreate(application: Application) {
          // From the factory set so far: Expo's request metrics install theirs before this runs.
          val base = OkHttpClientProvider.createClient(application)
          OkHttpClientProvider.setOkHttpClientFactory(SeparateConnections(base))
        }
      }
    )
}

/**
 * Clients like [base], but every request gets a new connection that is closed right after it. Only
 * a redirect or a retry inside the same call may go on using the connection of that call.
 *
 * HTTP/2 would put all requests to a host on one connection, and one that is kept after its request
 * may be dead when the next one takes it. The price is one more handshake per request; the
 * WebSocket carries nearly all traffic.
 */
internal class SeparateConnections(base: OkHttpClient) : OkHttpClientFactory {
  private val base =
    base
      .newBuilder()
      .protocols(listOf(Protocol.HTTP_1_1))
      // Keeps no idle connection. The duration is then only how often the pool looks at open ones.
      .connectionPool(ConnectionPool(0, 5, TimeUnit.MINUTES))
      .build()

  // React Native sets each module's cookies on its own client, and each has its own request limits.
  override fun createNewNetworkModuleClient(): OkHttpClient =
    base.newBuilder().dispatcher(Dispatcher()).cookieJar(ReactCookieJarContainer()).build()
}

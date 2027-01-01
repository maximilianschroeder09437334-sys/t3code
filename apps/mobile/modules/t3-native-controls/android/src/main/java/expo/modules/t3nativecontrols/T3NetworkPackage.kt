package expo.modules.t3nativecontrols

import android.app.Activity
import android.app.Application
import android.content.Context
import android.os.Bundle
import com.facebook.react.modules.network.OkHttpClientFactory
import com.facebook.react.modules.network.OkHttpClientProvider
import com.facebook.react.modules.network.ReactCookieJarContainer
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package
import kotlin.concurrent.thread
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import okhttp3.Protocol

/**
 * Keeps a connection that died silently, as it does behind a VPN that was paused, from holding up
 * new requests. React Native sets no timeout or ping that would notice it, so whatever lands on it
 * waits for Android's own retransmission, whose delay doubles each time.
 *
 * HTTP/2 would put all requests to a host on that one connection. With HTTP/1.1 each request that
 * runs at the same time has its own, and a given-up attempt closes it. Connections left idle would
 * still be reused, so they are dropped whenever the app is opened.
 *
 * Expo finds this class by its file name and runs it before React Native creates its first client.
 */
class T3NetworkPackage : Package {
  override fun createApplicationLifecycleListeners(context: Context) =
    listOf(
      object : ApplicationLifecycleListener {
        override fun onCreate(application: Application) {
          // From the factory set so far: Expo's request metrics install theirs before this runs.
          val factory = SeparateConnections(OkHttpClientProvider.createClient(application))
          OkHttpClientProvider.setOkHttpClientFactory(factory)
          application.registerActivityLifecycleCallbacks(
            object : OnActivityStarted {
              override fun onActivityStarted(activity: Activity) {
                // Closing an encrypted connection writes to it, which Android forbids on the main thread.
                thread(name = "t3-drop-idle-connections") { factory.dropIdle() }
              }
            }
          )
        }
      }
    )
}

/** Clients like [base], but HTTP/1.1 only and with one pool, so that idle connections can be dropped. */
internal class SeparateConnections(private val base: OkHttpClient) : OkHttpClientFactory {
  private val pool = ConnectionPool()

  // React Native sets each module's cookies on its own client, and each has its own request limits.
  override fun createNewNetworkModuleClient(): OkHttpClient =
    base
      .newBuilder()
      .protocols(listOf(Protocol.HTTP_1_1))
      .connectionPool(pool)
      .dispatcher(Dispatcher())
      .cookieJar(ReactCookieJarContainer())
      .build()

  fun dropIdle() = pool.evictAll()
}

private interface OnActivityStarted : Application.ActivityLifecycleCallbacks {
  override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit

  override fun onActivityResumed(activity: Activity) = Unit

  override fun onActivityPaused(activity: Activity) = Unit

  override fun onActivityStopped(activity: Activity) = Unit

  override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit

  override fun onActivityDestroyed(activity: Activity) = Unit
}

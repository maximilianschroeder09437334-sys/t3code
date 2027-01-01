package expo.modules.t3nativecontrols

import com.facebook.react.modules.network.CookieJarContainer
import com.facebook.react.modules.network.OkHttpClientProvider
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread
import okhttp3.Cache
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class T3NetworkPackageTest {
  @Test
  fun clientsOfferOnlyHttp1AndKeepWhatWasSetBefore() {
    val metrics = Interceptor { it.proceed(it.request()) }
    val cache = Cache(File("build/tmp/network-package"), 1024)
    val base =
      OkHttpClientProvider.createClientBuilder().addInterceptor(metrics).cache(cache).build()
    val factory = SeparateConnections(base)
    val first = factory.createNewNetworkModuleClient()
    val second = factory.createNewNetworkModuleClient()

    assertEquals(listOf(Protocol.HTTP_1_1), first.protocols)
    assertEquals(listOf(metrics), first.interceptors)
    assertSame(cache, first.cache)
    assertEquals(0, first.connectTimeoutMillis)
    assertEquals(0, first.readTimeoutMillis)
    assertEquals(0, first.writeTimeoutMillis)
    assertTrue(first.cookieJar is CookieJarContainer)
    assertNotSame(first.cookieJar, second.cookieJar)
    assertNotSame(first.dispatcher, second.dispatcher)
  }

  @Test
  fun anIdleConnectionIsReusedOnlyUntilTheAppIsOpenedAgain() {
    val connections = AtomicInteger()
    ServerSocket(0, 50, InetAddress.getLoopbackAddress()).use { server ->
      thread(isDaemon = true) {
        while (true) {
          val socket = runCatching { server.accept() }.getOrNull() ?: break
          connections.incrementAndGet()
          thread(isDaemon = true) {
            runCatching {
              val lines = socket.getInputStream().bufferedReader()
              while (true) {
                if ((lines.readLine() ?: break).isEmpty()) {
                  socket.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n".toByteArray())
                }
              }
            }
          }
        }
      }
      val factory = SeparateConnections(OkHttpClientProvider.createClientBuilder().build())
      val client = factory.createNewNetworkModuleClient()
      val address = "http://${server.inetAddress.hostAddress}:${server.localPort}/"

      get(client, address)
      get(client, address)
      assertEquals(1, connections.get())

      factory.dropIdle()
      get(client, address)
      assertEquals(2, connections.get())
    }
  }

  private fun get(client: OkHttpClient, address: String) =
    client.newCall(Request.Builder().url(address).build()).execute().use {
      assertEquals(200, it.code)
    }
}

package expo.modules.t3nativecontrols

import com.facebook.react.modules.network.CookieJarContainer
import com.facebook.react.modules.network.OkHttpClientProvider
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import okhttp3.Cache
import okhttp3.EventListener
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class T3NetworkPackageTest {
  @Test
  fun clientsOfferOnlyHttp1AndKeepWhatWasSetBefore() {
    val metrics = Interceptor { it.proceed(it.request()) }
    val listeners = EventListener.Factory { EventListener.NONE }
    val cache = Cache(File("build/tmp/network-package"), 1024)
    val base =
      OkHttpClientProvider.createClientBuilder()
        .addInterceptor(metrics)
        .eventListenerFactory(listeners)
        .cache(cache)
        .build()
    OkHttpClientProvider.setOkHttpClientFactory(SeparateConnections(base))
    val first: OkHttpClient
    val second: OkHttpClient
    try {
      first = OkHttpClientProvider.createClient()
      second = OkHttpClientProvider.createClient()
    } finally {
      OkHttpClientProvider.setOkHttpClientFactory(null)
    }

    assertEquals(listOf(Protocol.HTTP_1_1), first.protocols)
    assertEquals(listOf(metrics), first.interceptors)
    assertSame(listeners, first.eventListenerFactory)
    assertSame(cache, first.cache)
    assertEquals(0, first.connectTimeoutMillis)
    assertEquals(0, first.readTimeoutMillis)
    assertEquals(0, first.writeTimeoutMillis)
    assertTrue(first.cookieJar is CookieJarContainer)
    assertNotSame(first.cookieJar, second.cookieJar)
    assertNotSame(first.dispatcher, second.dispatcher)
  }

  @Test
  fun noRequestEverReusesAConnection() {
    val opened = LinkedBlockingQueue<Socket>()
    val closedByClient = LinkedBlockingQueue<Socket>()
    ServerSocket(0, 50, InetAddress.getLoopbackAddress()).use { server ->
      thread(isDaemon = true) {
        while (true) {
          val socket = runCatching { server.accept() }.getOrNull() ?: break
          opened.add(socket)
          thread(isDaemon = true) {
            socket.use {
              val lines = it.getInputStream().bufferedReader()
              while (true) {
                if ((lines.readLine() ?: break).isEmpty()) {
                  it
                    .getOutputStream()
                    .write("HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n".toByteArray())
                }
              }
              closedByClient.add(it)
            }
          }
        }
      }
      val factory = SeparateConnections(OkHttpClientProvider.createClientBuilder().build())
      val first = factory.createNewNetworkModuleClient()
      val second = factory.createNewNetworkModuleClient()
      val address = "http://${server.inetAddress.hostAddress}:${server.localPort}/"

      for ((index, client) in listOf(first, first, second).withIndex()) {
        get(client, address)
        // The server keeps its side open, so only the client can have ended this connection.
        assertNotNull(closedByClient.poll(5, TimeUnit.SECONDS))
        assertEquals(index + 1, opened.size)
      }
      assertEquals(0, first.connectionPool.connectionCount())
    }
  }

  private fun get(client: OkHttpClient, address: String) =
    client.newCall(Request.Builder().url(address).build()).execute().use {
      assertEquals(200, it.code)
    }
}

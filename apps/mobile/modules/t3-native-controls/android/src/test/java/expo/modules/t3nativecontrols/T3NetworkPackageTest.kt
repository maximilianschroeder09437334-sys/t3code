package expo.modules.t3nativecontrols

import com.facebook.react.modules.network.CookieJarContainer
import com.facebook.react.modules.network.OkHttpClientProvider
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import okhttp3.Cache
import okhttp3.EventListener
import okhttp3.HttpUrl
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
    serve { address, opened, closedByClient ->
      val factory = SeparateConnections(OkHttpClientProvider.createClientBuilder().build())
      val first = factory.createNewNetworkModuleClient()
      val second = factory.createNewNetworkModuleClient()

      for ((index, client) in listOf(first, first, second).withIndex()) {
        assertEquals(200, get(client, address))
        // The server keeps its side open, so only the client can have ended this connection.
        assertNotNull(closedByClient.poll(5, TimeUnit.SECONDS))
        assertEquals(index + 1, opened.size)
      }
      assertEquals(0, first.connectionPool.connectionCount())
    }
  }

  @Test
  fun overlappingRequestsEachGetTheirOwnConnection() {
    val arrived = CountDownLatch(2)
    val overlapped = LinkedBlockingQueue<Boolean>()
    // No answer before both requests are there, so they really overlap.
    val answer = {
      arrived.countDown()
      overlapped.add(arrived.await(5, TimeUnit.SECONDS))
      Unit
    }
    serve(answer) { address, opened, closedByClient ->
      val client =
        SeparateConnections(OkHttpClientProvider.createClientBuilder().build())
          .createNewNetworkModuleClient()
      val statuses = LinkedBlockingQueue<Int>()
      repeat(2) { thread(isDaemon = true) { statuses.add(get(client, address)) } }

      repeat(2) { assertEquals(200, statuses.poll(15, TimeUnit.SECONDS)) }
      repeat(2) { assertNotNull(closedByClient.poll(5, TimeUnit.SECONDS)) }
      assertEquals(listOf(true, true), overlapped.toList())
      assertEquals(2, opened.size)
      assertEquals(0, client.connectionPool.connectionCount())
    }
  }

  private fun serve(
    beforeAnswer: () -> Unit = {},
    test: (HttpUrl, LinkedBlockingQueue<Socket>, LinkedBlockingQueue<Socket>) -> Unit,
  ) {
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
                  beforeAnswer()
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
      // The builder puts an IPv6 address in brackets.
      val host = checkNotNull(server.inetAddress.hostAddress)
      val address = HttpUrl.Builder().scheme("http").host(host).port(server.localPort).build()
      test(address, opened, closedByClient)
    }
  }

  private fun get(client: OkHttpClient, address: HttpUrl): Int {
    // React Native sets no time limit, so a broken client would hang the test.
    val call = client.newCall(Request.Builder().url(address).build())
    call.timeout().timeout(10, TimeUnit.SECONDS)
    return call.execute().use { it.code }
  }
}

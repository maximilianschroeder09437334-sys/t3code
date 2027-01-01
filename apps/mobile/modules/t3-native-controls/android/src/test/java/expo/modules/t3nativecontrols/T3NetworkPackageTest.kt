package expo.modules.t3nativecontrols

import com.facebook.react.modules.network.CookieJarContainer
import java.io.File
import okhttp3.Protocol
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class T3NetworkPackageTest {
  @Test
  fun clientsOfferOnlyHttp1AndKeepReactNativesSettings() {
    val factory = http1ClientFactory(File("build/tmp/network-package"))
    val first = factory.createNewNetworkModuleClient()
    val second = factory.createNewNetworkModuleClient()

    assertEquals(listOf(Protocol.HTTP_1_1), first.protocols)
    assertEquals(0, first.readTimeoutMillis)
    // React Native sets each module's cookies on its own client.
    assertTrue(first.cookieJar is CookieJarContainer)
    assertNotSame(first.cookieJar, second.cookieJar)
    assertSame(first.cache, second.cache)
  }
}

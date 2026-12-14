package expo.modules.holewatchnative

import android.content.Context
import android.net.ConnectivityManager
import android.os.Build
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** What Android knows about the phone's current network. Nothing is sent anywhere. */
class HolewatchNativeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("HolewatchNative")

    // Null when the phone has no network.
    AsyncFunction("getNetworkInfo") {
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val connectivity = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
      val link = connectivity.activeNetwork?.let { connectivity.getLinkProperties(it) }

      link?.let {
        // Private DNS arrived in Android 9; both values are null before that.
        val hasPrivateDns = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
        mapOf(
          "dnsServers" to it.dnsServers.mapNotNull { server -> server.hostAddress },
          "addresses" to it.linkAddresses.mapNotNull { entry -> entry.address.hostAddress },
          "privateDnsActive" to if (hasPrivateDns) it.isPrivateDnsActive else null,
          "privateDnsServerName" to if (hasPrivateDns) it.privateDnsServerName else null
        )
      }
    }
  }
}

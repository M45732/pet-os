package dev.petagent.system

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Android system integration for the pet (phase 6, docs/MOBILE_CAPABILITIES.md):
 * a floating pet over other apps and a local notification counter. Both need an
 * explicit system permission that only the user can grant in Settings, and both
 * are off until the user turns them on in the app.
 */
class PetSystemModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext
      ?: throw IllegalStateException("React context lost")

  override fun definition() = ModuleDefinition {
    Name("PetSystem")

    // ------------------------------------------------ overlay
    Function("canDrawOverlays") {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && Settings.canDrawOverlays(context)
    }

    Function("openOverlaySettings") {
      val intent = Intent(
        Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
        Uri.parse("package:" + context.packageName)
      ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
    }

    // Starts the overlay service. Call while the app is in the foreground.
    Function("startOverlay") { title: String, line: String, asleep: Boolean, visible: Boolean ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !Settings.canDrawOverlays(context)) {
        return@Function false
      }
      PetOverlayService.start(context, OverlayContent(title, line, asleep), visible)
      true
    }

    // Updates the running overlay; `visible` hides it while the app itself is open.
    Function("updateOverlay") { title: String, line: String, asleep: Boolean, visible: Boolean ->
      PetOverlayService.update(OverlayContent(title, line, asleep), visible)
    }

    Function("stopOverlay") {
      PetOverlayService.stop(context)
    }

    Function("isOverlayRunning") {
      PetOverlayService.isRunning()
    }

    // ------------------------------------------------ notification access
    Function("hasNotificationAccess") {
      NotificationManagerCompat.getEnabledListenerPackages(context).contains(context.packageName)
    }

    Function("openNotificationAccessSettings") {
      context.startActivity(
        Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      )
    }

    // The app's own switch (device permission `sensor.notifications`): counting
    // stops at once when it is off, even while the system access stays granted.
    Function("setNotificationCounting") { enabled: Boolean ->
      NotificationCounts.setEnabled(context, enabled)
    }

    Function("notificationCounts") {
      NotificationCounts.today(context)
    }

    Function("clearNotificationCounts") {
      NotificationCounts.clear(context)
    }
  }
}

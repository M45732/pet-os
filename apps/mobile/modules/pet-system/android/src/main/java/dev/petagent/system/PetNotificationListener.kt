package dev.petagent.system

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * Counts incoming notifications by category only. Runs only after the user
 * granted notification access in system settings, and counts only while the
 * app's own switch is on. Nothing leaves the phone.
 */
class PetNotificationListener : NotificationListenerService() {
  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    val n = sbn ?: return
    if (n.packageName == packageName) return
    if (n.isOngoing) return
    if (n.notification.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
    NotificationCounts.record(applicationContext, n.notification.category)
  }
}

package dev.petagent.system

import android.app.Notification
import android.content.Context
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Today's notification counts per coarse category, kept in app-private storage on
 * the phone. Never stores content, titles, senders or package names; resets
 * every day. Read by the app to let the pet react ("busy day").
 */
object NotificationCounts {
  private const val PREFS = "dev.petagent.system.counts"
  private const val KEY_DAY = "day"
  private const val KEY_ENABLED = "enabled"
  private const val PREFIX = "c."

  val CATEGORIES = listOf("message", "email", "calendar", "call", "other")

  fun categoryOf(category: String?): String = when (category) {
    Notification.CATEGORY_MESSAGE, Notification.CATEGORY_SOCIAL -> "message"
    Notification.CATEGORY_EMAIL -> "email"
    Notification.CATEGORY_EVENT, Notification.CATEGORY_REMINDER, Notification.CATEGORY_ALARM -> "calendar"
    Notification.CATEGORY_CALL, Notification.CATEGORY_MISSED_CALL -> "call"
    else -> "other"
  }

  private fun dayKey(): String = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun isEnabled(context: Context): Boolean = prefs(context).getBoolean(KEY_ENABLED, false)

  fun setEnabled(context: Context, enabled: Boolean) {
    val editor = prefs(context).edit().putBoolean(KEY_ENABLED, enabled)
    if (!enabled) CATEGORIES.forEach { editor.remove(PREFIX + it) }
    editor.apply()
  }

  @Synchronized
  fun record(context: Context, category: String?) {
    if (!isEnabled(context)) return
    val p = prefs(context)
    val editor = p.edit()
    val day = dayKey()
    if (p.getString(KEY_DAY, null) != day) {
      CATEGORIES.forEach { editor.remove(PREFIX + it) }
      editor.putString(KEY_DAY, day)
    }
    val key = PREFIX + categoryOf(category)
    val current = if (p.getString(KEY_DAY, null) == day) p.getInt(key, 0) else 0
    editor.putInt(key, current + 1).apply()
  }

  fun today(context: Context): Map<String, Int> {
    val p = prefs(context)
    val fresh = p.getString(KEY_DAY, null) == dayKey()
    return CATEGORIES.associateWith { if (fresh) p.getInt(PREFIX + it, 0) else 0 }
  }

  fun clear(context: Context) {
    val editor = prefs(context).edit()
    CATEGORIES.forEach { editor.remove(PREFIX + it) }
    editor.apply()
  }
}

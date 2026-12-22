package dev.petagent.system

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.PixelFormat
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.view.Gravity
import android.view.MotionEvent
import android.view.WindowManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import kotlin.math.abs

data class OverlayContent(val title: String, val line: String, val asleep: Boolean)

/**
 * Foreground service that keeps a small pet floating over other apps. Android
 * requires a visible notification while it runs; the notification also lets
 * the user open the app. The pet is drawn by PetOverlayView (own art).
 */
class PetOverlayService : Service() {
  companion object {
    private const val CHANNEL = "pet_overlay"
    private const val NOTIFICATION_ID = 4711
    private const val EXTRA_TITLE = "title"
    private const val EXTRA_LINE = "line"
    private const val EXTRA_ASLEEP = "asleep"
    private const val EXTRA_VISIBLE = "visible"

    @Volatile private var instance: PetOverlayService? = null
    private val main = Handler(Looper.getMainLooper())

    fun isRunning(): Boolean = instance != null

    fun start(context: Context, content: OverlayContent, visible: Boolean) {
      val intent = Intent(context, PetOverlayService::class.java)
        .putExtra(EXTRA_TITLE, content.title)
        .putExtra(EXTRA_LINE, content.line)
        .putExtra(EXTRA_ASLEEP, content.asleep)
        .putExtra(EXTRA_VISIBLE, visible)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent)
      else context.startService(intent)
    }

    fun update(content: OverlayContent, visible: Boolean): Boolean {
      val service = instance ?: return false
      main.post { service.apply(content, visible) }
      return true
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, PetOverlayService::class.java))
    }
  }

  private var view: PetOverlayView? = null
  private var params: WindowManager.LayoutParams? = null
  private val windowManager by lazy { getSystemService(WINDOW_SERVICE) as WindowManager }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val content = OverlayContent(
      intent?.getStringExtra(EXTRA_TITLE) ?: "",
      intent?.getStringExtra(EXTRA_LINE) ?: "",
      intent?.getBooleanExtra(EXTRA_ASLEEP, false) ?: false
    )
    startInForeground(content)
    instance = this
    // Started from the open app, the pet stays hidden until the app goes to the background.
    apply(content, intent?.getBooleanExtra(EXTRA_VISIBLE, false) ?: false)
    // Not restarted by the system: the app decides when the pet floats.
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    instance = null
    view?.let { runCatching { windowManager.removeView(it) } }
    view = null
    super.onDestroy()
  }

  private fun openAppIntent(): PendingIntent? {
    val launch = packageManager.getLaunchIntentForPackage(packageName) ?: return null
    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
    return PendingIntent.getActivity(
      this, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )
  }

  private fun startInForeground(content: OverlayContent) {
    val manager = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL, content.title.ifEmpty { "pet-agent" }, NotificationManager.IMPORTANCE_MIN)
      )
    }
    val notification: Notification = NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(applicationInfo.icon)
      .setContentTitle(content.title)
      .setContentText(content.line)
      .setOngoing(true)
      .setSilent(true)
      .setContentIntent(openAppIntent())
      .build()
    val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
    } else 0
    ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, type)
  }

  private fun apply(content: OverlayContent, visible: Boolean) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val v = view ?: createView()
    v.setContent(content)
    v.visibility = if (visible) android.view.View.VISIBLE else android.view.View.GONE
  }

  private fun createView(): PetOverlayView {
    val v = PetOverlayView(this)
    val p = WindowManager.LayoutParams(
      WindowManager.LayoutParams.WRAP_CONTENT,
      WindowManager.LayoutParams.WRAP_CONTENT,
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
      PixelFormat.TRANSLUCENT
    ).apply {
      gravity = Gravity.TOP or Gravity.START
      x = 24
      y = 320
    }
    attachDrag(v, p)
    windowManager.addView(v, p)
    view = v
    params = p
    return v
  }

  // Drag to move; a short tap opens the app.
  private fun attachDrag(v: PetOverlayView, p: WindowManager.LayoutParams) {
    var startX = 0
    var startY = 0
    var touchX = 0f
    var touchY = 0f
    var moved = false
    v.setOnTouchListener { _, e ->
      when (e.action) {
        MotionEvent.ACTION_DOWN -> {
          startX = p.x; startY = p.y; touchX = e.rawX; touchY = e.rawY; moved = false
          true
        }
        MotionEvent.ACTION_MOVE -> {
          val dx = e.rawX - touchX
          val dy = e.rawY - touchY
          if (abs(dx) > 8 || abs(dy) > 8) moved = true
          p.x = startX + dx.toInt()
          p.y = startY + dy.toInt()
          runCatching { windowManager.updateViewLayout(v, p) }
          true
        }
        MotionEvent.ACTION_UP -> {
          if (!moved) {
            v.performClick()
            runCatching { openAppIntent()?.send() }
          }
          true
        }
        else -> false
      }
    }
  }
}

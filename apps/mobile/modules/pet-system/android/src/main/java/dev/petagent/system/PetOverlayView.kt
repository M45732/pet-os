package dev.petagent.system

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.view.View

/**
 * The floating pet: a simple round sprout creature drawn in code (project art
 * style, no third-party assets). Closed eyes and a "z" while asleep.
 */
class PetOverlayView(context: Context) : View(context) {
  private val density = resources.displayMetrics.density
  private val size = (72 * density).toInt()
  private var content = OverlayContent("", "", false)

  private val body = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#7cc48f") }
  private val belly = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#d8f0dc") }
  private val leaf = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#3f8f5a") }
  private val ink = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.parseColor("#17301f")
    strokeWidth = 2.5f * density
    strokeCap = Paint.Cap.ROUND
    style = Paint.Style.STROKE
  }
  private val eye = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#17301f") }
  private val zText = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.parseColor("#17301f")
    textSize = 14 * density
    isFakeBoldText = true
  }

  init {
    contentDescription = ""
  }

  fun setContent(next: OverlayContent) {
    content = next
    contentDescription = next.line.ifEmpty { next.title }
    invalidate()
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(size, size)
  }

  override fun performClick(): Boolean {
    super.performClick()
    return true
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val s = size.toFloat()
    // Leaf on top.
    canvas.drawOval(RectF(s * 0.42f, s * 0.04f, s * 0.62f, s * 0.24f), leaf)
    // Body and belly.
    canvas.drawOval(RectF(s * 0.14f, s * 0.18f, s * 0.86f, s * 0.92f), body)
    canvas.drawOval(RectF(s * 0.30f, s * 0.50f, s * 0.70f, s * 0.88f), belly)
    val eyeY = s * 0.45f
    if (content.asleep) {
      canvas.drawLine(s * 0.32f, eyeY, s * 0.42f, eyeY, ink)
      canvas.drawLine(s * 0.58f, eyeY, s * 0.68f, eyeY, ink)
      canvas.drawText("z", s * 0.78f, s * 0.20f, zText)
    } else {
      canvas.drawCircle(s * 0.37f, eyeY, s * 0.045f, eye)
      canvas.drawCircle(s * 0.63f, eyeY, s * 0.045f, eye)
    }
  }
}

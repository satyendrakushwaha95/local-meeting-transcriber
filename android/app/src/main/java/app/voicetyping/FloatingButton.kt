package app.voicetyping

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.util.AttributeSet
import android.view.MotionEvent
import android.view.ViewConfiguration
import kotlin.math.hypot

/** The panda on a round button that can be tapped or dragged. A pink ring around it grows with your voice. */
class FloatingButton @JvmOverloads constructor(context: Context, attributes: AttributeSet? = null) : PandaView(context, attributes) {
    var onDrag: (dx: Int, dy: Int) -> Unit = { _, _ -> }
    var onDrop: () -> Unit = {}
    var disc = context.getColor(R.color.grove)
    private val slop = ViewConfiguration.get(context).scaledTouchSlop
    private val ring = context.getColor(R.color.voice)
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { strokeCap = Paint.Cap.ROUND }
    private var loud = 0f
    private var x0 = 0f
    private var y0 = 0f
    private var dragging = false

    init { fill = 0.54f }

    override fun onDraw(canvas: Canvas) {
        val x = width / 2f
        val y = height / 2f
        val most = minOf(x, y)
        val round = most * 0.82f
        loud = if (moving) loud + (voice - loud) * 0.35f else voice
        paint.style = Paint.Style.FILL
        if (mood == Mood.LISTENING) {
            paint.color = ring
            canvas.drawCircle(x, y, round + (most - round) * (0.25f + 0.75f * loud), paint)
        }
        paint.color = disc
        canvas.drawCircle(x, y, round, paint)
        paint.style = Paint.Style.STROKE
        if (mood == Mood.THINKING) {
            paint.color = ring
            paint.strokeWidth = most * 0.08f
            val r = round + most * 0.06f
            val turned = if (moving) System.currentTimeMillis() % 900 / 900f * 360 else 0f
            canvas.drawArc(x - r, y - r, x + r, y + r, turned, 100f, false, paint)
            if (moving && isShown) postInvalidateOnAnimation()
        } else if (mood == Mood.RESTING) {
            // So the button is also seen on something dark.
            paint.color = RIM
            paint.strokeWidth = dp(1).toFloat()
            canvas.drawCircle(x, y, round - paint.strokeWidth / 2, paint)
        }
        super.onDraw(canvas)
    }

    @SuppressLint("ClickableViewAccessibility") // Taps still go through performClick, by way of super.
    override fun onTouchEvent(e: MotionEvent): Boolean {
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN -> { x0 = e.rawX; y0 = e.rawY; dragging = false }
            MotionEvent.ACTION_MOVE -> {
                if (!dragging && hypot(e.rawX - x0, e.rawY - y0) > slop) {
                    dragging = true
                    super.onTouchEvent(MotionEvent.obtain(e).apply { action = MotionEvent.ACTION_CANCEL })
                }
                if (dragging) {
                    onDrag((e.rawX - x0).toInt(), (e.rawY - y0).toInt())
                    x0 = e.rawX; y0 = e.rawY
                    return true
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> if (dragging) { dragging = false; onDrop(); return true }
        }
        return super.onTouchEvent(e)
    }

    private companion object { const val RIM = 0x40FFFFFF }
}

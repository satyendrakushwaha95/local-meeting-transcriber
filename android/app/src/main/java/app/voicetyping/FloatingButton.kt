package app.voicetyping

import android.annotation.SuppressLint
import android.content.Context
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.widget.ImageView
import kotlin.math.hypot

/** A button that can be tapped or dragged. */
@SuppressLint("AppCompatCustomView")
class FloatingButton(context: Context) : ImageView(context) {
    var onDrag: (dx: Int, dy: Int) -> Unit = { _, _ -> }
    var onDrop: () -> Unit = {}
    private val slop = ViewConfiguration.get(context).scaledTouchSlop
    private var x0 = 0f
    private var y0 = 0f
    private var dragging = false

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
}

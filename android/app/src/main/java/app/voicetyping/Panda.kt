package app.voicetyping

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.util.AttributeSet
import android.view.View
import kotlin.math.abs
import kotlin.math.log10
import kotlin.math.pow
import kotlin.math.sqrt

/** Says how loud a voice is, from 0 to 1. It gets used to each voice and microphone, so a soft voice moves the wave too. */
class Loudness {
    private var loudest = -36f

    fun of(sound: ShortArray, from: Int, count: Int): Float {
        if (count <= 0) return 0f
        var sum = 0.0
        for (i in from until from + count) sum += sound[i].toDouble() * sound[i]
        val decibels = (20 * log10(sqrt(sum / count) / 32768 + 1e-9)).toFloat()
        loudest = maxOf(decibels, loudest - 0.03f, -36f)
        return (1 + (decibels - loudest) / 28).coerceIn(0f, 1f).pow(1.8f)
    }
}

/**
 * The panda. Its mouth opens as far as [voice] is loud, so while it listens it speaks along with you. It is the same
 * drawing as the app's icon, in a box of 100 by 100.
 */
open class PandaView @JvmOverloads constructor(context: Context, attributes: AttributeSet? = null) : View(context, attributes) {
    enum class Mood { RESTING, LISTENING, THINKING }

    var mood = Mood.RESTING
        set(value) { field = value; if (value != Mood.LISTENING) voice = 0f; invalidate() }
    /** From 0 to 1. */
    var voice = 0f
        set(value) { field = value; invalidate() }

    /** How much of the view's smaller side the drawing takes. */
    protected var fill = 1f
    private var mouth = -1f
    private var look = 0f
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND }
    private val rim = context.getColor(R.color.panda_rim)
    private val path = Path()
    private val box = RectF()

    override fun onDraw(canvas: Canvas) {
        val target = when (mood) { Mood.RESTING, Mood.THINKING -> 0f; Mood.LISTENING -> voice }
        val up = if (mood == Mood.THINKING) 1f else 0f
        if (mouth < 0 || !moving) { mouth = if (mood == Mood.LISTENING && !moving) 0.6f else target; look = up } else { mouth += (target - mouth) * 0.3f; look += (up - look) * 0.15f }
        val scale = minOf(width, height) * fill / 78f
        canvas.save()
        canvas.translate(width / 2f, height / 2f)
        canvas.scale(scale, scale)
        canvas.translate(-46f, -50f)
        face(canvas)
        canvas.restore()
        if (moving && isShown && (mood == Mood.LISTENING || abs(target - mouth) > 0.01f || abs(up - look) > 0.01f)) postInvalidateOnAnimation()
    }

    private fun face(canvas: Canvas) {
        oval(canvas, INK, 20f, 26f, 13f, 13f)
        oval(canvas, INK, 72f, 26f, 13f, 13f)
        if (rim ushr 24 != 0) { line(1.6f, rim); canvas.drawCircle(20f, 26f, 13f, paint); canvas.drawCircle(72f, 26f, 13f, paint) }
        oval(canvas, WHITE, 46f, 54f, 37f, 33f)
        oval(canvas, INK, 30f, 50f, 8.5f, 11f, 30f)
        oval(canvas, INK, 62f, 50f, 8.5f, 11f, -30f)
        // Now and then it blinks, while it listens.
        val t = System.currentTimeMillis() % 3600
        val open = if (mood == Mood.LISTENING && moving && t < 160) abs(t - 80) / 80f else 1f
        for (x in floatArrayOf(32f, 60f)) oval(canvas, WHITE, x + look * 1.5f, 48.5f - look * 2.5f, 3.6f, maxOf(0.5f, 3.6f * open))
        oval(canvas, BLUSH, 20f, 65f, 5f, 3.4f)
        oval(canvas, BLUSH, 72f, 65f, 5f, 3.4f)
        shape(INK) { moveTo(41f, 59.5f); quadTo(46f, 57f, 51f, 59.5f); quadTo(50f, 64f, 46f, 64.8f); quadTo(42f, 64f, 41f, 59.5f) }
        canvas.drawPath(path, paint)
        if (mouth < 0.1f) {
            path.rewind()
            path.moveTo(38f, 69f); path.quadTo(42f, 73.5f, 46f, 69f); path.quadTo(50f, 73.5f, 54f, 69f)
            line(2.6f, INK)
            canvas.drawPath(path, paint)
        } else {
            val w = 6.5f + 3f * mouth
            val low = 68.5f + 3f + 10.5f * mouth
            shape(INK) { moveTo(46 - w, 68.5f); quadTo(46f, 71.5f, 46 + w, 68.5f); quadTo(46 + w - 0.5f, low, 46f, low); quadTo(46 - w + 0.5f, low, 46 - w, 68.5f) }
            canvas.drawPath(path, paint)
            canvas.save()
            canvas.clipPath(path)
            oval(canvas, TONGUE, 46f, low + 0.5f, w * 0.72f, 6.5f * mouth)
            canvas.restore()
        }
    }

    private fun line(width: Float, color: Int) = paint.run { style = Paint.Style.STROKE; strokeWidth = width; this.color = color }
    private fun shape(color: Int, make: Path.() -> Unit) { path.rewind(); path.make(); path.close(); paint.style = Paint.Style.FILL; paint.color = color }
    private fun oval(canvas: Canvas, color: Int, x: Float, y: Float, rx: Float, ry: Float, turned: Float = 0f) {
        paint.style = Paint.Style.FILL
        paint.color = color
        box.set(x - rx, y - ry, x + rx, y + ry)
        canvas.save()
        canvas.rotate(turned, x, y)
        canvas.drawOval(box, paint)
        canvas.restore()
    }

    private companion object {
        const val INK = 0xFF22282B.toInt()
        const val WHITE = 0xFFFFFFFF.toInt()
        const val TONGUE = 0xFFF0808A.toInt()
        const val BLUSH = 0xFFF6B8BC.toInt()
    }
}

/**
 * The sound of your voice, as it happens. The newest is in the middle and moves to both sides.
 */
class WaveView @JvmOverloads constructor(context: Context, attributes: AttributeSet? = null) : View(context, attributes) {
    private val heard = FloatArray(80)
    private var arrived = 0L
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { strokeCap = Paint.Cap.ROUND; color = context.getColor(R.color.voice) }

    /** The space in the middle that stays free, for the panda. */
    var gap = 0f

    fun add(level: Float) {
        System.arraycopy(heard, 0, heard, 1, heard.size - 1)
        heard[0] = level
        arrived = System.nanoTime()
        invalidate()
    }

    fun clear() { heard.fill(0f); invalidate() }

    override fun onDraw(canvas: Canvas) {
        val thick = dp(3.5f).toFloat()
        val step = thick * 2.1f
        paint.strokeWidth = thick
        // Between two levels the bars glide on, so the wave flows instead of ticking.
        val passed = if (moving) ((System.nanoTime() - arrived) / 1e6f / EVERY_MS).coerceIn(0f, 1f) else 1f
        val room = width / 2f - gap - thick
        val middle = height / 2f
        for (i in heard.indices) {
            val away = (i + passed - 1) * step + thick / 2
            if (away > room) break
            if (away < 0) continue
            val grown = if (i == 0) passed else 1f
            val half = maxOf(0.1f, heard[i] * grown * (height - thick) / 2)
            paint.alpha = (255 * (1 - away / room).coerceIn(0f, 1f).let { 0.15f + 0.85f * it }).toInt()
            for (x in floatArrayOf(width / 2f - gap - away, width / 2f + gap + away)) canvas.drawLine(x, middle - half, x, middle + half, paint)
        }
        if (passed < 1f && isShown) postInvalidateOnAnimation()
    }

    companion object { const val EVERY_MS = 50 }
}

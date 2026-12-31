package app.voicetyping

import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Runs the real pack on the phone, on the made-up meetings of the desktop app's tests. */
@RunWith(AndroidJUnit4::class)
class SpeechTest {
    private val tools = InstrumentationRegistry.getInstrumentation()

    @Test fun english() = check("meeting-short-en", 0.05, "add the results.")

    /** Many of these "errors" are English words written in Hindi letters, such as रिफंड. Lost sentences are the real worry. */
    @Test fun hindiMixedWithEnglish() = check("meeting-short-mixed", 0.45, "follow up करूँगा.")

    private fun check(name: String, allowed: Double, ending: String) {
        val wav = tools.context.assets.open("$name.wav").use { it.readBytes() }
        val expected = tools.context.assets.open("$name.txt").use { String(it.readBytes()) }
        val audio = samples(wav)
        val began = System.nanoTime()
        TinyAsr(tools.targetContext).use { model ->
            val loaded = System.nanoTime()
            val transcript = Transcript()
            model.open().use { s ->
                for (i in audio.indices step 1600) transcript.add(s.push(audio.copyOfRange(i, minOf(i + 1600, audio.size))))
                transcript.finish(s.finish())
            }
            val errors = wordErrors(expected, transcript.finished())
            Log.i("SpeechTest", "$name: load ${(loaded - began) / 1_000_000} ms, ${audio.size / SAMPLE_RATE} s of speech in ${(System.nanoTime() - loaded) / 1_000_000} ms, word errors ${"%.3f".format(errors)}\n${transcript.finished()}")
            assertTrue("$errors: ${transcript.finished()}", errors <= allowed)
            assertTrue(transcript.finished(), transcript.finished().endsWith(ending))
        }
    }

    /** 16-bit mono at 16 kHz, which is what the recorded meetings are. */
    private fun samples(wav: ByteArray): FloatArray {
        val b = ByteBuffer.wrap(wav).order(ByteOrder.LITTLE_ENDIAN)
        var at = 12
        while (String(wav, at, 4) != "data") {
            if (String(wav, at, 4) == "fmt ") { check(b.getShort(at + 10).toInt() == 1); check(b.getInt(at + 12) == SAMPLE_RATE); check(b.getShort(at + 22).toInt() == 16) }
            at += 8 + b.getInt(at + 4)
        }
        return FloatArray(minOf(b.getInt(at + 4), wav.size - at - 8) / 2) { b.getShort(at + 8 + 2 * it) / 32768f }
    }

    private fun wordErrors(expected: String, got: String): Double {
        fun split(s: String) = s.lowercase().replace(Regex("[^\\p{L}\\p{M}\\p{N}\\s]"), " ").trim().split(Regex("\\s+"))
        val a = split(expected); val b = split(got)
        var row = IntArray(b.size + 1) { it }
        for (i in 1..a.size) {
            val next = IntArray(b.size + 1); next[0] = i
            for (j in 1..b.size) next[j] = minOf(row[j] + 1, next[j - 1] + 1, row[j - 1] + if (a[i - 1] == b[j - 1]) 0 else 1)
            row = next
        }
        return row[b.size].toDouble() / a.size
    }
}

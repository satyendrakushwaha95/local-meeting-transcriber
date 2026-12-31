package app.voicetyping

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LoudnessTest {
    private fun tone(size: Int) = ShortArray(800) { if (it % 2 == 0) size.toShort() else (-size).toShort() }

    @Test fun silenceIsNothing() = assertEquals(0f, Loudness().of(ShortArray(800), 0, 800), 0f)

    @Test fun louderIsMore() {
        val l = Loudness()
        val (loud, half, faint) = listOf(8000, 4000, 400).map { l.of(tone(it), 0, 800) }
        assertEquals(1f, loud, 0.01f)
        assertTrue("$loud $half $faint", loud > half && half > 0.4f && half > faint)
    }

    @Test fun getsUsedToASoftVoice() {
        val l = Loudness()
        l.of(tone(20000), 0, 800)
        val before = l.of(tone(1000), 0, 800)
        repeat(20 * 60) { l.of(tone(1000), 0, 800) } // a minute
        assertTrue(l.of(tone(1000), 0, 800) > before + 0.5f)
    }
}

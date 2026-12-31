package app.voicetyping

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TextTest {
    private fun words(vararg w: String, from: Int = 0) = w.withIndex().joinToString(",", "[", "]") { (i, it) -> """{"text":"$it","start":${from + i},"end":${from + i + 1}}""" }

    @Test fun `unfinished words are replaced and finished words stay`() {
        val t = Transcript()
        t.add("""[{"type":"partial","open":[],"tail":${words("मेरा", "pay")}}]""")
        assertEquals("मेरा pay", t.toString())
        t.add("""[{"type":"partial","open":${words("मेरा")},"tail":${words("payment")}}]""")
        assertEquals("मेरा payment", t.toString())
        t.add("""[{"type":"commit","words":${words("मेरा", "payment", "pending", "है।")}},{"type":"eou","at":3,"p":0.9}]""")
        t.add("""[{"type":"partial","open":[],"tail":${words("कल")}}]""")
        assertEquals("मेरा payment pending है। कल", t.toString())
    }

    @Test fun `a whole-text correction replaces everything`() {
        val t = Transcript()
        t.add("""[{"type":"commit","words":${words("one")}},{"type":"replace","words":[{"text":"One","start":0,"end":1},{"text":"-two","start":1,"end":2,"join":true}]}]""")
        assertEquals("One-two", t.toString())
    }

    @Test fun `in a note, a long pause after a sentence starts a paragraph`() {
        fun heard(paragraphs: Boolean) = Transcript(paragraphs).apply {
            add("""[{"type":"commit","words":${words("ठीक", "है।")}}]""")
            add("""[{"type":"commit","words":${words("Next", from = 5)}}]""")
            add("""[{"type":"partial","open":[],"tail":${words("topic", from = 9)}}]""")
        }.toString()
        assertEquals("ठीक है।\n\nNext topic", heard(true))
        assertEquals("ठीक है। Next topic", heard(false))
    }

    @Test fun `a sentence left out at the end is kept, and one that was reworded is not doubled`() {
        val end = """{"type":"partial","open":[],"tail":[]}"""
        fun heard() = Transcript().apply { add("""[{"type":"partial","open":${words("fix", "करो।")},"tail":${words("मैं", "follow", "up", from = 2)}}]""") }
        assertEquals("fix करो। मैं follow up", heard().apply { finish("""[{"type":"commit","words":${words("fix", "करो।")}},$end]""") }.finished())
        assertEquals("fix करो, मैं follow up.", heard().apply { finish("""[{"type":"commit","words":${words("fix", "करो,", "मैं", "follow", "up.")}},$end]""") }.finished())
        assertEquals("fix करो। मैं follow up", heard().apply { finish("[$end]") }.finished())
    }

    @Test fun `the dots of a cut-off sentence are not written`() {
        for ((heard, written) in listOf("See you..." to "See you", "See you…" to "See you", "See you." to "See you.", "..." to "")) {
            assertEquals(written, Transcript().apply { add("""[{"type":"commit","words":${words(heard)}}]""") }.finished())
        }
    }

    @Test fun `a space is added only where one belongs`() {
        for (before in listOf("", "Hi ", "Hi\n", "(")) assertEquals("hello", spaced(before, "hello", ""))
        assertEquals(" hello", spaced("Hi,", "hello", ""))
        assertEquals(" नमस्ते", spaced("है।", "नमस्ते", ""))
        assertEquals(" hello ", spaced("Hi,", "hello", "there"))
        for (after in listOf(" there", ".", "\n")) assertEquals("hello", spaced("", "hello", after))
    }

    @Test fun `text goes to the cursor or replaces the selection`() {
        assertEquals("" to 0, inserted("", 0, 0, ""))
        assertEquals("one two three" to 7, inserted("one three", 3, 3, "two"))
        assertEquals("one two three" to 7, inserted("one XX three", 4, 6, "two"))
        assertEquals("one two three" to 7, inserted("one XX three", 6, 4, "two"))
        assertEquals("one two three" to 8, inserted("one three", 4, 4, "two"))
        assertEquals("one two" to 7, inserted("one", -1, -1, "two"))
        assertEquals("one two" to 7, inserted("one", 9, 9, "two"))
    }

    @Test fun `password fields are recognised`() {
        for (type in listOf(0x81, 0xe1, 0x91, 0x12)) assertTrue(isPassword(type))
        for (type in listOf(0x01, 0x21, 0x02, 0x03, 0x20001)) assertFalse(isPassword(type))
    }
}

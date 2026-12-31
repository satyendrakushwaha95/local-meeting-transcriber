package app.voicetyping

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.util.zip.ZipInputStream

class ExportTest {
    @Test fun `a note is called by its title or its first words`() {
        fun heading(title: String, text: String) = Note(1, title, text, 0, 0).heading
        assertEquals("Plan", heading(" Plan ", "text"))
        assertEquals("First line", heading("", "\nFirst line\nsecond"))
        assertEquals("", heading("", " "))
        val long = heading("", "word ".repeat(30))
        assertTrue(long, long.length <= 61 && long.endsWith("word…"))
    }

    @Test fun `long text is cut between words, and letters stay whole`() {
        assertEquals("one two…", shortened("one two, three", 9))
        assertEquals("क…", shortened("ककि", 2))
        assertEquals("…three four", newest("one two three four", 12))
        assertEquals("short", newest("short", 12))
    }

    @Test fun `file names are safe`() {
        assertEquals("a b c.txt", fileName("a/b:\n c.", ".txt"))
        assertEquals("नमस्ते टीम.pdf", fileName("नमस्ते टीम?", ".pdf"))
        assertEquals("Note.txt", fileName("..", ".txt"))
    }

    @Test fun `plain text has the title, the date and the text`() {
        assertEquals("Plan\n1 Jan\n\nHello\n", plain(" Plan", "1 Jan", "Hello \n"))
        assertEquals("Hello\n", plain("", "", "Hello"))
    }

    @Test fun `notes with the same name are all in the zip`() {
        val out = ByteArrayOutputStream()
        writeZip(listOf("a.txt" to "एक", "A.txt" to "two", "a.txt" to "three"), out)
        val zip = ZipInputStream(ByteArrayInputStream(out.toByteArray()))
        assertEquals(listOf("a.txt" to "एक", "A (2).txt" to "two", "a (3).txt" to "three"), generateSequence { zip.nextEntry }.map { it.name to String(zip.readBytes()) }.toList())
    }

    @Test fun `every line is on exactly one page`() {
        assertEquals(listOf(0..2, 3..5, 6..6), pages(List(7) { (it + 1) * 10 }, 35))
        assertEquals(listOf(0..0, 1..1), pages(listOf(50, 60), 35))
        assertEquals(listOf(0..0), pages(listOf(10), 35))
    }
}

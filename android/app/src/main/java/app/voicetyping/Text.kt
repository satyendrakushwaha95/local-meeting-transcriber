package app.voicetyping

import org.json.JSONArray
import org.json.JSONObject

const val SAMPLE_RATE = 16_000

/** Builds the text of one dictation from TinyASR's events. With [paragraphs], a long pause after a sentence starts a new one. */
class Transcript(private val paragraphs: Boolean = false) {
    private class Word(val text: String, val join: Boolean, val start: Double, val end: Double)

    private val fixed = StringBuilder()
    private var last: Word? = null
    private var open = listOf<Word>()

    fun add(events: String) = each(events) { type, e ->
        when (type) {
            "commit" -> { last = fixed.put(words(e, "words"), last); open = emptyList() }
            "replace" -> { fixed.clear(); last = fixed.put(words(e, "words"), null); open = emptyList() }
            "partial" -> open = words(e, "open") + words(e, "tail")
        }
    }

    /**
     * The last events. TinyASR works out the last words once more here, and sometimes leaves out a sentence it had
     * already heard. What was heard after its last final word is therefore kept.
     */
    fun finish(events: String) {
        val heard = open
        add(events)
        val end = last?.end ?: 0.0
        open = heard.filter { (it.start + it.end) / 2 > end + 0.1 }
    }

    /** Everything heard so far, including words that can still change. */
    override fun toString() = StringBuilder(fixed).apply { put(open, last) }.toString()

    /** Adds [words] after the word [before], and returns the last one. */
    private fun StringBuilder.put(words: List<Word>, before: Word?) = words.fold(before) { previous, w ->
        when {
            previous == null || w.join -> {}
            paragraphs && w.start - previous.end >= PARAGRAPH_PAUSE && previous.text.last() in ".?!।" -> append("\n\n")
            else -> append(' ')
        }
        append(w.text)
        w
    }

    /** The text to write. TinyASR ends with dots when it thinks you were cut off, which is noise in a message. */
    fun finished() = toString().trim().removeSuffix("...").removeSuffix("…").trimEnd()

    private fun each(events: String, use: (String, JSONObject) -> Unit) = JSONArray(events).let { list -> for (i in 0 until list.length()) list.getJSONObject(i).let { use(it.getString("type"), it) } }

    private fun words(e: JSONObject, name: String) = e.getJSONArray(name).let { list ->
        List(list.length()) { i -> list.getJSONObject(i).run { Word(getString("text"), optBoolean("join"), getDouble("start"), getDouble("end")) } }
    }

    private companion object { const val PARAGRAPH_PAUSE = 1.5 }
}

/** [text] with the spaces it needs between what is [before] and [after] it. */
fun spaced(before: CharSequence, text: String, after: CharSequence): String {
    val first = if (before.isEmpty() || before.last().isWhitespace() || before.last() in "([{\"'“‘/@#") "" else " "
    val last = if (after.isNotEmpty() && after.first().isLetterOrDigit()) " " else ""
    return first + text + last
}

/** A field's text and cursor after [text] replaces the selection. */
fun inserted(old: String, selectionStart: Int, selectionEnd: Int, text: String): Pair<String, Int> {
    val valid = selectionStart in 0..old.length && selectionEnd in 0..old.length
    val from = if (valid) minOf(selectionStart, selectionEnd) else old.length
    val to = if (valid) maxOf(selectionStart, selectionEnd) else old.length
    val new = spaced(old.take(from), text, old.drop(to))
    return old.replaceRange(from, to, new) to from + new.length
}

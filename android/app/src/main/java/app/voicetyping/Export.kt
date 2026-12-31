package app.voicetyping

import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.StaticLayout
import android.text.TextPaint
import android.text.style.AbsoluteSizeSpan
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import java.io.OutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/** [text], or its first words when it is longer than [most] letters. */
fun shortened(text: String, most: Int): String {
    if (text.length <= most) return text
    val cut = text.take(most + 1)
    return cut.take(cut.lastIndexOf(' ').takeIf { it > 0 } ?: letterStart(text, most)).trimEnd(',', ' ') + "…"
}

/** The last words of [text], for a screen that only shows the newest. */
fun newest(text: String, most: Int): String {
    if (text.length <= most) return text
    val end = text.takeLast(most)
    return "…" + end.drop(end.indexOfFirst { it.isWhitespace() }.coerceAtLeast(0)).trimStart()
}

/** The nearest place before [at] that does not split a letter from its vowel sign, or an emoji in two. */
private fun letterStart(text: String, at: Int): Int {
    var i = at
    while (i > 1 && (text[i].isLowSurrogate() || text[i].category.code.startsWith("M"))) i--
    return i
}

/** A name that Android, Windows and macOS all accept for a file. */
fun fileName(name: String, ending: String) = shortened(name.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]+"), " ").replace(Regex("\\s+"), " "), 60).removeSuffix("…").trim(' ', '.').ifEmpty { "Note" } + ending

/** A whole note as plain text. */
fun plain(title: String, date: String, text: String) = listOf(listOf(title.trim(), date).filter { it.isNotEmpty() }.joinToString("\n"), text.trim()).filter { it.isNotEmpty() }.joinToString("\n\n") + "\n"

/** Writes each text to its own file. Files with the same name get a number. */
fun writeZip(files: List<Pair<String, String>>, to: OutputStream) = ZipOutputStream(to).use { zip ->
    val used = mutableSetOf<String>()
    for ((name, text) in files) {
        val own = generateSequence(1) { it + 1 }.map { if (it == 1) name else "${name.removeSuffix(".txt")} ($it).txt" }.first { used.add(it.lowercase()) }
        zip.putNextEntry(ZipEntry(own))
        zip.write(text.toByteArray())
        zip.closeEntry()
    }
}

/** Writes a note as A4 pages. Sizes are in points. */
fun writePdf(title: String, date: String, text: String, to: OutputStream) {
    val width = 595; val height = 842; val margin = 56
    val all = SpannableStringBuilder()
    fun put(part: String, vararg how: Any) {
        val from = all.length
        all.append(part)
        how.forEach { all.setSpan(it, from, all.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE) }
    }
    if (title.isNotBlank()) put(title.trim() + "\n", AbsoluteSizeSpan(20), StyleSpan(Typeface.BOLD))
    put(date + "\n\n", AbsoluteSizeSpan(10), ForegroundColorSpan(0xFF5C656A.toInt()))
    put(text.trim())
    val paint = TextPaint(TextPaint.ANTI_ALIAS_FLAG).apply { textSize = 12f; color = 0xFF1D2124.toInt() }
    val layout = StaticLayout.Builder.obtain(all, 0, all.length, paint, width - 2 * margin).setLineSpacing(0f, 1.25f).build()
    val pages = pages(List(layout.lineCount) { layout.getLineBottom(it) }, height - 2 * margin)
    val pdf = PdfDocument()
    try {
        for ((i, lines) in pages.withIndex()) {
            val page = pdf.startPage(PdfDocument.PageInfo.Builder(width, height, i + 1).create())
            val top = layout.getLineTop(lines.first)
            page.canvas.apply {
                if (pages.size > 1) "${i + 1} / ${pages.size}".let { drawText(it, (width - paint.measureText(it)) / 2, height - margin / 2f, paint) }
                translate(margin.toFloat(), (margin - top).toFloat())
                clipRect(0, top, width - 2 * margin, layout.getLineBottom(lines.last))
                layout.draw(this)
            }
            pdf.finishPage(page)
        }
        pdf.writeTo(to)
    } finally {
        pdf.close()
    }
}

/** Which lines go on each page, given where each line ends. */
fun pages(bottoms: List<Int>, height: Int): List<IntRange> {
    val pages = mutableListOf<IntRange>()
    var first = 0
    for (i in bottoms.indices) {
        val top = if (first == 0) 0 else bottoms[first - 1]
        if (bottoms[i] - top > height && i > first) { pages += first until i; first = i }
    }
    return pages.apply { add(first..bottoms.lastIndex) }
}

package app.voicetyping

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.Editable
import android.text.TextWatcher
import android.text.format.DateUtils
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityManager
import android.widget.BaseAdapter
import android.widget.EditText
import android.widget.ListView
import android.widget.TextView
import android.widget.Toast
import java.io.OutputStream
import java.text.SimpleDateFormat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Date
import java.util.Locale
import kotlin.concurrent.thread

/** All notes, the newest first. */
class MainActivity : Activity() {
    private val notes by lazy { Notes.of(this) }
    private val list = NoteList()
    private val watcher = { showRecording() }
    private val level = { loud: Float -> findViewById<PandaView>(R.id.record_panda).voice = loud }
    private val search get() = findViewById<EditText>(R.id.search)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.notes)
        // While typing, the room is for the notes that are found.
        var typing = false
        fitBetweenBars(R.id.screen) {
            findViewById<View>(R.id.record).visibility = if (it) View.GONE else View.VISIBLE
            // Otherwise the panda would stay, as if there were still something to write. Something else has to take the focus.
            if (typing && !it) findViewById<View>(R.id.screen).requestFocus()
            typing = it
        }
        findViewById<ListView>(R.id.list).apply {
            adapter = list
            setOnItemClickListener { _, _, position, _ -> list.open(position) }
        }
        findViewById<View>(R.id.record).setOnClickListener {
            it.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
            startActivity(NoteRecorder.now?.let { NoteActivity.open(this, it.note) } ?: NoteActivity.open(this, notes.add(), record = true))
        }
        findViewById<View>(R.id.settings).setOnClickListener { openSettings() }
        search.addTextChangedListener(afterTyping { refresh() })
    }

    override fun onResume() {
        super.onResume()
        NoteRecorder.watchers += watcher
        NoteRecorder.levels += level
        notes.deleteEmpty(except = NoteRecorder.now?.note ?: 0)
        refresh()
        showRecording()
    }

    override fun onPause() {
        super.onPause()
        NoteRecorder.watchers -= watcher
        NoteRecorder.levels -= level
    }

    private fun openSettings() = startActivity(Intent(this, SettingsActivity::class.java))

    private fun refresh() {
        val searching = search.text.isNotBlank()
        val found = notes.find(search.text.toString())
        val parts = mutableListOf<Part>()
        if (!searching && !typingOn && !Choices(this).typingCardHidden) parts += Part.Card
        if (found.isEmpty()) parts += Part.Empty(searching)
        for ((day, those) in found.groupBy { dayOf(it.created) }) {
            parts += Part.Day(dayName(this, day))
            those.forEachIndexed { i, note -> parts += Part.Row(note, i == 0, i == those.lastIndex) }
        }
        list.parts = parts
        list.notifyDataSetChanged()
        search.visibility = if (searching || found.isNotEmpty()) View.VISIBLE else View.GONE
    }

    private var wasRecording: Long? = null
    private fun showRecording() {
        val note = NoteRecorder.now?.note
        val name = getString(if (note == null) R.string.record_note else R.string.open_recording)
        findViewById<View>(R.id.record).contentDescription = name
        findViewById<TextView>(R.id.record_name).apply {
            text = name
            setBackgroundResource(if (note == null) R.drawable.pill else R.drawable.pill_voice)
            setTextColor(getColor(if (note == null) R.color.on_bamboo else R.color.on_tongue))
        }
        findViewById<PandaView>(R.id.record_panda).mood = if (note == null) PandaView.Mood.RESTING else PandaView.Mood.LISTENING
        if (note != wasRecording) refresh()
        wasRecording = note
    }

    /** What the list is made of. */
    private sealed class Part(val layout: Int) {
        object Card : Part(R.layout.typing_card)
        class Empty(val searching: Boolean) : Part(R.layout.notes_empty)
        class Day(val name: String) : Part(R.layout.note_day)
        class Row(val note: Note, val first: Boolean, val last: Boolean) : Part(R.layout.note_row)
    }

    private inner class NoteList : BaseAdapter() {
        private val kinds = listOf(R.layout.typing_card, R.layout.notes_empty, R.layout.note_day, R.layout.note_row)
        var parts = listOf<Part>()
        override fun getCount() = parts.size
        override fun getItem(position: Int) = parts[position]
        override fun getItemId(position: Int) = (parts[position] as? Part.Row)?.note?.id ?: -position - 1L
        override fun getViewTypeCount() = kinds.size
        override fun getItemViewType(position: Int) = kinds.indexOf(parts[position].layout)
        override fun areAllItemsEnabled() = false
        override fun isEnabled(position: Int) = parts[position].let { it is Part.Row || it is Part.Card }

        fun open(position: Int) = when (val part = parts[position]) {
            is Part.Row -> startActivity(NoteActivity.open(this@MainActivity, part.note.id))
            is Part.Card -> openSettings()
            else -> {}
        }

        override fun getView(position: Int, old: View?, parent: ViewGroup): View {
            val part = parts[position]
            val view = old ?: layoutInflater.inflate(part.layout, parent, false)
            when (part) {
                is Part.Card -> {
                    view.findViewById<View>(R.id.typing_card).setOnClickListener { openSettings() }
                    view.findViewById<View>(R.id.typing_hide).setOnClickListener { Choices(this@MainActivity).typingCardHidden = true; refresh() }
                }
                is Part.Empty -> {
                    view.findViewById<TextView>(R.id.empty_title).setText(if (part.searching) R.string.nothing_found else R.string.no_notes)
                    view.findViewById<TextView>(R.id.empty_about).setText(if (part.searching) R.string.nothing_found_about else R.string.no_notes_about)
                }
                is Part.Day -> (view as TextView).text = part.name
                is Part.Row -> show(part, view)
            }
            return view
        }

        private fun show(part: Part.Row, view: View) {
            val note = part.note
            val recording = NoteRecorder.now?.note == note.id
            view.setBackgroundResource(if (part.first && part.last) R.drawable.row_only else if (part.first) R.drawable.row_first else if (part.last) R.drawable.row_last else R.drawable.row_middle)
            view.findViewById<View>(R.id.line).visibility = if (part.last) View.GONE else View.VISIBLE
            view.findViewById<TextView>(R.id.heading).text = note.heading.ifEmpty { getString(R.string.new_note) }
            view.findViewById<TextView>(R.id.start).apply {
                text = note.text.trim().replace(Regex("\\s+"), " ")
                visibility = if (note.title.isBlank() || text.isEmpty()) View.GONE else View.VISIBLE
            }
            view.findViewById<TextView>(R.id.about).apply {
                text = if (recording) getString(R.string.recording_now) else DateUtils.formatDateTime(context, note.created, DateUtils.FORMAT_SHOW_TIME)
                setTextColor(getColor(if (recording) R.color.tongue else R.color.soft))
            }
            showLength(view.findViewById(R.id.length), if (recording) 0 else note.seconds)
        }
    }
}

/** Whether the floating button is turned on in Android's settings. */
val Context.typingOn get() = getSystemService(AccessibilityManager::class.java)
    .getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK).any { it.resolveInfo.serviceInfo.packageName == packageName }

/** Shows how much was recorded, or nothing for a note that was only written. */
fun showLength(view: TextView, seconds: Int) {
    view.visibility = if (seconds > 0) View.VISIBLE else View.GONE
    view.text = DateUtils.formatElapsedTime(seconds.toLong())
    view.contentDescription = view.context.getString(R.string.recorded, view.text)
}

private fun dayOf(time: Long): LocalDate = Instant.ofEpochMilli(time).atZone(ZoneId.systemDefault()).toLocalDate()

private fun dayName(context: Context, day: LocalDate): String {
    val today = LocalDate.now()
    val time = day.atTime(12, 0).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()
    return when {
        day == today -> context.getString(R.string.today)
        day == today.minusDays(1) -> context.getString(R.string.yesterday)
        day < today && day > today.minusDays(7) -> DateUtils.formatDateTime(context, time, DateUtils.FORMAT_SHOW_WEEKDAY)
        else -> DateUtils.formatDateTime(context, time, DateUtils.FORMAT_SHOW_DATE)
    }
}

fun moment(context: Context, time: Long): String = DateUtils.formatDateTime(context, time, DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_SHOW_YEAR or DateUtils.FORMAT_ABBREV_MONTH or DateUtils.FORMAT_SHOW_TIME)
fun day(time: Long): String = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(Date(time))

fun afterTyping(then: () -> Unit) = object : TextWatcher {
    override fun afterTextChanged(s: Editable?) = then()
    override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
    override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
}

/** Lets the user choose where a file goes. The place arrives in onActivityResult. */
fun Activity.askWhere(request: Int, type: String, name: String) = try {
    @Suppress("DEPRECATION") // The newer way needs another library.
    startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type).putExtra(Intent.EXTRA_TITLE, name), request)
} catch (e: ActivityNotFoundException) {
    Toast.makeText(this, R.string.save_failed, Toast.LENGTH_LONG).show()
}

/** Writes a file and says whether that worked. */
fun Activity.save(to: Uri, write: (OutputStream) -> Unit) {
    val context = applicationContext
    thread(name = "export") {
        val done = runCatching { context.contentResolver.openOutputStream(to, "wt")!!.use(write) }.onFailure { android.util.Log.e("VoiceTyping", "Export failed", it) }.isSuccess
        Handler(Looper.getMainLooper()).post { Toast.makeText(context, if (done) R.string.saved else R.string.save_failed, Toast.LENGTH_LONG).show() }
    }
}

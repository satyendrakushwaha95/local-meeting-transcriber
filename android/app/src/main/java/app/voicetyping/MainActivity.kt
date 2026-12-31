package app.voicetyping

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
import android.view.View
import android.view.ViewGroup
import android.widget.BaseAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.ListView
import android.widget.PopupMenu
import android.widget.TextView
import android.widget.Toast
import java.io.OutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.concurrent.thread

/** All notes, the newest first. */
class MainActivity : Activity() {
    private val notes by lazy { Notes.of(this) }
    private val list = NoteList()
    private val watcher = { showRecording() }
    private val search get() = findViewById<EditText>(R.id.search)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.notes)
        fitBetweenBars()
        findViewById<ListView>(R.id.list).apply {
            adapter = list
            emptyView = this@MainActivity.findViewById(R.id.empty)
            setOnItemClickListener { _, _, _, id -> startActivity(NoteActivity.open(this@MainActivity, id)) }
        }
        findViewById<Button>(R.id.record).setOnClickListener {
            startActivity(NoteRecorder.now?.let { NoteActivity.open(this, it.note) } ?: NoteActivity.open(this, notes.add(), record = true))
        }
        findViewById<View>(R.id.more).setOnClickListener { from ->
            PopupMenu(this, from).apply {
                menu.add(0, R.string.typing_title, 0, R.string.typing_title)
                menu.add(0, R.string.export_all, 1, R.string.export_all).isEnabled = notes.ids().isNotEmpty()
                setOnMenuItemClickListener {
                    if (it.itemId == R.string.typing_title) startActivity(Intent(this@MainActivity, SetupActivity::class.java)) else askWhere(1, "application/zip", "Notes ${day(System.currentTimeMillis())}.zip")
                    true
                }
            }.show()
        }
        search.addTextChangedListener(afterTyping { refresh() })
    }

    override fun onResume() {
        super.onResume()
        NoteRecorder.watchers += watcher
        notes.deleteEmpty(except = NoteRecorder.now?.note ?: 0)
        refresh()
        showRecording()
    }

    override fun onPause() {
        super.onPause()
        NoteRecorder.watchers -= watcher
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        val to = data?.data?.takeIf { resultCode == RESULT_OK } ?: return
        val files = notes.ids().mapNotNull(notes::get).map { fileName("${day(it.created)} ${it.heading}", ".txt") to plain(it.title, moment(this, it.created), it.text) }
        save(to) { writeZip(files, it) }
    }

    private fun refresh() {
        list.notes = notes.find(search.text.toString())
        list.notifyDataSetChanged()
        findViewById<TextView>(R.id.empty).setText(if (search.text.isBlank()) R.string.no_notes else R.string.nothing_found)
    }

    private var wasRecording: Long? = null
    private fun showRecording() {
        val note = NoteRecorder.now?.note
        findViewById<Button>(R.id.record).apply { setText(if (note == null) R.string.record_note else R.string.open_recording); isActivated = note != null }
        if (note != wasRecording) refresh()
        wasRecording = note
    }

    private inner class NoteList : BaseAdapter() {
        var notes = listOf<Note>()
        override fun getCount() = notes.size
        override fun getItem(position: Int) = notes[position]
        override fun getItemId(position: Int) = notes[position].id
        override fun hasStableIds() = true
        override fun getView(position: Int, old: View?, parent: ViewGroup): View {
            val view = old ?: layoutInflater.inflate(R.layout.note_row, parent, false)
            val note = notes[position]
            view.findViewById<TextView>(R.id.heading).text = note.heading.ifEmpty { getString(R.string.new_note) }
            view.findViewById<TextView>(R.id.start).apply {
                text = note.text.trim().replace(Regex("\\s+"), " ")
                visibility = if (note.title.isBlank() || text.isEmpty()) View.GONE else View.VISIBLE
            }
            view.findViewById<TextView>(R.id.about).text = if (NoteRecorder.now?.note == note.id) getString(R.string.recording_now) else about(this@MainActivity, note)
            return view
        }
    }
}

/** When a note was made, and how much was recorded. */
fun about(context: Context, note: Note) = moment(context, note.created) + if (note.seconds > 0) " · " + DateUtils.formatElapsedTime(note.seconds.toLong()) else ""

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

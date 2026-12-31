package app.voicetyping

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.widget.Button
import android.widget.Chronometer
import android.widget.EditText
import android.widget.PopupMenu
import android.widget.ScrollView
import android.widget.TextView

/** One note: record it, read it, correct it, export it. Changes are saved by themselves. */
class NoteActivity : Activity() {
    private val notes by lazy { Notes.of(this) }
    private val id by lazy { intent.getLongExtra(NOTE, 0) }
    private val title get() = findViewById<EditText>(R.id.title)
    private val body get() = findViewById<EditText>(R.id.body)
    private val live get() = findViewById<TextView>(R.id.live)
    private val watcher = { show() }
    private val keepSoon = Runnable { keep() }
    private var changed = false
    private var filling = false
    private var recordNow = false
    private var wasRecording = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.note)
        fitBetweenBars()
        recordNow = savedInstanceState == null && intent.getBooleanExtra(RECORD, false)
        for (field in listOf(title, body)) field.addTextChangedListener(afterTyping {
            if (!filling) { changed = true; field.removeCallbacks(keepSoon); field.postDelayed(keepSoon, 1000) }
        })
        findViewById<View>(R.id.back).setOnClickListener { finish() }
        findViewById<View>(R.id.share).setOnClickListener { share() }
        findViewById<View>(R.id.more).setOnClickListener(::showMenu)
        findViewById<View>(R.id.record).setOnClickListener { if (NoteRecorder.now?.note == id) NoteRecorder.stop(this) else record() }
    }

    override fun onResume() {
        super.onResume()
        if (!fill()) return finish()
        NoteRecorder.watchers += watcher
        wasRecording = NoteRecorder.now?.note == id
        show()
        if (recordNow) { recordNow = false; record() }
    }

    override fun onPause() {
        super.onPause()
        NoteRecorder.watchers -= watcher
        keep()
    }

    /** Shows what is saved. False if the note no longer exists. */
    private fun fill(): Boolean {
        val note = notes.get(id) ?: return false
        filling = true
        // Only what differs, so the cursor stays where it is.
        if (title.text.toString() != note.title) title.setText(note.title)
        if (body.text.toString() != note.text) body.setText(note.text)
        filling = false
        findViewById<TextView>(R.id.about).text = about(this, note)
        return true
    }

    private fun keep() {
        body.removeCallbacks(keepSoon)
        title.removeCallbacks(keepSoon)
        if (!changed) return
        changed = false
        notes.setTitle(id, title.text.toString())
        // While recording, the recorder writes the text.
        if (NoteRecorder.now?.note != id) notes.setText(id, body.text.toString())
    }

    private fun show() {
        val r = NoteRecorder.now?.takeIf { it.note == id }
        if (wasRecording && r == null) {
            keep()
            fill()
            body.setSelection(body.length())
        }
        wasRecording = r != null
        body.visibility = if (r == null) View.VISIBLE else View.GONE
        findViewById<View>(R.id.live_scroll).visibility = if (r == null) View.GONE else View.VISIBLE
        for (view in listOf(R.id.share, R.id.more)) findViewById<View>(view).visibility = if (r == null) View.VISIBLE else View.INVISIBLE
        val message = if (r == null) NoteRecorder.problem?.takeIf { it.first == id }?.second else null
        findViewById<TextView>(R.id.status).apply {
            visibility = if (r?.state == NoteRecorder.State.STARTING || r?.state == NoteRecorder.State.FINISHING || message != null) View.VISIBLE else View.GONE
            text = getString(when (r?.state) { NoteRecorder.State.STARTING -> R.string.starting; NoteRecorder.State.FINISHING -> R.string.last_words; else -> message ?: R.string.starting })
        }
        findViewById<Chronometer>(R.id.time).apply {
            val on = r?.state == NoteRecorder.State.RECORDING
            if (on) { base = r!!.began; start() } else stop()
            visibility = if (on) View.VISIBLE else View.GONE
        }
        findViewById<Button>(R.id.record).apply {
            isActivated = r != null
            isEnabled = r == null || r.state == NoteRecorder.State.RECORDING
            alpha = if (isEnabled) 1f else 0.5f
            setText(if (r != null) R.string.stop else if (body.text.isBlank()) R.string.record else R.string.record_more)
            keepScreenOn = r != null
        }
        if (r != null) {
            live.text = newest(r.text, 1500).ifEmpty { getString(R.string.speak_note) }
            findViewById<ScrollView>(R.id.live_scroll).let { it.post { it.scrollTo(0, live.height) } }
        }
    }

    // Recording

    private fun allowed(permission: String) = checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    private fun record() {
        val choices = Choices(this)
        val wanted = mutableListOf<String>()
        if (!allowed(Manifest.permission.RECORD_AUDIO)) wanted += Manifest.permission.RECORD_AUDIO
        // Without it recording works too, only without the notification that has a Stop button.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !choices.askedToNotify && !allowed(Manifest.permission.POST_NOTIFICATIONS)) wanted += Manifest.permission.POST_NOTIFICATIONS
        if (wanted.isEmpty()) return begin()
        choices.askedToNotify = true
        requestPermissions(wanted.toTypedArray(), 1)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, grantResults: IntArray) {
        if (grantResults.isEmpty()) return
        if (allowed(Manifest.permission.RECORD_AUDIO)) return begin()
        // After two refusals Android no longer asks, and only its own settings can allow it.
        if (!shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)) startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
    }

    private fun begin() {
        if (NoteRecorder.now != null) return
        keep()
        currentFocus?.let { getSystemService(android.view.inputmethod.InputMethodManager::class.java).hideSoftInputFromWindow(it.windowToken, 0) }
        NoteRecorder.start(this, id)
    }

    // Export

    private fun current() = keep().let { notes.get(id) }

    private fun share() {
        val note = current() ?: return
        startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT, note.heading).putExtra(Intent.EXTRA_TEXT, plain(note.title, "", note.text).trimEnd()), null))
    }

    private fun showMenu(from: View) = PopupMenu(this, from).apply {
        for ((i, name) in listOf(R.string.save_text, R.string.save_pdf, R.string.delete).withIndex()) menu.add(0, name, i, name)
        setOnMenuItemClickListener {
            val name = current()?.let { note -> "${day(note.created)} ${note.heading}" }.orEmpty()
            when (it.itemId) {
                R.string.save_text -> askWhere(TEXT, "text/plain", fileName(name, ".txt"))
                R.string.save_pdf -> askWhere(PDF, "application/pdf", fileName(name, ".pdf"))
                else -> AlertDialog.Builder(this@NoteActivity).setMessage(R.string.delete_sure).setNegativeButton(R.string.cancel, null)
                    .setPositiveButton(R.string.delete) { _, _ -> changed = false; notes.delete(id); finish() }.show()
            }
            true
        }
    }.show()

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        val to = data?.data?.takeIf { resultCode == RESULT_OK } ?: return
        val note = notes.get(id) ?: return
        val date = moment(this, note.created)
        save(to) { if (requestCode == PDF) writePdf(note.title, date, note.text, it) else it.write(plain(note.title, date, note.text).toByteArray()) }
    }

    companion object {
        private const val NOTE = "note"
        private const val RECORD = "record"
        private const val TEXT = 1
        private const val PDF = 2
        fun open(context: Context, note: Long, record: Boolean = false): Intent = Intent(context, NoteActivity::class.java).putExtra(NOTE, note).putExtra(RECORD, record)
    }
}

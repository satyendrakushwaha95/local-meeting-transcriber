package app.voicetyping

import android.Manifest
import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewAnimationUtils
import android.widget.Chronometer
import android.widget.EditText
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import kotlin.math.hypot

/** One note: record it, read it, correct it, export it. Changes are saved by themselves. */
class NoteActivity : Activity() {
    private val notes by lazy { Notes.of(this) }
    private val id by lazy { intent.getLongExtra(NOTE, 0) }
    private val title get() = findViewById<EditText>(R.id.title)
    private val body get() = findViewById<EditText>(R.id.body)
    private val live get() = findViewById<TextView>(R.id.live)
    private val wave get() = findViewById<WaveView>(R.id.wave)
    private val watcher = { show() }
    private val level = { loud: Float -> wave.add(loud); findViewById<FloatingButton>(R.id.panda).voice = loud }
    private val keepSoon = Runnable { keep() }
    private var changed = false
    private var filling = false
    private var recordNow = false
    private var wasRecording = false
    /** Whether the surface to speak to is open. Null until that is known. */
    private var shown: Boolean? = null
    private var growing: Animator? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.note)
        // While writing, the room is for the text.
        fitBetweenBars(R.id.page, R.id.studio_inside) { findViewById<View>(R.id.record).visibility = if (it) View.GONE else View.VISIBLE }
        findViewById<FloatingButton>(R.id.panda).disc = getColor(R.color.grove_raised)
        wave.gap = resources.getDimension(R.dimen.stage) / 2
        recordNow = savedInstanceState == null && intent.getBooleanExtra(RECORD, false)
        for (field in listOf(title, body)) field.addTextChangedListener(afterTyping {
            if (!filling) { changed = true; field.removeCallbacks(keepSoon); field.postDelayed(keepSoon, 1000) }
        })
        findViewById<View>(R.id.back).setOnClickListener { finish() }
        findViewById<View>(R.id.share).setOnClickListener { share() }
        findViewById<View>(R.id.copy).setOnClickListener { copy() }
        findViewById<View>(R.id.more).setOnClickListener { showMenu() }
        // The recording goes on; the list has a button that comes back to it.
        findViewById<View>(R.id.leave).setOnClickListener { finish() }
        findViewById<View>(R.id.record).setOnClickListener { it.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY); record() }
        findViewById<View>(R.id.stop).setOnClickListener { it.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY); NoteRecorder.stop(this) }
    }

    override fun onResume() {
        super.onResume()
        if (!fill()) return finish()
        NoteRecorder.watchers += watcher
        NoteRecorder.levels += level
        shown = null // It may have changed meanwhile, which is not worth a movement now.
        wasRecording = NoteRecorder.now?.note == id
        show()
        if (recordNow) { recordNow = false; record() }
    }

    override fun onPause() {
        super.onPause()
        NoteRecorder.watchers -= watcher
        NoteRecorder.levels -= level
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
        findViewById<TextView>(R.id.about).text = moment(this, note.created)
        showLength(findViewById(R.id.length), note.seconds)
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
        val message = if (r == null) NoteRecorder.problem?.takeIf { it.first == id }?.second else null
        findViewById<TextView>(R.id.problem).apply { visibility = if (message == null) View.GONE else View.VISIBLE; if (message != null) setText(message) }
        getString(if (body.text.isBlank()) R.string.record else R.string.record_more).let {
            findViewById<TextView>(R.id.record_name).text = it
            findViewById<View>(R.id.record).contentDescription = it
        }
        if (r != null) showStudio(r)
        if (wasRecording != (r != null) || shown == null) openStudio(r != null)
        wasRecording = r != null
    }

    private fun showStudio(r: NoteRecorder.Recording) {
        val recording = r.state == NoteRecorder.State.RECORDING
        findViewById<TextView>(R.id.status).setText(when (r.state) { NoteRecorder.State.STARTING -> R.string.starting; NoteRecorder.State.RECORDING -> R.string.listening; NoteRecorder.State.FINISHING -> R.string.last_words })
        findViewById<Chronometer>(R.id.time).apply {
            if (recording) { base = r.began; start() } else stop()
            visibility = if (r.began > 0) View.VISIBLE else View.INVISIBLE
        }
        findViewById<FloatingButton>(R.id.panda).mood = if (r.state == NoteRecorder.State.FINISHING) PandaView.Mood.THINKING else PandaView.Mood.LISTENING
        if (!recording) wave.clear()
        findViewById<View>(R.id.stop).apply { isEnabled = recording; alpha = if (recording) 1f else 0.4f }
        live.text = newest(r.text, 1500).ifEmpty { getString(R.string.speak_note) }
        live.setTextColor(getColor(if (r.text.isEmpty()) R.color.on_grove_soft else R.color.on_grove))
        findViewById<ScrollView>(R.id.live_scroll).let { it.post { if (moving) it.smoothScrollTo(0, live.height) else it.scrollTo(0, live.height) } }
    }

    /** The green surface grows out of the record button, and goes back into it. */
    private fun openStudio(open: Boolean) {
        val studio = findViewById<View>(R.id.studio)
        val page = findViewById<View>(R.id.page)
        val button = findViewById<View>(R.id.record)
        val animate = shown != null && moving && page.isLaidOut && button.height > 0
        shown = open
        growing?.cancel()
        studio.keepScreenOn = open
        darkSigns(!open && resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK != Configuration.UI_MODE_NIGHT_YES)
        page.visibility = View.VISIBLE
        studio.visibility = View.VISIBLE
        if (open) studio.requestFocus() // so the panda does not float over it
        val settled = {
            growing = null
            // Only one of them is there for a screen reader.
            page.visibility = if (shown == true) View.INVISIBLE else View.VISIBLE
            studio.visibility = if (shown == true) View.VISIBLE else View.GONE
        }
        if (!animate) return settled()
        val x = button.left + button.width / 2
        val y = button.bottom - dp(31)
        val far = hypot(maxOf(x, page.width - x).toFloat(), maxOf(y, page.height - y).toFloat())
        growing = ViewAnimationUtils.createCircularReveal(studio, x, y, if (open) 0f else far, if (open) far else 0f).apply {
            duration = if (open) 420 else 320
            interpolator = settling
            var stopped = false
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationCancel(animation: Animator) { stopped = true }
                override fun onAnimationEnd(animation: Animator) { if (!stopped) settled() }
            })
            start()
        }
    }

    private fun dp(n: Int) = live.dp(n)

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

    private fun copy() {
        val note = current() ?: return
        getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText(note.heading, note.text))
        // Newer Android shows this itself.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) Toast.makeText(this, R.string.copied, Toast.LENGTH_SHORT).show()
    }

    private fun showMenu() {
        val note = current() ?: return
        val name = "${day(note.created)} ${note.heading}"
        ask(note.heading.ifEmpty { getString(R.string.new_note) }, listOf(
            Choice(R.drawable.page, R.string.save_pdf, R.string.save_pdf_about) { askWhere(PDF, "application/pdf", fileName(name, ".pdf")) },
            Choice(R.drawable.save, R.string.save_text, R.string.save_text_about) { askWhere(TEXT, "text/plain", fileName(name, ".txt")) },
            Choice(R.drawable.delete, R.string.delete, careful = true) {
                ask(getString(R.string.delete_sure), listOf(
                    Choice(R.drawable.delete, R.string.delete, careful = true) { changed = false; notes.delete(id); finish() },
                    Choice(R.drawable.close, R.string.keep) {}))
            }))
    }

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

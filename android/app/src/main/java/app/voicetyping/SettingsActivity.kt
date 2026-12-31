package app.voicetyping

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.widget.TextView
import android.widget.Toast

/** Sets up typing by voice in other apps, with a place to try it, and exports all notes. */
class SettingsActivity : Activity() {
    private val notes by lazy { Notes.of(this) }
    private val microphoneOn get() = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.settings)
        fitBetweenBars(R.id.screen)
        findViewById<View>(R.id.back).setOnClickListener { finish() }
        findViewById<View>(R.id.microphone).setOnClickListener { if (microphoneOn) openAppInfo() else requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 1) }
        findViewById<View>(R.id.typing).setOnClickListener { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
        findViewById<View>(R.id.app_info).setOnClickListener { openAppInfo() }
        findViewById<View>(R.id.export_all).setOnClickListener {
            if (notes.ids().isEmpty()) Toast.makeText(this, R.string.nothing_to_export, Toast.LENGTH_LONG).show()
            else askWhere(1, "application/zip", "Notes ${day(System.currentTimeMillis())}.zip")
        }
        findViewById<View>(R.id.licences).setOnClickListener {
            val texts = listOf("licences.txt", "licence-silero-vad.txt", "licence-anek.txt", "licence-tinyasr.txt").map { name -> assets.open(name).use { String(it.readBytes()) } }
            AlertDialog.Builder(this).setTitle(R.string.licences).setMessage(texts.joinToString("\n\n\n")).setPositiveButton(R.string.close, null).show()
        }
    }

    override fun onResume() {
        super.onResume()
        refresh()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, grantResults: IntArray) {
        // After two refusals Android no longer asks, and only its own settings can allow it.
        if (grantResults.isNotEmpty() && !microphoneOn && !shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)) openAppInfo()
        refresh()
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        val to = data?.data?.takeIf { resultCode == RESULT_OK } ?: return
        val files = notes.ids().mapNotNull(notes::get).map { fileName("${day(it.created)} ${it.heading}", ".txt") to plain(it.title, moment(this, it.created), it.text) }
        save(to) { writeZip(files, it) }
    }

    private fun openAppInfo() = startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))

    private fun refresh() {
        show(R.id.microphone_state, microphoneOn, R.string.allow)
        show(R.id.button_state, typingOn, R.string.turn_on)
        findViewById<TextView>(R.id.button_why).setText(if (typingOn) R.string.button_about else R.string.button_why)
        // Android 13 and later block this for apps that do not come from a store.
        findViewById<View>(R.id.blocked).visibility = if (typingOn || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) View.GONE else View.VISIBLE
        findViewById<View>(R.id.try_box).visibility = if (microphoneOn && typingOn) View.VISIBLE else View.GONE
    }

    private fun show(state: Int, on: Boolean, action: Int) = findViewById<TextView>(state).run {
        setText(if (on) R.string.on else action)
        setTextColor(getColor(if (on) R.color.bamboo else R.color.on_bamboo))
        if (on) background = null else setBackgroundResource(R.drawable.pill)
    }
}

package app.voicetyping

import android.Manifest
import android.accessibilityservice.AccessibilityServiceInfo
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.view.WindowInsets
import android.view.accessibility.AccessibilityManager
import android.widget.Button
import android.widget.TextView

/** Sets up typing by voice in other apps: microphone, floating button, and a place to try it. */
class SetupActivity : Activity() {
    private val microphoneOn get() = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
    private val buttonOn get() = getSystemService(AccessibilityManager::class.java)
        .getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK).any { it.resolveInfo.serviceInfo.packageName == packageName }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.setup)
        fitBetweenBars()
        findViewById<Button>(R.id.allow_microphone).setOnClickListener { requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 1) }
        findViewById<Button>(R.id.turn_on).setOnClickListener { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
        findViewById<Button>(R.id.app_info).setOnClickListener { openAppInfo() }
        findViewById<Button>(R.id.licences).setOnClickListener {
            val texts = listOf("licences.txt", "licence-silero-vad.txt", "licence-tinyasr.txt").map { name -> assets.open(name).use { String(it.readBytes()) } }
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

    private fun openAppInfo() = startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))

    private fun refresh() {
        step(R.id.microphone_state, R.id.allow_microphone, microphoneOn)
        step(R.id.button_state, R.id.turn_on, buttonOn)
        findViewById<View>(R.id.blocked).visibility = if (buttonOn) View.GONE else View.VISIBLE
    }

    private fun step(state: Int, action: Int, done: Boolean) {
        findViewById<TextView>(state).setText(if (done) R.string.done else R.string.needed)
        findViewById<TextView>(state).isActivated = done
        findViewById<View>(action).visibility = if (done) View.GONE else View.VISIBLE
    }
}

/** Newer Android draws the app behind its bars and the keyboard. On older versions it already fits between them. */
fun Activity.fitBetweenBars() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
    window.setDecorFitsSystemWindows(false)
    findViewById<View>(R.id.screen).setOnApplyWindowInsetsListener { screen, insets ->
        val used = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
        screen.setPadding(used.left, used.top, used.right, used.bottom)
        WindowInsets.CONSUMED
    }
}

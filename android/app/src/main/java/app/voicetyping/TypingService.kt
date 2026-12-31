package app.voicetyping

import android.Manifest
import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.InputMethod
import android.annotation.TargetApi
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.PixelFormat
import android.graphics.drawable.AnimationDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.LayoutInflater
import android.view.View
import android.view.WindowManager
import android.view.WindowManager.LayoutParams
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.inputmethod.EditorInfo
import android.widget.TextView

/** Shows the floating button while a text field is in use in any app, and writes what you say into that field. */
class TypingService : AccessibilityService(), Dictation.Listener {
    private enum class State { READY, LISTENING, WRITING }

    private val main = Handler(Looper.getMainLooper())
    private val look = Runnable { show() }
    private val hidePanel = Runnable { panel.visibility = View.GONE; show() }
    private lateinit var windows: WindowManager
    private lateinit var choices: Choices
    private lateinit var dictation: Dictation
    private lateinit var button: FloatingButton
    private lateinit var panel: View
    private lateinit var buttonAt: LayoutParams
    private lateinit var panelAt: LayoutParams
    private var ready = false
    private var state = State.READY

    override fun onServiceConnected() {
        if (ready) return
        windows = getSystemService(WindowManager::class.java)
        choices = Choices(this)
        dictation = Dictation(this, this)
        addWindows()
        ready = true
        lookSoon()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent) = lookSoon()
    override fun onInterrupt() {}

    override fun onConfigurationChanged(newConfig: Configuration) {
        if (!ready) return
        // Made again, for new colours, text size or screen shape.
        val (said, visible) = panel.findViewById<TextView>(R.id.said).text to panel.visibility
        removeWindows()
        addWindows()
        panel.findViewById<TextView>(R.id.said).text = said
        panel.visibility = visible
        show()
    }

    override fun onDestroy() {
        if (ready) {
            ready = false
            main.removeCallbacksAndMessages(null)
            dictation.close()
            removeWindows()
        }
        super.onDestroy()
    }

    @TargetApi(Build.VERSION_CODES.TIRAMISU)
    override fun onCreateInputMethod(): InputMethod = Field(this)

    /** Tells the service when typing starts and ends, also in apps that say little to accessibility services. */
    @TargetApi(Build.VERSION_CODES.TIRAMISU)
    private class Field(private val service: TypingService) : InputMethod(service) {
        override fun onStartInput(attribute: EditorInfo, restarting: Boolean) { super.onStartInput(attribute, restarting); service.lookSoon() }
        override fun onFinishInput() { super.onFinishInput(); service.lookSoon() }
    }

    // The button and the panel

    private fun lookSoon() {
        if (!ready) return
        main.removeCallbacks(look)
        main.postDelayed(look, 150)
    }

    private fun addWindows() {
        val themed = ContextThemeWrapper(this, R.style.App)
        button = FloatingButton(themed).apply {
            setBackgroundResource(R.drawable.button)
            val p = dp(8)
            setPadding(p, p, p, p)
            setOnClickListener { tapped() }
            onDrag = { dx, dy -> buttonAt.x += dx; buttonAt.y += dy; keepOnScreen(); windows.updateViewLayout(this, buttonAt); placePanel() }
            onDrop = ::settle
        }
        panel = LayoutInflater.from(themed).inflate(R.layout.panel, null).apply {
            visibility = View.GONE
            findViewById<View>(R.id.cancel).setOnClickListener { dictation.cancel(); change(State.READY); hidePanel.run() }
        }
        val flags = LayoutParams.FLAG_NOT_FOCUSABLE or LayoutParams.FLAG_LAYOUT_IN_SCREEN
        val size = dp(BUTTON)
        buttonAt = LayoutParams(size, size, LayoutParams.TYPE_ACCESSIBILITY_OVERLAY, flags, PixelFormat.TRANSLUCENT).apply {
            gravity = Gravity.TOP or Gravity.LEFT
            title = getString(R.string.app_name)
            x = if (choices.onLeft) 0 else screenWidth - size
            y = (choices.height * screenHeight).toInt()
        }
        keepOnScreen()
        panelAt = LayoutParams(minOf(screenWidth - dp(16), dp(480)), LayoutParams.WRAP_CONTENT, LayoutParams.TYPE_ACCESSIBILITY_OVERLAY, flags, PixelFormat.TRANSLUCENT)
        button.visibility = View.GONE
        windows.addView(button, buttonAt)
        windows.addView(panel, panelAt)
        placePanel()
        change(state)
    }

    private fun removeWindows() { windows.removeView(button); windows.removeView(panel) }

    private val screenWidth get() = resources.displayMetrics.widthPixels
    private val screenHeight get() = resources.displayMetrics.heightPixels
    private fun dp(n: Int) = (n * resources.displayMetrics.density).toInt()

    private fun keepOnScreen() {
        buttonAt.x = buttonAt.x.coerceIn(0, maxOf(0, screenWidth - buttonAt.width))
        buttonAt.y = buttonAt.y.coerceIn(dp(32), maxOf(dp(32), screenHeight - buttonAt.height))
    }

    /** After a drag, the button goes to the nearest side and stays there. */
    private fun settle() {
        choices.onLeft = buttonAt.x + buttonAt.width / 2 < screenWidth / 2
        choices.height = buttonAt.y.toFloat() / screenHeight
        buttonAt.x = if (choices.onLeft) 0 else screenWidth - buttonAt.width
        windows.updateViewLayout(button, buttonAt)
        placePanel()
    }

    /** Above the button, or below it when the button is near the top. */
    private fun placePanel() {
        val above = buttonAt.y > screenHeight / 3
        panelAt.gravity = Gravity.CENTER_HORIZONTAL or Gravity.TOP
        panel.measure(View.MeasureSpec.makeMeasureSpec(panelAt.width, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED))
        panelAt.y = if (above) maxOf(0, buttonAt.y - panel.measuredHeight) else buttonAt.y + buttonAt.height
        windows.updateViewLayout(panel, panelAt)
    }

    private fun show() {
        if (!ready) return
        val busy = state != State.READY || panel.visibility == View.VISIBLE
        button.visibility = if (busy || canType()) View.VISIBLE else View.GONE
    }

    private fun change(to: State) {
        state = to
        button.isEnabled = to != State.WRITING
        button.isActivated = to == State.LISTENING
        button.alpha = if (to == State.WRITING) 0.5f else 1f
        // The panda talks while it listens.
        button.setImageResource(if (to == State.LISTENING) R.drawable.panda_speaking else R.drawable.panda)
        (button.drawable as? AnimationDrawable)?.start()
        button.contentDescription = getString(if (to == State.LISTENING) R.string.stop_and_write else R.string.speak)
        panel.findViewById<View>(R.id.cancel).visibility = if (to == State.READY) View.GONE else View.VISIBLE
        button.keepScreenOn = to == State.LISTENING
    }

    private fun say(text: String, leaveAfterMs: Long = 6000) {
        main.removeCallbacks(hidePanel)
        panel.findViewById<TextView>(R.id.said).text = text
        panel.visibility = View.VISIBLE
        placePanel()
        show()
        if (leaveAfterMs > 0) main.postDelayed(hidePanel, leaveAfterMs)
    }

    // Dictation

    private fun tapped() {
        when (state) {
            State.LISTENING -> { button.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY); dictation.stop() }
            State.WRITING -> {}
            // Moving to another field, such as a password, is not always announced, so the button can be out of date.
            State.READY -> if (!canType()) {
                hidePanel.run()
            } else if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                startActivity(Intent(this, SetupActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } else if (NoteRecorder.now != null) {
                say(getString(R.string.note_is_recording))
            } else {
                change(State.LISTENING)
                say(getString(R.string.starting), 0)
                dictation.start()
            }
        }
    }

    override fun onListening() {
        if (state != State.LISTENING) return
        button.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
        say(getString(R.string.listening), 0)
    }

    override fun onHeard(text: String) { if (state == State.LISTENING) say(text, 0) }
    override fun onStopped() = change(State.WRITING)

    override fun onProblem(message: Int) {
        change(State.READY)
        say(getString(message))
    }

    override fun onFinished(text: String) {
        change(State.READY)
        if (write(text)) return hidePanel.run()
        getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText(getString(R.string.app_name), text))
        say(getString(R.string.copied_instead, text))
    }

    // The text field

    /** The connection a keyboard would have, or null where Android or the field does not offer one. */
    @TargetApi(Build.VERSION_CODES.TIRAMISU)
    private fun keyboardField() = inputMethod?.takeIf { it.currentInputStarted && it.currentInputEditorInfo?.inputType != InputType.TYPE_NULL }

    private fun focusedField(): AccessibilityNodeInfo? {
        var field = findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return null
        // Older web pages say that the page has the focus, not the field in it.
        if (!field.isEditable && field.className?.endsWith("WebView") == true) {
            serviceInfo = serviceInfo // Makes Android forget its copy of the page, which may be from before the last tap.
            field = findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.let(::focusedInside) ?: return null
        }
        // Android's copy of a field can be old too, and writing from it would undo what was typed since.
        return field.takeIf { it.refresh() && it.isEditable && it.isEnabled && !it.isPassword }
    }

    private fun focusedInside(page: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        val next = ArrayDeque(listOf(page))
        repeat(MOST_WEB_PARTS) {
            val node = next.removeFirstOrNull() ?: return null
            if (node.isFocused && node.isEditable) return node
            for (i in 0 until node.childCount) node.getChild(i)?.let(next::add)
        }
        return null
    }

    private fun canType(): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) keyboardField()?.let { return !isPassword(it.currentInputEditorInfo?.inputType ?: 0) }
        return focusedField() != null
    }

    private fun write(text: String): Boolean {
        if (!canType()) return false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) keyboardField()?.currentInputConnection?.let {
            val around = it.getSurroundingText(1, 1, 0)
            val near = around?.text ?: ""
            val from = (around?.selectionStart ?: 0).coerceIn(0, near.length)
            val to = (around?.selectionEnd ?: 0).coerceIn(from, near.length)
            it.commitText(spaced(near.subSequence(0, from), text, near.subSequence(to, near.length)), 1, null)
            return true
        }
        val field = focusedField() ?: return false
        val old = if (field.isShowingHintText) "" else field.text?.toString().orEmpty()
        val (new, cursor) = inserted(old, field.textSelectionStart, field.textSelectionEnd, text)
        val done = field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, new) })
        if (done) field.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, Bundle().apply {
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, cursor)
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, cursor)
        })
        return done
    }

    private companion object {
        const val BUTTON = 60
        const val MOST_WEB_PARTS = 1000
    }
}

fun isPassword(inputType: Int): Boolean {
    val variation = inputType and InputType.TYPE_MASK_VARIATION
    return when (inputType and InputType.TYPE_MASK_CLASS) {
        InputType.TYPE_CLASS_TEXT -> variation == InputType.TYPE_TEXT_VARIATION_PASSWORD || variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD || variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
        InputType.TYPE_CLASS_NUMBER -> variation == InputType.TYPE_NUMBER_VARIATION_PASSWORD
        else -> false
    }
}

package app.voicetyping

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.util.AttributeSet
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.view.animation.PathInterpolator
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView

/** Quick at first and then settling, for everything that moves because of a tap. */
val settling = PathInterpolator(0.2f, 0f, 0f, 1f)

/** False when the user has turned animations off in Android's settings. */
val moving get() = ValueAnimator.areAnimatorsEnabled()

fun View.dp(n: Number) = (n.toFloat() * resources.displayMetrics.density).toInt()

/** Draws the screen behind Android's bars, and keeps the contents of [parts] between them and above the keyboard. [typing] hears when the keyboard comes and goes. */
@Suppress("DEPRECATION") // The replacements need a newer Android than this app does.
fun Activity.fitBetweenBars(vararg parts: Int, typing: (Boolean) -> Unit = {}) {
    val views = parts.map { findViewById<View>(it) }
    val own = views.map { intArrayOf(it.paddingLeft, it.paddingTop, it.paddingRight, it.paddingBottom) }
    fun fit(left: Int, top: Int, right: Int, bottom: Int) = views.forEachIndexed { i, v -> v.setPadding(own[i][0] + left, own[i][1] + top, own[i][2] + right, own[i][3] + bottom) }
    val root = findViewById<View>(android.R.id.content)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        window.setDecorFitsSystemWindows(false)
        window.isNavigationBarContrastEnforced = false
        root.setOnApplyWindowInsetsListener { _, insets ->
            typing(insets.isVisible(WindowInsets.Type.ime()))
            insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime()).let { fit(it.left, it.top, it.right, it.bottom) }
            WindowInsets.CONSUMED
        }
    } else {
        window.isNavigationBarContrastEnforced = false
        window.decorView.systemUiVisibility = window.decorView.systemUiVisibility or View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
        root.setOnApplyWindowInsetsListener { _, insets ->
            typing(insets.systemWindowInsetBottom - insets.stableInsetBottom > root.dp(80))
            fit(insets.systemWindowInsetLeft, insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
            insets.consumeSystemWindowInsets()
        }
    }
}

/** Makes the clock and the other signs in Android's bars dark, for a light screen, or light. */
@Suppress("DEPRECATION")
fun Activity.darkSigns(dark: Boolean) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        val both = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
        window.insetsController?.setSystemBarsAppearance(if (dark) both else 0, both)
    } else {
        val both = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        window.decorView.systemUiVisibility = if (dark) window.decorView.systemUiVisibility or both else window.decorView.systemUiVisibility and both.inv()
    }
}

/** Something to choose in a sheet. */
class Choice(val icon: Int, val name: Int, val about: Int? = null, val careful: Boolean = false, val run: () -> Unit)

/** Asks with a sheet that comes up from the bottom, where a thumb can reach it. */
fun Activity.ask(title: CharSequence, choices: List<Choice>) {
    val sheet = Dialog(this, R.style.Sheet)
    sheet.setContentView(R.layout.sheet)
    sheet.findViewById<TextView>(R.id.sheet_title).text = title
    val list = sheet.findViewById<LinearLayout>(R.id.sheet_choices)
    for (c in choices) layoutInflater.inflate(R.layout.sheet_choice, list, false).let { row ->
        val color = getColor(if (c.careful) R.color.tongue else R.color.ink)
        row.findViewById<TextView>(R.id.choice_name).apply { setText(c.name); setTextColor(color) }
        row.findViewById<TextView>(R.id.choice_about).apply { if (c.about == null) visibility = View.GONE else setText(c.about) }
        row.findViewById<android.widget.ImageView>(R.id.choice_icon).apply { setImageResource(c.icon); imageTintList = android.content.res.ColorStateList.valueOf(color) }
        row.setOnClickListener { sheet.dismiss(); c.run() }
        list.addView(row)
    }
    sheet.window?.apply {
        setGravity(Gravity.BOTTOM)
        setLayout(minOf(resources.displayMetrics.widthPixels, list.dp(560)), ViewGroup.LayoutParams.WRAP_CONTENT)
        setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            // The sheet reaches down behind Android's bar, and its last choice stays above it.
            attributes = attributes.apply { fitInsetsTypes = 0 }
            setDecorFitsSystemWindows(false)
            sheet.findViewById<View>(R.id.sheet).let { all ->
                val own = all.paddingBottom
                all.setOnApplyWindowInsetsListener { _, insets -> all.setPadding(0, all.paddingTop, 0, own + insets.getInsets(WindowInsets.Type.navigationBars()).bottom); insets }
            }
        }
        addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
        setDimAmount(0.45f)
    }
    sheet.show()
}

/** The text of a note. Android checks the spelling in one language only, so it would underline half of a mixed note. */
@SuppressLint("AppCompatCustomView")
class NoteText(context: Context, attributes: AttributeSet?) : EditText(context, attributes) {
    override fun isSuggestionsEnabled() = false
}

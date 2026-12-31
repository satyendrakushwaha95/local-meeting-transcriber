package app.voicetyping

import android.content.Context

/** What the app remembers. */
class Choices(context: Context) {
    private val saved = context.getSharedPreferences("choices", Context.MODE_PRIVATE)

    /** Whether the app has asked to show the notification with the Stop button. It asks only once. */
    var askedToNotify: Boolean
        get() = saved.getBoolean("askedToNotify", false)
        set(value) = saved.edit().putBoolean("askedToNotify", value).apply()

    /** Whether the user has put away the card about typing in other apps. */
    var typingCardHidden: Boolean
        get() = saved.getBoolean("typingCardHidden", false)
        set(value) = saved.edit().putBoolean("typingCardHidden", value).apply()

    /** Where the button is: which side, and how far down from 0 to 1. */
    var onLeft: Boolean
        get() = saved.getBoolean("left", false)
        set(value) = saved.edit().putBoolean("left", value).apply()
    var height: Float
        get() = saved.getFloat("height", 0.4f)
        set(value) = saved.edit().putFloat("height", value).apply()
}

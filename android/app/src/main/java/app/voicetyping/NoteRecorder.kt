package app.voicetyping

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log

/** Records one note. It goes on with the screen off or another app open, and shows a notification while it does. */
class NoteRecorder : Service(), Dictation.Listener {
    enum class State { STARTING, RECORDING, FINISHING }

    class Recording(val note: Long, private val before: String) {
        var state = State.STARTING
        var began = 0L // SystemClock.elapsedRealtime()
        var heard = ""
        val text get() = listOf(before, heard).filter { it.isNotEmpty() }.joinToString("\n\n")
    }

    private lateinit var dictation: Dictation
    private lateinit var awake: PowerManager.WakeLock
    private var saved = 0L
    private var asked = false

    override fun onBind(intent: Intent?) = null

    override fun onCreate() {
        dictation = Dictation(this, this, long = true)
        awake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "voicetyping:note")
        getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, getString(R.string.recording_channel), NotificationManager.IMPORTANCE_LOW))
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            STOP -> stop()
            else -> start(intent?.getLongExtra(NOTE, 0) ?: 0)
        }
        return START_NOT_STICKY
    }

    private fun start(id: Long) {
        if (now != null) return
        val note = Notes.of(this).get(id)
        val r = Recording(id, note?.text?.trimEnd().orEmpty())
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) startForeground(SHOWN, notification(r), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE) else startForeground(SHOWN, notification(r))
            checkNotNull(note)
        } catch (e: Exception) {
            Log.e("VoiceTyping", "Recording did not start", e)
            problem = id to R.string.microphone_failed
            stopSelf()
            return changed()
        }
        now = r
        problem = null
        asked = false
        getSystemService(NotificationManager::class.java).cancel(ENDED)
        awake.acquire(LONGEST_MS)
        dictation.start()
        changed()
    }

    private fun stop() {
        asked = true
        dictation.stop()
    }

    override fun onListening() {
        val r = now ?: return
        r.state = State.RECORDING
        r.began = SystemClock.elapsedRealtime()
        getSystemService(NotificationManager::class.java).notify(SHOWN, notification(r))
        changed()
    }

    override fun onLevel(level: Float) = levels.toList().forEach { it(level) }

    override fun onHeard(text: String) {
        val r = now ?: return
        r.heard = text
        // Saved as it goes, so little is lost if the battery runs out.
        if (SystemClock.elapsedRealtime() - saved > SAVE_EVERY_MS) save(r)
        changed()
    }

    override fun onStopped() {
        val r = now ?: return
        r.state = State.FINISHING
        if (r.began > 0) Notes.of(this).addSeconds(r.note, ((SystemClock.elapsedRealtime() - r.began) / 1000).toInt())
        changed()
    }

    override fun onFinished(text: String) {
        now?.heard = text
        end(null)
    }

    /** What was heard until then is kept. */
    override fun onProblem(message: Int) = end(if (message == R.string.speech_failed) R.string.note_failed else message)

    private fun save(r: Recording) {
        saved = SystemClock.elapsedRealtime()
        Notes.of(this).setText(r.note, r.text)
    }

    private fun end(message: Int?) {
        val r = now ?: return
        save(r)
        now = null
        if (message != null) problem = r.note to message
        stopForeground(STOP_FOREGROUND_REMOVE)
        if (!asked) getSystemService(NotificationManager::class.java).notify(ENDED, Notification.Builder(this, CHANNEL).setSmallIcon(R.drawable.microphone)
            .setContentTitle(getString(R.string.recording_ended)).setContentText(getString(message ?: R.string.recording_ended_why)).setContentIntent(open(r.note)).setAutoCancel(true).build())
        stopSelf()
        changed()
    }

    override fun onDestroy() {
        now?.let { save(it) }
        now = null
        dictation.close()
        if (awake.isHeld) awake.release()
    }

    private fun notification(r: Recording): Notification {
        val stop = PendingIntent.getService(this, 0, Intent(this, NoteRecorder::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, CHANNEL).setSmallIcon(R.drawable.microphone).setContentTitle(getString(R.string.recording_note)).setContentIntent(open(r.note)).setOngoing(true)
            .addAction(Notification.Action.Builder(Icon.createWithResource(this, R.drawable.stop), getString(R.string.stop), stop).build())
            .setShowWhen(r.began > 0).setUsesChronometer(r.began > 0).setWhen(System.currentTimeMillis() - (SystemClock.elapsedRealtime() - r.began))
            .apply { if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE) }.build()
    }

    private fun open(note: Long) = PendingIntent.getActivities(this, 0, arrayOf(
        Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
        NoteActivity.open(this, note)), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    /** Everything here belongs to the main thread. */
    companion object {
        private const val CHANNEL = "recording"
        private const val NOTE = "note"
        private const val STOP = "stop"
        private const val SHOWN = 1
        private const val ENDED = 2
        private const val SAVE_EVERY_MS = 5_000L
        private const val LONGEST_MS = 7 * 3_600_000L

        /** The recording that is going on. */
        var now: Recording? = null
            private set
        /** Why the last recording ended badly: its note and a message. */
        var problem: Pair<Long, Int>? = null
            private set
        val watchers = mutableSetOf<() -> Unit>()
        /** They are told how loud it is, from 0 to 1, many times a second. */
        val levels = mutableSetOf<(Float) -> Unit>()

        fun start(context: Context, note: Long) { context.startForegroundService(Intent(context, NoteRecorder::class.java).putExtra(NOTE, note)) }
        fun stop(context: Context) { if (now != null) context.startService(Intent(context, NoteRecorder::class.java).setAction(STOP)) }

        private fun changed() = watchers.toList().forEach { it() }
    }
}

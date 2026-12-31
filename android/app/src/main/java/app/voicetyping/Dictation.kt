package app.voicetyping

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.util.Log
import kotlin.concurrent.thread
import kotlin.math.abs

/**
 * Records the microphone and turns it into text. The sound is never saved. Call it, and be called back, on the main
 * thread. A [long] dictation is for notes: it can last hours, and has paragraphs.
 */
class Dictation(private val context: Context, private val listener: Listener, private val long: Boolean = false) {
    interface Listener {
        /** Sound is arriving, so it is time to speak. */
        fun onListening()
        /** How loud it is just now, from 0 to 1, every [WaveView.EVERY_MS]. */
        fun onLevel(level: Float) {}
        fun onHeard(text: String)
        /** The microphone is off; the last words are being worked out. */
        fun onStopped()
        fun onFinished(text: String)
        fun onProblem(message: Int)
    }

    private class Run(val transcript: Transcript) {
        @Volatile var stopped = false
        @Volatile var cancelled = false
        // Only used on the engine's thread:
        var session: TinyAsr.Session? = null
        var samples = 0
        var lastChange = 0
        var loudest = 0f
    }

    private val main = Handler(Looper.getMainLooper())
    private val engineThread = HandlerThread("speech").apply { start() }
    private val engine = Handler(engineThread.looper)
    private var loaded: TinyAsr? = null
    private var run: Run? = null
    private val unload = Runnable { loaded?.close(); loaded = null }

    fun start() {
        cancel()
        val r = Run(Transcript(paragraphs = long))
        run = r
        engine.removeCallbacks(unload)
        engine.post { attempt(r) { open(r) } }
        thread(name = "microphone") { record(r) }
    }

    fun stop() { run?.stopped = true }

    fun cancel() {
        run?.apply { cancelled = true; stopped = true }
        run = null
    }

    fun close() {
        cancel()
        engine.post(unload)
        engineThread.quitSafely()
    }

    @SuppressLint("MissingPermission") // The caller checks it, and a refusal arrives as an exception.
    private fun record(r: Run) {
        try {
            val size = maxOf(SAMPLE_RATE * 2, AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT))
            val mic = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, size)
            try {
                mic.startRecording()
                check(mic.recordingState == AudioRecord.RECORDSTATE_RECORDING) { "The microphone did not start" }
                val chunk = ShortArray(CHUNK)
                val loudness = Loudness()
                // People tap while the last word is still ending, so it listens a moment longer.
                var after = AFTER_STOP
                var first = true
                while (!r.cancelled && (!r.stopped || after-- > 0)) {
                    val n = mic.read(chunk, 0, chunk.size)
                    check(n >= 0) { "The microphone stopped with error $n" }
                    if (first) { first = false; tell(r) { onListening() } }
                    if (!r.stopped) {
                        val (earlier, later) = loudness.of(chunk, 0, n / 2) to loudness.of(chunk, n / 2, n - n / 2)
                        tell(r) { onLevel(earlier) }
                        main.postDelayed({ if (run === r && !r.stopped) listener.onLevel(later) }, WaveView.EVERY_MS.toLong())
                    }
                    val audio = chunk.copyOf(n)
                    engine.post { attempt(r) { r.samples += n; hear(r, audio); endIfQuiet(r) } }
                }
            } finally {
                mic.release()
            }
            tell(r) { onStopped() }
            engine.post { attempt(r) { finish(r) } }
        } catch (e: Exception) {
            fail(r, R.string.microphone_failed, e)
        }
    }

    private fun open(r: Run) {
        val model = loaded ?: TinyAsr(context).also { loaded = it }
        r.session = model.open()
    }

    private fun hear(r: Run, sound: ShortArray) {
        if (r.cancelled) return
        val audio = FloatArray(sound.size) { sound[it] / 32768f }
        val before = r.transcript.toString()
        r.transcript.add(r.session!!.push(audio))
        r.loudest = maxOf(r.loudest, audio.maxOfOrNull { abs(it) } ?: 0f)
        val now = r.transcript.toString()
        if (now == before) return
        r.lastChange = r.samples
        tell(r) { onHeard(now) }
    }

    /** So a forgotten microphone does not stay on. */
    private fun endIfQuiet(r: Run) {
        val (quiet, longest) = if (long) 10 * 60 to 6 * 3600 else 30 to 5 * 60
        if (r.samples - r.lastChange > quiet * SAMPLE_RATE || r.samples > longest * SAMPLE_RATE) r.stopped = true
    }

    private fun finish(r: Run) {
        r.transcript.finish(r.session!!.finish())
        val text = r.transcript.finished()
        when {
            text.isNotEmpty() -> tell(r) { onFinished(text) }
            r.loudest == 0f -> tell(r) { onProblem(R.string.microphone_silent) }
            else -> tell(r) { onProblem(R.string.nothing_heard) }
        }
        end(r)
    }

    /** Runs a step on the engine's thread, unless this dictation is over. */
    private fun attempt(r: Run, step: () -> Unit) {
        if (r.cancelled) return end(r)
        try { step() } catch (e: Exception) { fail(r, R.string.speech_failed, e) } catch (e: OutOfMemoryError) { fail(r, R.string.speech_failed, e) }
    }

    private fun fail(r: Run, message: Int, why: Throwable) {
        Log.e("VoiceTyping", "Dictation failed", why)
        tell(r) { onProblem(message) }
        r.stopped = true
        engine.post { end(r) }
    }

    private fun end(r: Run) {
        r.cancelled = true
        r.session?.close()
        r.session = null
        // A loaded pack uses over 100 MB, so it is kept only for a while.
        engine.removeCallbacks(unload)
        engine.postDelayed(unload, KEEP_LOADED_MS)
    }

    private fun tell(r: Run, what: Listener.() -> Unit) {
        main.post { if (run === r) listener.what() }
    }

    private companion object {
        const val CHUNK = SAMPLE_RATE / 10
        const val AFTER_STOP = 4 // chunks
        const val KEEP_LOADED_MS = 5 * 60_000L
    }
}

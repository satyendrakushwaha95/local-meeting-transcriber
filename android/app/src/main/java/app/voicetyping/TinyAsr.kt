package app.voicetyping

import android.content.Context

/** TinyASR's Hindi pack, which also understands English and the two mixed. Calls block, and all of them must come from the same thread. */
class TinyAsr(context: Context) : AutoCloseable {
    private val models = load(context.asset("hindi.tzf"), context.asset("speech.onnx"))

    fun open() = Session()
    override fun close() = unload(models)

    /** One recognition. [push] and [finish] return TinyASR's events as JSON. */
    inner class Session : AutoCloseable {
        private val session = open(models, "hi")
        fun push(audio: FloatArray) = String(push(session, audio))
        fun finish() = String(finish(session))
        override fun close() = close(session)
    }

    private external fun load(model: ByteArray, vad: ByteArray): Long
    private external fun unload(models: Long)
    private external fun open(models: Long, language: String): Long
    private external fun push(session: Long, audio: FloatArray): ByteArray
    private external fun finish(session: Long): ByteArray
    private external fun close(session: Long)

    private companion object {
        init { System.loadLibrary("voicetyping") }
        fun Context.asset(name: String) = assets.open(name).use { it.readBytes() }
    }
}

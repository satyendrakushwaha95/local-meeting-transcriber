package app.voicetyping

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

/** [created] is in milliseconds since 1970, and [seconds] is how much was recorded. */
class Note(val id: Long, val title: String, val text: String, val created: Long, val seconds: Int) {
    /** What to call it: its title, or else how it begins. Empty for an empty note. */
    val heading get() = title.trim().ifEmpty { shortened(text.trim().lineSequence().first(), 60) }
}

/** The notes on this phone. */
class Notes private constructor(context: Context) : SQLiteOpenHelper(context, "notes.db", null, 1) {
    override fun onCreate(db: SQLiteDatabase) = db.execSQL("CREATE TABLE note (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, text TEXT NOT NULL, created INTEGER NOT NULL, seconds INTEGER NOT NULL)")
    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {}

    fun add(): Long = writableDatabase.insertOrThrow("note", null, ContentValues().apply {
        put("title", ""); put("text", ""); put("created", System.currentTimeMillis()); put("seconds", 0)
    })

    fun get(id: Long): Note? = read("SELECT id, title, text, created, seconds FROM note WHERE id = ?", "$id").firstOrNull()

    /** The newest first, with only the start of each text. */
    fun find(words: String): List<Note> {
        val like = "%" + words.trim().replace(Regex("[\\\\%_]")) { "\\" + it.value } + "%"
        return read("SELECT id, title, substr(text, 1, 300), created, seconds FROM note WHERE title LIKE ?1 ESCAPE '\\' OR text LIKE ?1 ESCAPE '\\' ORDER BY created DESC, id DESC", like)
    }

    fun ids(): List<Long> = readableDatabase.rawQuery("SELECT id FROM note ORDER BY created, id", null).use { c -> List(c.count) { c.moveToNext(); c.getLong(0) } }

    fun setTitle(id: Long, title: String) = set(id, ContentValues().apply { put("title", title) })
    fun setText(id: Long, text: String) = set(id, ContentValues().apply { put("text", text) })
    fun addSeconds(id: Long, seconds: Int) = writableDatabase.execSQL("UPDATE note SET seconds = seconds + ? WHERE id = ?", arrayOf<Any>(seconds, id))
    fun delete(id: Long) { writableDatabase.delete("note", "id = ?", arrayOf("$id")) }

    /** Removes notes in which nothing was said or written, except the one that is being recorded. */
    fun deleteEmpty(except: Long) { writableDatabase.delete("note", "trim(title) = '' AND trim(text) = '' AND id <> ?", arrayOf("$except")) }

    private fun set(id: Long, values: ContentValues) { writableDatabase.update("note", values, "id = ?", arrayOf("$id")) }
    private fun read(sql: String, vararg with: String) = readableDatabase.rawQuery(sql, with).use { c -> List(c.count) { c.moveToNext(); c.note() } }
    private fun Cursor.note() = Note(getLong(0), getString(1), getString(2), getLong(3), getInt(4))

    companion object {
        private var only: Notes? = null
        /** Call it on the main thread. */
        fun of(context: Context) = only ?: Notes(context.applicationContext).also { only = it }
    }
}

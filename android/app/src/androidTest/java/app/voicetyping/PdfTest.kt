package app.voicetyping

import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

@RunWith(AndroidJUnit4::class)
class PdfTest {
    @Test fun aLongNoteFillsSeveralPages() {
        val file = File(InstrumentationRegistry.getInstrumentation().targetContext.filesDir, "test.pdf")
        val text = List(30) { "${it + 1}. नमस्ते everyone, आज की meeting में हम release plan discuss करेंगे. Good morning everyone, thanks for joining. मैंने कल staging server पर नया build deploy कर दिया है." }.joinToString("\n\n")
        file.outputStream().use { writePdf("Release plan की meeting", "31 Dec 2026", text, it) }
        PdfRenderer(ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)).use { assertTrue("${it.pageCount} pages", it.pageCount in 2..4) }
    }
}

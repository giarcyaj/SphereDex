package app.spheredex

import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.util.concurrent.Executors

/**
 * Detects the Palworld 2nd-edition mark: a Roman numeral "II" printed immediately before the
 * copyright line ("II  ©PALWORLD") in the bottom-right corner of the card. A 1st edition has
 * nothing there. Everything else about the card (number, art, layout) is the same, so this is the
 * only signal. False positives are worse than misses, so the two strokes only count when PALWORLD
 * follows them, and the default is always 1st edition.
 *
 * Measured on 2nd Edition cards: the mark is 0.8% of the card height, at 83% across and 98% down.
 * A card in the on-screen guide fills the middle of the frame, so its corner is about three
 * quarters of the way down the FRAME, not in the frame's own corner.
 *
 * Uses ML Kit's on-device Latin text recognizer (already a project dependency). Heavy work runs on
 * a single background thread; the callback is always delivered on the main thread. Any failure
 * (bad bitmap, OCR error) resolves conservatively to 1 and never throws.
 */
object EditionDetector {

    // --- Tunables ---------------------------------------------------------------------------------
    /** The part of the FRAME that can hold the card's corner, for a whole card in the guide, a card held
     *  closer than that, and a card number lined up in the short box (its corner is then mid frame). */
    private const val LEFT = 0.45f
    private const val TOP = 0.40f
    private const val BOTTOM = 0.95f
    /** The crop is enlarged to about this long edge (px) so the tiny strokes give OCR more to read. */
    private const val TARGET_LONG_EDGE = 2200
    /** Cap on that upscale so we never blow up a large crop. */
    private const val MAX_UPSCALE = 3.0f

    /** Two strokes, then the copyright line. OCR reads the strokes as I, l, 1 or a bar, which is safe to
     *  accept because PALWORLD has to follow. tools/test_edition_mark.cjs runs these three patterns. */
    private val MARK_LINE = Regex("(?:^|\\s)[Il1|]\\s?[Il1|](?:\\s+|(?=[^\\w\\s]))\\S{0,3}\\s?PA[LlI1]W")
    /** The same strokes when OCR returns them as a line of their own. */
    private val MARK_ONLY = Regex("^[Il1|]\\s?[Il1|]$")
    private val COPYRIGHT = Regex("PA[LlI1]W")

    private const val FIRST_EDITION = 1
    private const val SECOND_EDITION = 2

    /** One reusable recognizer for the app lifetime; ML Kit clients are thread-safe for process(). */
    private val recognizer: TextRecognizer by lazy {
        TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    }
    private val worker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())

    /**
     * @param bitmap upright camera frame (caller has already de-rotated it).
     * @param callback invoked once on the MAIN thread with 2 only when the mark is found before the
     *   copyright line, otherwise 1.
     */
    fun detect(bitmap: Bitmap, callback: (Int) -> Unit) {
        worker.execute {
            val crop = runCatching { cornerCrop(bitmap) }.getOrNull()
            if (crop == null) { reply(callback, FIRST_EDITION); return@execute }
            try {
                recognizer.process(InputImage.fromBitmap(crop, 0))
                    .addOnSuccessListener { text ->
                        reply(callback, if (hasMark(text)) SECOND_EDITION else FIRST_EDITION)
                    }
                    .addOnFailureListener { reply(callback, FIRST_EDITION) }
                    .addOnCompleteListener { recycle(crop, bitmap) }
            } catch (_: Throwable) {
                recycle(crop, bitmap)
                reply(callback, FIRST_EDITION)
            }
        }
    }

    /** Crops the area that holds the card's corner and upscales it if it is small, so OCR has enough pixels. */
    private fun cornerCrop(src: Bitmap): Bitmap? {
        val w = src.width
        val h = src.height
        if (w < 4 || h < 4) return null

        val left = (w * LEFT).toInt().coerceIn(0, w - 1)
        val top = (h * TOP).toInt().coerceIn(0, h - 1)
        val cw = w - left
        val ch = ((h * BOTTOM).toInt() - top).coerceIn(1, h - top)

        val crop = Bitmap.createBitmap(src, left, top, cw, ch)

        val longEdge = maxOf(crop.width, crop.height)
        if (longEdge in 1 until TARGET_LONG_EDGE) {
            val scale = minOf(MAX_UPSCALE, TARGET_LONG_EDGE.toFloat() / longEdge)
            if (scale > 1f) {
                val sw = (crop.width * scale).toInt().coerceAtLeast(1)
                val sh = (crop.height * scale).toInt().coerceAtLeast(1)
                val scaled = Bitmap.createScaledBitmap(crop, sw, sh, true)
                if (scaled !== crop) crop.recycle()
                return scaled
            }
        }
        return crop
    }

    /** True only when the two strokes are read directly before the copyright line. */
    private fun hasMark(text: Text): Boolean {
        val lines = text.textBlocks.flatMap { it.lines }
        if (lines.any { MARK_LINE.containsMatchIn(it.text) }) return true
        // The gap before the copyright sign can split one printed line into two. Accept a lone pair of
        // strokes only when PALWORLD starts just to its right, at the same height.
        val copyright = lines.filter { COPYRIGHT.containsMatchIn(it.text) }.mapNotNull { it.boundingBox }
        return lines.filter { MARK_ONLY.matches(it.text.trim()) }.mapNotNull { it.boundingBox }.any { m ->
            copyright.any { c ->
                val gap = c.left - m.right
                m.centerY() in c.top..c.bottom && gap > -c.height() && gap < 3 * c.height()
            }
        }
    }

    /** Recycles a bitmap we created, never the caller's input. */
    private fun recycle(crop: Bitmap, keep: Bitmap) {
        if (crop !== keep && !crop.isRecycled) crop.recycle()
    }

    private fun reply(callback: (Int) -> Unit, value: Int) = main.post { callback(value) }
}
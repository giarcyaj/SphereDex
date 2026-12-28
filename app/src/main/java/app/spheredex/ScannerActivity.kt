package app.spheredex

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.SystemClock
import android.view.GestureDetector
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.UseCaseGroup
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

// Card numbers: E + short set-code letters + optional set digits + "-" + 3 digits + optional rarity letters.
private val CARD_NUMBER = Regex("E[A-Z]{1,4}\\d{0,2}-?\\d{3}[A-Z]{0,3}")
// OCR often prints the hyphen as a unicode dash, or as a slash. Fold those to an ASCII hyphen first.
private val SCAN_DASH = Regex("[\u2010\u2011\u2012\u2013\u2014\u2015\u2212\uFE58\uFE63\uFF0D]")
private val SCAN_BREAK = Regex("(?<=[A-Z0-9])[/_|](?=[A-Z0-9])")
private val SCAN_GAP = Regex("[\\r\\n\\t\\u00A0]+")
fun normalizeScanText(text: String): String =
    text.uppercase().replace(SCAN_GAP, " ").replace(SCAN_DASH, "-").replace(SCAN_BREAK, "-")
fun extractCardNumber(text: String): String? =
    CARD_NUMBER.find(normalizeScanText(text).replace(" ", ""))?.value

// The strict pattern misses a digit that OCR read as O, I or L (EBP0I-001). This wider shape is only
// kept when a lookalike repair resolves to exactly one catalogue card.
private val LOOSE_NUMBER = Regex("E[A-Z]{1,4}[0-9OIL]{0,2}-?[0-9OIL]{3}[A-Z]{0,3}")
fun extractLooseCardNumber(text: String): String? =
    LOOSE_NUMBER.find(normalizeScanText(text).replace(" ", ""))?.value

// Japanese prints carry the English number without the leading E (BP01-001 for EBP01-001). Only the set
// codes the catalogue uses, with their exact digit counts, and never straight after a letter or digit, so
// words, rules text numbers and the tail of an E number cannot match. Only the spaces around the hyphen
// and before a short rarity tail (001 OSR) are closed up, so a word before the number stays a separate
// word. Mirrors iOS jpCardNumberRegex.
private val JP_CARD_NUMBER = Regex("(?<![A-Z0-9])(?:BP\\d{2}|TD\\d{2}|SS\\d{2}|PR|SOUL)-?\\d{3}(?!\\d)[A-Z]{0,3}")
private val SPACED_HYPHEN = Regex(" *- *")
private val SPACED_RARITY = Regex("(?<=\\d) +(?=[A-Z]{1,3}(?![A-Z0-9]))")
fun extractJapaneseCardNumber(text: String): String? =
    JP_CARD_NUMBER.find(normalizeScanText(text).replace(SPACED_HYPHEN, "-").replace(SPACED_RARITY, ""))?.value

private val LOOSE_JP_NUMBER = Regex("(?<![A-Z0-9])(?:BP[0-9OIL]{2}|TD[0-9OIL]{2}|SS[0-9OIL]{2}|PR|SOUL)-?[0-9OIL]{3}(?![0-9OIL])[A-Z]{0,3}")
fun extractLooseJapaneseCardNumber(text: String): String? =
    LOOSE_JP_NUMBER.find(normalizeScanText(text).replace(SPACED_HYPHEN, "-").replace(SPACED_RARITY, ""))?.value

/** Indexes of O, I or L that sit next to a digit or a hyphen. A letter that starts a rarity tail
 *  (the O in OSR) is left alone, even when it sits against the last digit of the collector number. */
private val RARITY_TAIL = listOf("OSR", "SSP", "TSR", "TSP", "SP", "SR")
fun confusableSlots(raw: String): List<Int> {
    val s = raw.uppercase()
    val out = ArrayList<Int>()
    fun digitish(ch: Char) = ch.isDigit() || ch == '-'
    for (i in s.indices) {
        val c = s[i]
        if (c != 'O' && c != 'I' && c != 'L') continue
        val prev = if (i > 0) s[i - 1] else ' '
        val next = if (i + 1 < s.length) s[i + 1] else ' '
        if (!(digitish(prev) || digitish(next))) continue
        val tail = s.substring(i)
        if (RARITY_TAIL.any { tail.startsWith(it) }) continue
        out.add(i)
    }
    return out
}

/** Lookalike repairs of a number that did not resolve. Skips the original. At most 4 slots, so at most 15 strings. */
fun confusableVariants(raw: String): List<String> {
    val slots = confusableSlots(raw)
    if (slots.isEmpty() || slots.size > 4) return emptyList()
    val chars = raw.uppercase().toCharArray()
    val out = ArrayList<String>()
    val n = 1 shl slots.size
    for (mask in 1 until n) {
        val copy = chars.clone()
        for (b in slots.indices) {
            if ((mask shr b) and 1 == 1) copy[slots[b]] = if (chars[slots[b]] == 'O') '0' else '1'
        }
        out.add(String(copy))
    }
    return out
}

/** Each OCR line, plus each adjacent pair joined, because the number is often split across two lines.
 *  A block that still contains a newline is split first, so the pair join sees the lines. */
fun scanPieces(texts: List<String>): List<String> {
    val lines = ArrayList<String>()
    for (t in texts) for (part in t.split('\n', '\r')) if (part.isNotEmpty()) lines.add(part)
    val out = ArrayList<String>(lines.size * 2)
    out.addAll(lines)
    for (i in 0 until lines.size - 1) out.add(lines[i] + " " + lines[i + 1])
    return out
}

/** Shared reticle geometry so the drawn window and the AR-overlay anchor never diverge. */
private fun computeReticle(w: Float, h: Float, fullCard: Boolean): RectF {
    val rw = w * 0.82f
    val rh = if (!fullCard) rw * 0.26f                        // wide, short strip for the number
             else minOf(rw / (400f / 559f), h * 0.7f)          // full portrait card frame
    val left = (w - rw) / 2f
    val top = h / 2f - rh / 2f
    return RectF(left, top, left + rw, top + rh)
}

/** Dims the frame except for a centered target window. The window switches shape with the mode. */
private class ReticleView(ctx: Context) : View(ctx) {
    /** true = full portrait card frame; false = the short code strip. */
    var fullCard = true
        set(v) { field = v; invalidate() }
    private val scrim = Paint().apply { color = 0x99000000.toInt() }
    private val clear = Paint().apply { isAntiAlias = true; xfermode = PorterDuffXfermode(PorterDuff.Mode.CLEAR) }
    private val border = Paint().apply { color = Color.WHITE; style = Paint.Style.STROKE; strokeWidth = 6f; isAntiAlias = true }
    override fun onDraw(canvas: Canvas) {
        val w = width.toFloat(); val h = height.toFloat()
        val rect = computeReticle(w, h, fullCard)
        val save = canvas.saveLayer(0f, 0f, w, h, null)
        canvas.drawRect(0f, 0f, w, h, scrim)
        canvas.drawRoundRect(rect, 22f, 22f, clear)
        canvas.restoreToCount(save)
        canvas.drawRoundRect(rect, 22f, 22f, border)
    }
}

/**
 * Full-screen live camera scanner with two modes (mirrors the iOS ScannerViewController):
 *   "code" - ML Kit OCR of the printed card number (original, always reliable).
 *   "full" - on-device whole-card image recognition (CardImageMatcher, perceptual hash) with a live
 *            English AR overlay; OCR runs alongside as a fast, reliable tie-breaker.
 * Once a card is identified it also reads the 2nd-edition "II" mark (EditionDetector) and any
 * graded-slab label (SlabReader), then returns the whole outcome so the WebView shows its rich
 * confirmation (image, edition, price glance, grading fields). Tap anywhere to force a scan of the
 * current frame; after Add/Cancel the web app reopens the camera (the continuous loop).
 */
class ScannerActivity : ComponentActivity() {
    private val store by lazy { BinderStore(applicationContext) }
    private val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    private val exec = Executors.newSingleThreadExecutor()

    @Volatile private var handled = false          // an outcome has been returned; ignore everything after
    @Volatile private var processing = false        // finalising a candidate (edition/slab); blocks new work
    @Volatile private var mode = "full"             // "full" | "code"; may change on the UI thread mid-scan
    private var collection = ""                     // which collection a scan lands in, shown under the hint
    private val forceCapture = AtomicBoolean(false) // set on tap; the next frame is a deliberate capture
    private var lastFullMatch = 0L                  // throttle full-mode live image matching (exec thread only)

    // Robust tap detection: a full-screen OnClickListener on a camera preview is unreliable, so feed a
    // GestureDetector from dispatchTouchEvent (which sees every touch before any child consumes it).
    private val tapDetector by lazy {
        GestureDetector(this, object : GestureDetector.SimpleOnGestureListener() {
            override fun onSingleTapUp(e: MotionEvent): Boolean { onScreenTap(e); return false }
        })
    }

    private lateinit var root: FrameLayout
    private lateinit var previewView: PreviewView
    private lateinit var reticle: ReticleView
    private lateinit var hint: TextView
    private lateinit var overlay: TranslationOverlay
    private lateinit var flashView: View
    private lateinit var backBtn: TextView
    private var toggleBar: LinearLayout? = null
    private var codeBtn: TextView? = null
    private var fullBtn: TextView? = null

    private val permLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            // A permanently denied permission no longer shows a dialog, so finishing here was a black flash
            // and nothing else: no message, no explanation, no idea what to do. Stay up and say it. The back
            // button is already on screen, so there is still a way out.
            if (granted) startCamera()
            else showProblem("SphereDex cannot use the camera. Turn on camera access for SphereDex in your phone settings, then open the scanner again.")
        }

    /** Replace the hint line with an explanation and leave the scanner open. Safe from any thread. */
    private fun showProblem(message: String) {
        runOnUiThread {
            if (!::hint.isInitialized) return@runOnUiThread     // called before the UI was built
            hint.text = message
            hint.setPadding(dp(24), dp(40), dp(24), dp(12))
        }
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    // Auto-accept a whole-card image match at/above this confidence, and only when it is not
    // ambiguous against a different card. Show the AR label from a lower bar so it appears early.
    // Confidence is 1 at distance 0 and 0 at CONFIDENCE_ZERO_DISTANCE (64). Distance 20 is about 0.69.
    private companion object {
        const val FULL_AUTOACCEPT_CONFIDENCE = 0.68f
        const val FULL_OVERLAY_CONFIDENCE = 0.50f
        const val FULL_MATCH_INTERVAL_MS = 250L
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // A turned or resized tablet recreates this screen, which rebinds the camera; the mode picked here comes along.
        mode = if ((savedInstanceState?.getString("mode") ?: intent.getStringExtra("mode")) == "code") "code" else "full"
        val showToggle = intent.getBooleanExtra("toggle", true)
        // The app already sends this; nothing used to read it, so nobody scanning a stack could see where
        // the cards were landing.
        collection = intent.getStringExtra("collection")?.trim().orEmpty()

        root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        previewView = PreviewView(this)
        root.addView(previewView, FrameLayout.LayoutParams(-1, -1))

        reticle = ReticleView(this).apply { fullCard = (mode != "code") }
        root.addView(reticle, FrameLayout.LayoutParams(-1, -1))

        overlay = TranslationOverlay(this)
        root.addView(overlay, FrameLayout.LayoutParams(-1, -1))

        hint = TextView(this).apply {
            text = hintText()
            gravity = Gravity.CENTER_HORIZONTAL          // the hint is two lines now
            setTextColor(Color.WHITE); textSize = 15f; setPadding(dp(20), dp(28), dp(20), dp(10))
        }
        root.addView(hint, FrameLayout.LayoutParams(-2, -2, Gravity.TOP or Gravity.CENTER_HORIZONTAL))

        // Back button (top-left): closes the scanner and returns to the app. It is clickable, so it
        // consumes its own taps and never triggers the full-screen tap-to-scan.
        backBtn = TextView(this).apply {
            text = "‹"                       // ‹ left chevron
            setTextColor(Color.WHITE)
            textSize = 30f
            gravity = Gravity.CENTER
            isClickable = true
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(0x66000000) }
            setOnClickListener { finish() }
        }
        root.addView(backBtn, FrameLayout.LayoutParams(dp(44), dp(44), Gravity.TOP or Gravity.START).apply {
            leftMargin = dp(12); topMargin = dp(12)
        })

        if (showToggle) addModeToggle()

        // White flash on capture, on top of everything; never intercepts touches.
        flashView = View(this).apply { setBackgroundColor(Color.WHITE); alpha = 0f; isClickable = false }
        root.addView(flashView, FrameLayout.LayoutParams(-1, -1))

        // Tap-to-scan is handled in dispatchTouchEvent (below) via a GestureDetector, which is reliable
        // over the camera preview where a plain OnClickListener is not.

        // Draw the camera edge-to-edge, then keep the hint clear of the status bar / camera cutout and
        // the mode toggle clear of the navigation bar by padding for the real insets.
        androidx.core.view.WindowCompat.setDecorFitsSystemWindows(window, false)
        androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            val bars = insets.getInsets(
                androidx.core.view.WindowInsetsCompat.Type.systemBars() or
                androidx.core.view.WindowInsetsCompat.Type.displayCutout()
            )
            hint.setPadding(dp(20), bars.top + dp(16), dp(20), dp(10))
            (backBtn.layoutParams as? FrameLayout.LayoutParams)?.let { lp ->
                lp.topMargin = bars.top + dp(8)
                lp.leftMargin = bars.left + dp(12)
                backBtn.layoutParams = lp
            }
            toggleBar?.let { bar ->
                (bar.layoutParams as? FrameLayout.LayoutParams)?.let { lp ->
                    lp.bottomMargin = bars.bottom + dp(20)
                    lp.rightMargin = bars.right + dp(16)
                    bar.layoutParams = lp
                }
            }
            insets
        }

        setContentView(root)

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
            == PackageManager.PERMISSION_GRANTED) startCamera()
        else permLauncher.launch(Manifest.permission.CAMERA)
    }

    private fun hintText(): String {
        val base = if (mode == "code") "Line up the card number in the box" else "Fit the whole card in the frame"
        return if (collection.isEmpty()) base else "$base\nAdding to $collection"
    }

    // MARK: - Mode toggle

    private fun addModeToggle() {
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            background = GradientDrawable().apply {
                cornerRadius = dp(12).toFloat(); setColor(0x8C000000.toInt()); setStroke(dp(1), 0x4DFFFFFF)
            }
        }
        val cb = modeButton("Code", "code")
        val fb = modeButton("Full card", "full")
        bar.addView(cb); bar.addView(fb)
        codeBtn = cb; fullBtn = fb
        val lp = FrameLayout.LayoutParams(-2, dp(40), Gravity.BOTTOM or Gravity.END).apply {
            bottomMargin = dp(20); rightMargin = dp(16)
        }
        root.addView(bar, lp)
        toggleBar = bar
        refreshToggle()
    }

    private fun modeButton(title: String, value: String) = TextView(this).apply {
        text = title
        gravity = Gravity.CENTER
        textSize = 14f
        setTypeface(typeface, Typeface.BOLD)
        setPadding(dp(18), dp(8), dp(18), dp(8))
        isClickable = true
        setOnClickListener {
            if (mode != value) {
                mode = value
                reticle.fullCard = (mode != "code")
                // Qualify: inside this TextView's apply/lambda, bare `hint`/`overlay` would resolve to
                // View.getHint()/getOverlay(), not our Activity fields.
                this@ScannerActivity.hint.text = hintText()
                this@ScannerActivity.overlay.hide()
                lastFullMatch = 0L
                refreshToggle()
                // Carry the choice back even if the user then backs out without scanning; a scan
                // overwrites this with its own RESULT_OK data in returnOutcome().
                this@ScannerActivity.setResult(RESULT_CANCELED, Intent().putExtra("mode", mode))
            }
        }
    }

    private fun refreshToggle() {
        codeBtn?.let { styleModeButton(it, mode == "code") }
        fullBtn?.let { styleModeButton(it, mode != "code") }
    }

    private fun styleModeButton(tv: TextView, on: Boolean) {
        if (on) {
            tv.background = GradientDrawable().apply { cornerRadius = dp(10).toFloat(); setColor(0xE622D3EE.toInt()) }
            tv.setTextColor(0xFF05212B.toInt())
        } else {
            tv.background = null
            tv.setTextColor(Color.WHITE)
        }
    }

    // MARK: - Tap to scan

    /** Every touch passes here before any child view; feed the tap detector, then dispatch normally so
     *  the back button and mode toggle still work. */
    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString("mode", mode)
    }

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        try { tapDetector.onTouchEvent(ev) } catch (_: Throwable) {}
        return super.dispatchTouchEvent(ev)
    }

    /** A single tap: ignore taps on the back button / mode toggle (they handle themselves), else capture. */
    private fun onScreenTap(e: MotionEvent) {
        if (isInside(backBtn, e) || isInside(toggleBar, e)) return
        screenTapped()
    }

    private fun isInside(v: View?, e: MotionEvent): Boolean {
        if (v == null || v.visibility != View.VISIBLE) return false
        val r = Rect()
        v.getGlobalVisibleRect(r)
        return r.contains(e.rawX.toInt(), e.rawY.toInt())
    }

    private fun screenTapped() {
        if (handled || processing) return
        root.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
        flash()
        forceCapture.set(true)   // the next frame is treated as a deliberate capture
    }

    private fun flash() {
        flashView.alpha = 0.85f
        flashView.animate().alpha(0f).setDuration(280L).start()
    }

    private fun currentReticle(): RectF =
        computeReticle(overlay.width.toFloat(), overlay.height.toFloat(), mode != "code")

    // MARK: - Camera + frame processing

    private fun startCamera() {
        val future = ProcessCameraProvider.getInstance(this)
        future.addListener({
            // getInstance can fail, get() can throw, and a device with no back camera throws on bind.
            // On the camera thread that is an uncaught exception, i.e. the app disappears to the home
            // screen mid scan. Say so and stay open instead.
            try {
              val provider = future.get()
              val preview = Preview.Builder().build().also { it.setSurfaceProvider(previewView.surfaceProvider) }
              val analysis = ImageAnalysis.Builder()
                  .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
              analysis.setAnalyzer(exec) { proxy ->
                  if (handled || processing) { proxy.close(); return@setAnalyzer }
                  val forced = forceCapture.getAndSet(false)
                  val upright = try { proxy.toUprightBitmap() } finally { proxy.close() }
                  if (upright == null) return@setAnalyzer
                  try {
                      if (mode == "code") processCode(upright, forced) else processFull(upright, forced)
                  } catch (_: Throwable) {
                      if (!upright.isRecycled) upright.recycle()
                  }
              }
              provider.unbindAll()
              // Bind preview + analysis in a group sharing the preview's ViewPort, so each analysis frame's
              // cropRect matches what the user sees (same FOV/crop). Without this the analyzer gets a wider
              // FOV than the preview, so the card fills the on-screen reticle but is small-with-background in
              // the buffer, and whole-frame hashing never matches the tight reference images. Falls back to a
              // plain bind if the preview is not laid out yet (viewPort null).
              val viewPort = previewView.viewPort
              if (viewPort != null) {
                  val group = UseCaseGroup.Builder()
                      .addUseCase(preview).addUseCase(analysis).setViewPort(viewPort).build()
                  provider.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, group)
              } else {
                  provider.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis)
              }
            } catch (t: Throwable) {
                showProblem("The camera could not start on this device. You can still add cards by typing their number.")
            }
        }, ContextCompat.getMainExecutor(this))
    }

    /** ImageProxy (YUV) -> upright ARGB bitmap: crop to the ViewPort cropRect (the preview-visible region),
     *  then de-rotate by the frame's rotationDegrees. Null on failure. */
    private fun ImageProxy.toUprightBitmap(): Bitmap? = try {
        val full = toBitmap()
        val r: Rect = cropRect   // defaults to the full buffer when no ViewPort is applied
        val base = if (r.width() in 1..full.width && r.height() in 1..full.height &&
                       (r.width() < full.width || r.height() < full.height)) {
            val left = r.left.coerceIn(0, full.width - 1)
            val top = r.top.coerceIn(0, full.height - 1)
            val w = r.width().coerceIn(1, full.width - left)
            val h = r.height().coerceIn(1, full.height - top)
            Bitmap.createBitmap(full, left, top, w, h).also { if (it !== full) full.recycle() }
        } else full
        val rot = imageInfo.rotationDegrees
        if (rot == 0) base
        else {
            val m = Matrix().apply { postRotate(rot.toFloat()) }
            Bitmap.createBitmap(base, 0, 0, base.width, base.height, m, true).also { if (it !== base) base.recycle() }
        }
    } catch (_: Throwable) { null }

    /** Code mode: OCR the printed number, resolve, finalise. Blocking OCR is fine on the single exec
     *  thread (KEEP_ONLY_LATEST just drops the frames we skip). The slab probe runs on the same frame
     *  once a number is found, so a slabbed card scanned by its code still reports its grade. */
    private fun processCode(upright: Bitmap, forced: Boolean) {
        // The number is a small line. OCR of the whole frame misses it. Read the reticle strip first,
        // scaled up, then the full frame if the strip had no number.
        val strip = codeStripCrop(upright)
        val fromStrip = if (strip != null) runOcr(strip)?.let { numberFrom(it) } else null
        if (strip != null && strip !== upright) strip.recycle()
        val number = fromStrip ?: runOcr(upright)?.let { numberFrom(it) }
        if (number != null) identify(upright, number, false, SlabReader.probe(upright)) else upright.recycle()
    }

    /** Full mode recognition order (most reliable first):
     *  0) SLAB: if the frame shows a graded slab (a barcode/QR, or a grading company in the label band), read
     *     the card's number/name off the LABEL - printed, high contrast, and it names the card - rather than
     *     off the card through the plastic, which is what used to defeat graded cards. The slab (company,
     *     grade, cert) is carried through to whichever step identifies the card,
     *  1) OCR the printed card NUMBER (exact),
     *  2) OCR the printed card NAME and match the catalogue (the name is large + clear on a raw card, so
     *     this is far more reliable than image hashing; the popup's variant picker narrows the printing),
     *  3) perceptual-hash fallback for cards whose text is not legible (glare, a slab) - weak on real
     *     photos, so it only auto-accepts a strong match; a tap force-accepts the nearest. */
    private fun processFull(upright: Bitmap, forced: Boolean) {
        val slab = probeSlab(upright)
        if (slab != null) {
            val labelNum = numberFromLines(slab.labelLines) ?: store.resolveByName(slab.labelLines)?.number
            if (labelNum != null) { identify(upright, labelNum, false, slab); return }
        }
        val text = runOcr(upright)
        if (text != null) {
            val number = numberFrom(text)
            if (number != null) { identify(upright, number, false, slab); return }
            val nameCard = store.resolveByName(ocrLines(text))
            if (nameCard != null) { identify(upright, nameCard.number, false, slab); return }
        }
        if (handled || processing) { upright.recycle(); return }

        val now = SystemClock.elapsedRealtime()
        val due = forced || (now - lastFullMatch) >= FULL_MATCH_INTERVAL_MS
        if (!due || !CardImageMatcher.isReady) { upright.recycle(); return }
        lastFullMatch = now

        // Hash the card region in both orientations. Location cards are landscape, and a portrait-only
        // crop never lines up with them. A tap (forced) accepts the nearest reference at any distance.
        val match = matchCardImage(upright, forced)
        val card = match?.let { store.resolve(it.number) }
        if (card == null) {
            runOnUiThread { overlay.hide() }
            upright.recycle()
            return
        }
        val confidence = match.confidence
        if (!forced && confidence >= FULL_OVERLAY_CONFIDENCE) {
            runOnUiThread { if (!handled) overlay.show(card.name, card.number, null, currentReticle()) }
        }
        val clear = !match.ambiguous && confidence >= FULL_AUTOACCEPT_CONFIDENCE && match.distance <= AUTO_DISTANCE
        when {
            clear -> identify(upright, card.number, false, slab)
            forced -> identify(upright, card.number, true, slab)   // tap accepted the nearest (may be weak)
            else -> upright.recycle()
        }
    }

    /** Portrait crop and landscape crop. The closer hash wins. */
    private fun matchCardImage(upright: Bitmap, forced: Boolean): CardImageHit? {
        if (!CardImageMatcher.isReady) return null
        val maxDistance = if (forced) Int.MAX_VALUE else REJECT_DISTANCE
        var best: CardImageHit? = null
        for (landscape in booleanArrayOf(false, true)) {
            val crop = centerCardCrop(upright, landscape) ?: continue
            val hit = CardImageMatcher.match(crop, maxDistance)
            if (crop !== upright) crop.recycle()
            if (hit != null && (best == null || hit.distance < best.distance)) best = hit
        }
        return best
    }

    /** Slab probe (barcode/QR + label band OCR) on THIS frame. Never cached across frames: identify is
     *  one shot, so a stale result would either let a slab finish as raw (stale null) or hand the
     *  previous slab's cert to a different card (stale positive). Exec thread only. */
    private fun probeSlab(upright: Bitmap): SlabInfo? = SlabReader.probe(upright)

    /** First card number in a list of OCR lines (the slab label) that resolves to a catalogue card. */
    private fun numberFromLines(lines: List<String>): String? = firstCardNumber(lines)

    /** First printed number in these texts that resolves, English (E) numbers first across all of them, so
     *  a frame that shows both never reads as Japanese and English scans behave exactly as before. */
    private fun firstCardNumber(texts: List<String>): String? {
        val pieces = scanPieces(texts)
        for (t in pieces) { val num = extractCardNumber(t) ?: extractLooseCardNumber(t) ?: continue; readResolved(num)?.let { return it } }
        for (t in pieces) { val num = extractJapaneseCardNumber(t) ?: extractLooseJapaneseCardNumber(t) ?: continue; readResolved(num)?.let { return it } }
        return null
    }

    /** The printed number if it resolves, else the one lookalike repair that resolves to a single card. */
    private fun readResolved(raw: String): String? {
        scannedNumber(raw)?.let { return it }
        var hit: String? = null
        for (v in confusableVariants(raw)) {
            val got = scannedNumber(v) ?: continue
            if (hit == null) hit = got
            else if (hit != got) return null
        }
        return hit
    }

    /** The number handed to the web app for a scanned number, or null when it is not a card. A Japanese read
     *  goes back as printed, without its E (BP01-001), so SDScanAdd opens the Japanese printing. */
    private fun scannedNumber(raw: String): String? {
        val (card, japanese) = store.resolveScan(raw) ?: return null
        return if (japanese) card.number.removePrefix("E") else card.number
    }

    /** Centre crop of the (already ViewPort-cropped) upright frame to roughly the reticle: card aspect,
     *  ~86% of the frame width. Keeps mostly card and drops surrounding background so the perceptual hash
     *  lines up with the tight reference art. Always a new bitmap (never the input); null on failure. */
    private fun centerCardCrop(src: Bitmap, landscape: Boolean = false): Bitmap? = try {
        val aspect = if (landscape) 559f / 400f else 400f / 559f
        var cw = src.width * if (landscape) 0.92f else 0.86f
        var ch = cw / aspect
        val maxH = if (landscape) 0.55f else 0.96f
        if (ch > src.height * maxH) { ch = src.height * maxH; cw = ch * aspect }
        val w = cw.toInt().coerceIn(1, (src.width - 1).coerceAtLeast(1))
        val h = ch.toInt().coerceIn(1, src.height)
        if (w >= src.width || h >= src.height) return null
        val left = ((src.width - w) / 2).coerceIn(0, src.width - w)
        val top = ((src.height - h) / 2).coerceIn(0, src.height - h)
        Bitmap.createBitmap(src, left, top, w, h)
    } catch (_: Throwable) { null }

    /** The short number window, scaled up so the collector number fills the OCR image. */
    private fun codeStripCrop(src: Bitmap): Bitmap? = try {
        val rw = src.width * 0.82f
        val rh = rw * 0.26f
        val w = rw.toInt().coerceIn(1, (src.width - 1).coerceAtLeast(1))
        val h = rh.toInt().coerceIn(1, src.height)
        if (w >= src.width) return null
        val left = ((src.width - w) / 2).coerceIn(0, src.width - w)
        val top = ((src.height - h) / 2).coerceIn(0, (src.height - h).coerceAtLeast(0))
        val crop = Bitmap.createBitmap(src, left, top, w, h)
        if (w >= 1400) crop
        else Bitmap.createScaledBitmap(crop, w * 2, h * 2, true).also { if (it !== crop) crop.recycle() }
    } catch (_: Throwable) { null }

    /** Run ML Kit OCR once on an upright frame; null on failure. Blocking is fine on the single exec thread. */
    private fun runOcr(bmp: Bitmap): Text? = try {
        Tasks.await(recognizer.process(InputImage.fromBitmap(bmp, 0)))
    } catch (_: Throwable) { null }

    /** Flatten an OCR result to its recognised lines (name matching is done per line, not whole-frame). */
    private fun ocrLines(text: Text): List<String> {
        val out = ArrayList<String>()
        for (block in text.textBlocks) for (line in block.lines) out.add(line.text)
        return out
    }

    /** First printed card number in the OCR result that resolves to a catalogue card, else null. */
    private fun numberFrom(text: Text): String? = firstCardNumber(ocrLines(text))

    /** A card number was identified. Read the 2nd-edition "II" mark from the frame and attach the slab
     *  (if any) the caller probed on this frame (full mode probes up front, code mode once a number
     *  resolves), then return the whole outcome. Fires at most once. */
    private fun identify(bmp: Bitmap, number: String, lowConf: Boolean, slab: SlabInfo? = null) {
        if (handled || processing) { if (!bmp.isRecycled) bmp.recycle(); return }
        processing = true
        runOnUiThread { overlay.hide() }
        EditionDetector.detect(bmp) { e ->      // callback lands on the main thread
            if (!bmp.isRecycled) bmp.recycle()
            returnOutcome(number, e, slab, lowConf)
        }
    }

    private fun returnOutcome(number: String, edition: Int, slab: SlabInfo?, lowConf: Boolean) {
        if (handled) return
        handled = true
        val data = Intent()
            .putExtra("number", number)
            .putExtra("edition", edition)
            .putExtra("lowConf", lowConf)
            .putExtra("mode", mode)             // so a continuous run reopens in the mode this scan ended on
        if (slab != null) {
            val g = JSONObject().put("grader", slab.grader).put("grade", slab.grade).put("cert", slab.cert ?: "")
            data.putExtra("graded", g.toString())
        }
        setResult(RESULT_OK, data)
        finish()
    }

    override fun onDestroy() {
        super.onDestroy()
        exec.shutdown()
        try { recognizer.close() } catch (_: Exception) {}   // release ML Kit native OCR resources
    }
}

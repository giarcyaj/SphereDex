package app.spheredex

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.Base64
import android.view.ViewGroup
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import org.json.JSONArray
import org.json.JSONObject
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.RequiresApi
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.android.play.core.review.ReviewManagerFactory

/**
 * The app is the full SphereDex web tracker (bundled in assets) running full-screen in a WebView.
 * A JavaScript bridge lets the in-app "Scan" button launch the native camera and drop the
 * recognised card straight into the web app's collection.
 */
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView
    private var insetJs: String? = null
    private var pageLoaded = false

    // Renderer deaths inside a rolling minute. Rebuilding forever would be a loop, so past a few in a row
    // the process is handed back to the platform and the next launch starts clean. These have to outlive
    // the Activity, because recreate() is exactly what the counter is counting.
    companion object {
        private var goneCount = 0
        private var goneSince = 0L
    }
    private var pendingPushUrl: String? = null

    /** Scan results that came back while the page was loading (Android can close this screen behind the camera). */
    private val pendingScanJs = mutableListOf<String>()

    // Android 13+ notification permission. Result ignored: if declined, the user can still opt in
    // later from system settings, and the app works fully without it.
    private val notifPermLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { reportNotificationsAllowed() }

    /** Whether the phone lets SphereDex show notifications at all: the Android 13 permission, the app's own
     *  switch in system settings, and the one channel every alert uses. */
    private fun notificationsAllowed(): Boolean = try {
        val nm = NotificationManagerCompat.from(this)
        nm.areNotificationsEnabled() && (Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
            nm.getNotificationChannel(Push.CHANNEL_ID)?.importance != NotificationManager.IMPORTANCE_NONE)
    } catch (_: Exception) { true }

    /** Tell the page, so a switch that says on is not quietly blocked by the phone. Sent once the page has
     *  loaded and on every resume, because the person changes it in system settings, outside the app. */
    private fun reportNotificationsAllowed() {
        if (!pageLoaded) return
        web.evaluateJavascript("window.SDNotifPerm && window.SDNotifPerm(${notificationsAllowed()})", null)
    }

    /** Push the current safe-area insets into the web app as CSS variables (--sat/--sab/--sal/--sar). */
    private fun applyInsets() { insetJs?.let { js -> web.evaluateJavascript(js, null) } }

    private val scanLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
            // The on camera Code / Full card toggle sticks: tell the web app which mode the camera ended
            // on, so the next card in a continuous run opens in it (SDScanPrefs reads it back).
            res.data?.getStringExtra("mode")?.let { m ->
                // safeMode is one of two literals, not user data, so it needs no JSON quoting.
                val safeMode = if (m == "code") "code" else "full"
                runScanJs("window.SDScanMode && window.SDScanMode('$safeMode')")
            }
            val number = res.data?.getStringExtra("number")
            if (res.resultCode == RESULT_OK && !number.isNullOrEmpty()) {
                // Deliver the rich scan outcome to the web app's add dialog:
                // SDScanAdd(number, edition, graded{grader,grade,cert}|null, lowConfidence).
                // Every argument is serialized to a JSON literal, so whatever the scanner read off a
                // card stays data and can never be re-interpreted as JavaScript.
                val edition = res.data?.getIntExtra("edition", 1) ?: 1
                val graded = res.data?.getStringExtra("graded")     // JSON object string, or null for a raw card
                val lowConf = res.data?.getBooleanExtra("lowConf", false) ?: false
                val gradedArg = if (graded.isNullOrEmpty()) "null" else graded   // valid JSON object literal
                val args = JSONArray().put(number).put(edition)
                    .put(if (gradedArg == "null") JSONObject.NULL else JSONObject(gradedArg))
                    .put(lowConf)
                runScanJs("window.SDScanAdd && window.SDScanAdd.apply(null, ${args.toString()})")
            }
            // The camera is gone. A delivered card opens the check sheet; a cancel is the user leaving.
            // true/false are literals, so this needs no quoting. The page decides whether a review is due.
            val delivered = res.resultCode == RESULT_OK && !number.isNullOrEmpty()
            web.evaluateJavascript("window.SDScanClosed && window.SDScanClosed($delivered)", null)
        }

    private fun runScanJs(js: String) {
        if (pageLoaded) web.evaluateJavascript(js, null) else pendingScanJs += js
    }

    // Export "Save as" state (window.AndroidFiles.save). The text stays in this field, never in an Intent
    // extra (Binder transactions cap out around 1MB); saveBusy rejects a save while another is in progress.
    private val saveLock = Any()
    @Volatile private var saveBusy = false
    @Volatile private var pendingSaveText: String? = null
    @Volatile private var pendingSaveMime = "text/plain"
    private val mimeRe = Regex("^[a-z0-9.+-]+/[a-z0-9.+-]+$")
    private val acceptRe = Regex("^([a-z0-9.+-]+|\\*)/([a-z0-9.+-]+|\\*)$")

    /** System "Save as" picker. The MIME is applied per launch (the constructor type is only a default). */
    private val saveLauncher =
        registerForActivityResult(object : ActivityResultContracts.CreateDocument("text/plain") {
            override fun createIntent(context: Context, input: String): Intent =
                super.createIntent(context, input).addCategory(Intent.CATEGORY_OPENABLE).setType(pendingSaveMime)
        }) { uri -> onSaveTarget(uri) }

    // Pending <input type="file"> callback (UI thread only). Must be resolved exactly once.
    private var fileCallback: ValueCallback<Array<Uri>>? = null

    /** System document picker behind the web app's file inputs (collection import). */
    private val openDocLauncher =
        registerForActivityResult(object : ActivityResultContracts.OpenDocument() {
            override fun createIntent(context: Context, input: Array<String>): Intent =
                super.createIntent(context, input).addCategory(Intent.CATEGORY_OPENABLE)
        }) { uri -> deliverChosen(if (uri != null) arrayOf(uri) else null) }

    /**
     * Where the camera writes, while a capture is in flight. onShowFileChooser used to send EVERY file
     * input to the document picker, so an input carrying capture="environment" opened a file browser and
     * the camera never ran: the photo scan's "Take photo" button could not take a photo on Android, only
     * pick one already on the device. iOS honours capture by itself.
     */
    private var pendingCapture: Uri? = null

    private val takePhotoLauncher =
        registerForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
            val shot = pendingCapture
            pendingCapture = null
            deliverChosen(if (ok && shot != null) arrayOf(shot) else null)
        }

    // The live scanner declares CAMERA, so Android also requires the grant for TakePicture.
    // RequestPermission returns an existing grant without prompting again.
    private val photoPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            // A recreated activity has no file input waiting for the old permission result.
            if (fileCallback == null) return@registerForActivityResult
            val shot = if (granted) newCaptureUri() else null
            if (shot != null) {
                pendingCapture = shot
                try {
                    takePhotoLauncher.launch(shot)
                    return@registerForActivityResult
                } catch (_: Exception) { pendingCapture = null }
            }
            // Permission denied, no usable camera app or no writable capture target.
            openPicker(arrayOf("image/*"))
        }

    private fun openPicker(types: Array<String>) {
        try { openDocLauncher.launch(types) }
        catch (_: Exception) { deliverChosen(null) }
    }

    /** A content:// uri the camera app may write to, or null when that is not possible. */
    private fun newCaptureUri(): Uri? = try {
        val dir = java.io.File(cacheDir, "capture").apply { mkdirs() }
        dir.listFiles()?.forEach { runCatching { it.delete() } }   // one shot at a time, never hoard photos
        val file = java.io.File(dir, "scan-" + SystemClock.uptimeMillis() + ".jpg")
        androidx.core.content.FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
    } catch (_: Exception) { null }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        web = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#0b0e15"))
            with(settings) {
                javaScriptEnabled = true
                domStorageEnabled = true
                // No allowFileAccess: the only file URL the app loads is the bundled asset above, which
                // works without it, and a blanket file grant is wider than the app needs.
                useWideViewPort = true
                loadWithOverviewMode = true
                builtInZoomControls = false
                setSupportZoom(false)
                mediaPlaybackRequiresUserGesture = false
                cacheMode = WebSettings.LOAD_DEFAULT
                setSupportMultipleWindows(true)   // so target="_blank" links reach onCreateWindow (below)
                javaScriptCanOpenWindowsAutomatically = true   // let SDOpenPush's window.open (no user gesture on a notification tap) reach onCreateWindow
            }
            overScrollMode = WebView.OVER_SCROLL_NEVER
            // Keep the app inside the WebView, but open real web links (eBay, Buy Me a Coffee) in the browser.
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                    val u = req.url
                    val s = u.scheme
                    // Open web links (eBay, Buy Me a Coffee) and mailto/tel (Contact page) outside the WebView.
                    if (s == "http" || s == "https" || s == "mailto" || s == "tel") {
                        try { startActivity(Intent(Intent.ACTION_VIEW, u)) } catch (_: Exception) {}
                        return true
                    }
                    return false
                }
                // The WebView renderer runs in its own process and the system kills it under memory
                // pressure. Returning false (the default) takes the WHOLE APP down with it. But a WebView
                // whose renderer has gone is DEAD: loading a url into it does nothing, so "just reload"
                // leaves a permanently blank screen, which is worse than the crash it replaced. The only
                // supported recovery is to remove it from the view tree, destroy it, and build a new one,
                // which recreate() does by rerunning onCreate. The collection is in localStorage, which
                // outlives the renderer, so nothing is lost but the scroll position.
                // A real page crash (didCrash) is not a memory kill, and rebuilding into the same crash is
                // a loop, so those are handed back to the platform, which is the pre-existing behaviour.
                @RequiresApi(Build.VERSION_CODES.O)
                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                    if (detail.didCrash()) return false
                    val now = SystemClock.elapsedRealtime()
                    if (now - goneSince > 60_000L) { goneSince = now; goneCount = 0 }
                    if (++goneCount > 3) return false        // rebuilding is not working: let the process go
                    pageLoaded = false
                    (view.parent as? ViewGroup)?.removeView(view)
                    view.destroy()
                    recreate()                               // onCreate builds a fresh WebView and rewires every bridge
                    return true
                }
                // Re-apply insets once the page's DOM exists (the listener may fire before load).
                override fun onPageFinished(view: WebView, url: String) {
                    applyInsets()
                    pageLoaded = true
                    applyPendingPushUrl()   // a notification tapped before the page loaded
                    pendingScanJs.forEach { web.evaluateJavascript(it, null) }
                    pendingScanJs.clear()
                    reportNotificationsAllowed()
                }
            }
            // Make window.prompt/confirm/alert work (WebView blocks them by default),
            // so "New collection", rename, and delete confirmations pop up natively.
            webChromeClient = object : WebChromeClient() {
                override fun onJsAlert(v: WebView?, url: String?, msg: String?, r: JsResult): Boolean {
                    AlertDialog.Builder(this@MainActivity).setMessage(msg)
                        .setPositiveButton("OK") { _, _ -> r.confirm() }
                        .setOnCancelListener { r.cancel() }.show()
                    return true
                }
                override fun onJsConfirm(v: WebView?, url: String?, msg: String?, r: JsResult): Boolean {
                    AlertDialog.Builder(this@MainActivity).setMessage(msg)
                        .setPositiveButton("OK") { _, _ -> r.confirm() }
                        .setNegativeButton("Cancel") { _, _ -> r.cancel() }
                        .setOnCancelListener { r.cancel() }.show()
                    return true
                }
                override fun onJsPrompt(v: WebView?, url: String?, msg: String?, def: String?, r: JsPromptResult): Boolean {
                    val input = EditText(this@MainActivity).apply { setText(def ?: "") }
                    AlertDialog.Builder(this@MainActivity).setMessage(msg).setView(input)
                        .setPositiveButton("OK") { _, _ -> r.confirm(input.text.toString()) }
                        .setNegativeButton("Cancel") { _, _ -> r.cancel() }
                        .setOnCancelListener { r.cancel() }.show()
                    return true
                }
                // A target="_blank" / window.open link: capture its URL with a throwaway WebView and hand it
                // to the system browser, so external links (eBay, Amazon, shops) never open a dead in-app popup.
                override fun onCreateWindow(v: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: android.os.Message): Boolean {
                    val tmp = WebView(v.context)
                    tmp.webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(w: WebView, r2: WebResourceRequest): Boolean {
                            try { startActivity(Intent(Intent.ACTION_VIEW, r2.url)) } catch (_: Exception) {}
                            w.post { w.destroy() }   // defer teardown off this WebView's own callback stack
                            return true
                        }
                    }
                    (resultMsg.obj as WebView.WebViewTransport).webView = tmp
                    resultMsg.sendToTarget()
                    return true
                }
                override fun onShowFileChooser(v: WebView?, callback: ValueCallback<Array<Uri>>?, params: WebChromeClient.FileChooserParams?): Boolean {
                    // Keep the active callback paired with its permission, camera or picker result.
                    if (callback == null || fileCallback != null) return false
                    fileCallback = callback
                    if (params?.isCaptureEnabled == true) {
                        try { photoPermissionLauncher.launch(Manifest.permission.CAMERA) }
                        catch (_: Exception) { openPicker(arrayOf("image/*")) }
                    } else {
                        openPicker(chooserMimes(params?.acceptTypes))
                    }
                    return true
                }
            }
            addJavascriptInterface(WebBridge(), "AndroidScan")
            addJavascriptInterface(IconBridge(), "AndroidIcon")
            addJavascriptInterface(PushBridge(), "AndroidPush")
            addJavascriptInterface(FileBridge(), "AndroidFiles")
            addJavascriptInterface(AssetBridge(), "AndroidAssets")
            addJavascriptInterface(ReviewBridge(), "AndroidReview")
            loadUrl("file:///android_asset/spheredex.html")
        }
        setContentView(web)

        // Edge-to-edge (mandatory on Android 15 / API 35): draw the themed web background behind the
        // system bars, and feed the real safe-area insets to the web app so no content is cut off.
        androidx.core.view.WindowCompat.setDecorFitsSystemWindows(window, false)
        androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(web) { _, insets ->
            val bars = insets.getInsets(
                androidx.core.view.WindowInsetsCompat.Type.systemBars() or
                    androidx.core.view.WindowInsetsCompat.Type.displayCutout()
            )
            // Keyboard (IME) inset: report its height to the web app as --kb (CSS px). The web layer uses
            // it to lift the detail sheet and page content above the keyboard. We deliberately do NOT pad
            // the WebView here: padding does not shrink position:fixed overlays (which is where Notes lives),
            // so it left the field hidden. An explicit --kb the CSS can react to is reliable on both themes.
            val ime = insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.ime()).bottom
            if (web.paddingBottom != 0) web.setPadding(0, 0, 0, 0)
            val d = resources.displayMetrics.density
            // Insets arrive before the page has a document element; applyInsets runs again once it loads.
            insetJs = "(function(){var e=document.documentElement;if(!e)return;var r=e.style;" +
                "r.setProperty('--sat','${bars.top / d}px');" +
                "r.setProperty('--sab','${bars.bottom / d}px');" +
                "r.setProperty('--sal','${bars.left / d}px');" +
                "r.setProperty('--sar','${bars.right / d}px');" +
                "r.setProperty('--kb','${ime / d}px');})();"
            applyInsets()
            insets
        }
        androidx.core.view.ViewCompat.requestApplyInsets(web)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                // The page owns "back", exactly as the on-screen Back button does: it closes whatever is open
                // (menu, dialog, card sheet, scanner) and then steps back through the pages it opened, answering
                // 1 when it handled the press. The WebView's own history only gets a turn when the page has
                // nothing left (older bundles without the hook included), and then the system takes over and the
                // app closes - the same outcome as the browser's back button on the last page.
                web.evaluateJavascript(
                    "(typeof window.SDHardwareBack==='function' && window.SDHardwareBack()) || 0"
                ) { result ->
                    if (result?.trim() == "1") return@evaluateJavascript
                    if (web.canGoBack()) web.goBack()
                    else {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            }
        })

        // Warm up on-device full-card recognition: first launch after an install or update reads the bundled
        // card images in assets/img and builds their perceptual-hash table in the background (cached thereafter),
        // so "Full card" mode is ready to match by the time the user opens the scanner.
        CardImageMatcher.prepare(this)

        // Push notifications. All inert until app/google-services.json is added: the channel/permission
        // are harmless without it, and fetchAndRegister no-ops while Firebase has no default app.
        Push.ensureChannel(this)
        askNotificationPermission()
        // Through the resume throttle, not straight to fetchAndRegister: onResume runs right after this on
        // every cold start, and with the throttle still at 0 it posted the same registration a second time.
        Push.refreshOnResume(this)
        handleDeepLink(intent)   // launched by tapping a notification (cold start)
    }

    override fun onDestroy() {
        deliverChosen(null)
        super.onDestroy()
    }

    override fun onResume() {
        super.onResume()
        // Say again which market and which products this device wants alerts for. The send that goes out
        // when a switch is flipped is best effort, so one made with no signal leaves the server acting on
        // the old answer; this is the way back. Throttled inside Push to once every 15 minutes.
        Push.refreshOnResume(this)
        reportNotificationsAllowed()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)        // keep getIntent() in sync
        handleDeepLink(intent)   // notification tapped while the app was already running
    }

    /** Ask for POST_NOTIFICATIONS on Android 13+. On older versions it is granted at install. */
    private fun askNotificationPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED
        ) {
            notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    /** A tapped notification may carry a "url" extra (a route into the web app). Defer until loaded. */
    private fun handleDeepLink(intent: Intent?) {
        intent?.getStringExtra("url")?.takeIf { it.isNotBlank() }?.let {
            pendingPushUrl = it
            applyPendingPushUrl()
        }
    }

    private fun applyPendingPushUrl() {
        if (!pageLoaded) return
        val u = pendingPushUrl ?: return
        pendingPushUrl = null
        web.evaluateJavascript(
            "window.SDOpenPush && window.SDOpenPush(${JSONObject.quote(u)})", null
        )
    }

    private fun launchScanner(collection: String, mode: String, showToggle: Boolean) {
        scanLauncher.launch(
            Intent(this, ScannerActivity::class.java)
                .putExtra("collection", collection)
                .putExtra("mode", mode)
                .putExtra("toggle", showToggle)
        )
    }

    /** Resolve the pending file chooser exactly once: the field is cleared first, since a second
     *  onReceiveValue on the same callback throws. */
    private fun deliverChosen(uris: Array<Uri>?) {
        val cb = fileCallback ?: return
        fileCallback = null
        try { cb.onReceiveValue(uris) } catch (_: Exception) {}
    }

    /** Map an input's accept list to a lenient MIME array for OpenDocument (any type when nothing usable). */
    private fun chooserMimes(accept: Array<String>?): Array<String> {
        val out = LinkedHashSet<String>()
        accept?.flatMap { it.split(',') }?.map { it.trim().lowercase() }?.filter { it.isNotEmpty() }?.forEach { t ->
            when (t) {
                ".json", "application/json" -> out.addAll(listOf("application/json", "text/json", "text/plain"))
                ".csv", "text/csv" -> out.addAll(listOf("text/csv", "text/comma-separated-values", "application/csv",
                    "application/vnd.ms-excel", "text/plain"))
                ".txt", "text/plain" -> out.add("text/plain")
                else -> if (acceptRe.matches(t)) out.add(t)
            }
        }
        if (out.isEmpty()) return arrayOf("*/*")
        // text/* and octet-stream are here for the collection import, where a .csv or .json often arrives
        // with the wrong type. A photo input must not pull them in, or the picker lists text files.
        if (out.none { it.startsWith("image/") }) {
            out.add("text/*")
            out.add("application/octet-stream")
        }
        return out.toTypedArray()
    }

    private fun clearSave() {
        synchronized(saveLock) { pendingSaveText = null; pendingSaveMime = "text/plain"; saveBusy = false }
    }

    /** Report an export's outcome to the web app (UI thread). Only true fires its success callback. */
    private fun fileDone(ok: Boolean) {
        web.evaluateJavascript("window.SDFileDone && window.SDFileDone($ok)", null)
    }

    /** "Save as" result: write the pending text as UTF-8 to the chosen document off the UI thread. */
    private fun onSaveTarget(uri: Uri?) {
        val text = pendingSaveText
        if (uri == null) { clearSave(); fileDone(false); return }
        if (text == null) {
            // Process was killed while the picker was open: remove the empty document the picker just
            // created. Only a zero byte file is deleted, so an existing file picked to overwrite is kept.
            clearSave()
            Thread {
                try {
                    val size = contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.SIZE), null, null, null)
                        ?.use { c -> if (c.moveToFirst() && !c.isNull(0)) c.getLong(0) else null }
                    if (size == 0L) android.provider.DocumentsContract.deleteDocument(contentResolver, uri)
                } catch (_: Exception) {}
            }.start()
            fileDone(false); return
        }
        Thread {
            val ok = try {
                val bytes = text.toByteArray(Charsets.UTF_8)
                // "wt" truncates; plain "w" does not on API 29+, which would leave old bytes after a shorter export.
                val os = (try { contentResolver.openOutputStream(uri, "wt") }
                    catch (_: IllegalArgumentException) { null }
                    catch (_: UnsupportedOperationException) { null }
                    catch (_: java.io.FileNotFoundException) { null })
                    ?: contentResolver.openOutputStream(uri, "w")
                os?.use { it.write(bytes); true } ?: false
            } catch (_: Throwable) { false }
            clearSave()
            runOnUiThread { fileDone(ok) }
        }.start()
    }

    // The keys match the Sphere rewards in the bundled app. "default" restores Classic.
    private val iconAliases = linkedMapOf(
        "default" to "AliasDefault",
        "pal" to "AliasPal",
        "mega" to "AliasMega",
        "giga" to "AliasGiga",
        "hyper" to "AliasHyper",
        "ultra" to "AliasUltra",
        "legendary" to "AliasLegendary",
        "aurora" to "AliasAurora",
        "sunset" to "AliasSunset",
        "twilight" to "AliasTwilight",
        "rose" to "AliasRose",
    )

    /** Enable the chosen sphere's launcher alias and disable the others. The launcher may briefly
     *  relaunch the app when the home-screen icon changes — that's normal Android behaviour. */
    private fun applyIcon(key: String) {
        val chosen = iconAliases.getValue(key)
        val pm = packageManager
        val flags = PackageManager.DONT_KILL_APP
        val changes = iconAliases.values.mapNotNull { alias ->
            val component = ComponentName(packageName, "$packageName.$alias")
            val enabled = when (pm.getComponentEnabledSetting(component)) {
                PackageManager.COMPONENT_ENABLED_STATE_DEFAULT -> alias == "AliasDefault"
                PackageManager.COMPONENT_ENABLED_STATE_ENABLED -> true
                else -> false
            }
            if (enabled == (alias == chosen)) return@mapNotNull null
            component to if (alias == chosen) PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                         else PackageManager.COMPONENT_ENABLED_STATE_DISABLED
        }
        if (changes.isEmpty()) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pm.setComponentEnabledSettings(changes.map { (component, state) ->
                PackageManager.ComponentEnabledSetting(component, state, flags)
            })
        } else {
            // On older phones enable the new alias before disabling the old one, even if interrupted.
            for ((component, state) in changes.sortedBy { it.second != PackageManager.COMPONENT_ENABLED_STATE_ENABLED }) {
                pm.setComponentEnabledSetting(component, state, flags)
            }
        }
    }

    /** Exposed to the web app as window.AndroidIcon */
    inner class IconBridge {
        // Appearance updates run on startup and theme changes. They never change launcher aliases.
        @Suppress("DEPRECATION")
        @JavascriptInterface
        fun setAppearance(hex: String, mode: String) {
            if (!hex.matches(Regex("#[0-9a-fA-F]{6}"))) return
            val colour = Color.parseColor(hex)
            runOnUiThread {
                web.setBackgroundColor(colour)
                val light = when (mode) {
                    "light" -> true
                    "dark" -> false
                    else -> Color.red(colour) + Color.green(colour) + Color.blue(colour) > 3 * 128
                }
                val bars = androidx.core.view.WindowCompat.getInsetsController(window, web)
                bars.isAppearanceLightStatusBars = light
                bars.isAppearanceLightNavigationBars = light
                if (Build.VERSION.SDK_INT < 35) {
                    window.statusBarColor = colour
                    window.navigationBarColor = colour
                }
            }
        }

        @JavascriptInterface
        fun setIcon(key: String) {
            if (key !in iconAliases) return
            runOnUiThread {
                val applied = runCatching { applyIcon(key) }.isSuccess
                web.evaluateJavascript("window.SDIconChanged && window.SDIconChanged('$key', $applied)", null)
            }
        }
    }

    /** Exposed to the web app as window.AndroidPush. The Settings UI calls setPrefs() with a JSON
     *  object of category toggles; we persist it and re-register the token so the backend honours it.
     *  getPrefs() lets the web read the device's stored prefs to seed the toggles. */
    inner class PushBridge {
        @JavascriptInterface
        fun setPrefs(json: String) {
            try { Push.applyPrefs(this@MainActivity, json) } catch (_: Exception) {}
        }
        @JavascriptInterface
        fun getPrefs(): String = try { Push.currentPrefs(this@MainActivity) } catch (_: Exception) { "" }
    }

    /** Exposed to the web app as window.AndroidFiles. save() opens the system "Save as" picker for an
     *  export (CSV/JSON); the outcome arrives via window.SDFileDone(true|false). Returns false when a
     *  save is already in progress. */
    inner class FileBridge {
        @JavascriptInterface
        fun save(name: String?, mime: String?, text: String?): Boolean {
            val type = mime?.trim()?.lowercase()?.takeIf { mimeRe.matches(it) } ?: "text/plain"
            val title = name?.replace('/', '_')?.replace('\\', '_')?.trim()?.takeIf { it.isNotEmpty() } ?: "spheredex.txt"
            synchronized(saveLock) {
                if (saveBusy) return false
                saveBusy = true
                pendingSaveText = text ?: ""
                pendingSaveMime = type
            }
            runOnUiThread {
                try { saveLauncher.launch(title) }
                catch (_: ActivityNotFoundException) { clearSave(); fileDone(false) }
                catch (_: Exception) { clearSave(); fileDone(false) }
            }
            return true
        }
    }

    // Photo scan reads pixels from bundled card art. A file:// image taints the canvas, so the
    // page asks for the bytes and decodes a blob. Only img/<file> inside this app's assets:
    // no other path, and not a general file or network read.
    private fun bundledImageAsset(path: String?): String? {
        val clean = path?.trim() ?: return null
        if (!clean.startsWith("img/")) return null
        val file = clean.substring(4)
        if (file.isEmpty() || file.contains('/') || file.contains('\\') || file.contains("..")) return null
        if (!Regex("^[A-Za-z0-9._-]+$").matches(file)) return null
        val ext = file.substringAfterLast('.', "").lowercase()
        if (ext != "jpg" && ext != "jpeg" && ext != "png" && ext != "webp" && ext != "gif") return null
        return "img/$file"
    }

    /** Exposed to the web app as window.AndroidAssets. read() returns base64, or "" if refused. */
    inner class AssetBridge {
        @JavascriptInterface
        fun read(path: String?): String {
            val rel = bundledImageAsset(path) ?: return ""
            return try {
                assets.open(rel).use { input ->
                    val bytes = input.readBytes()
                    if (bytes.size > 2 * 1024 * 1024) "" else Base64.encodeToString(bytes, Base64.NO_WRAP)
                }
            } catch (_: Exception) {
                ""
            }
        }
    }

    // One Play review flow at a time. The web layer also throttles; this only stops a double tap
    // from stacking two dialogs if both calls land before the first sheet closes.
    private var reviewBusy = false

    /** Play's in-app review sheet. Failure is silent: the API often declines to show anything,
     *  and a missing Play Store is not an error the page can usefully report. */
    private fun launchInAppReview() {
        if (reviewBusy || isFinishing || isDestroyed) return
        reviewBusy = true
        val manager = ReviewManagerFactory.create(this)
        manager.requestReviewFlow().addOnCompleteListener { task ->
            if (isFinishing || isDestroyed || !task.isSuccessful) {
                reviewBusy = false
                return@addOnCompleteListener
            }
            val info = task.result
            if (info == null) {
                reviewBusy = false
                return@addOnCompleteListener
            }
            try {
                manager.launchReviewFlow(this, info).addOnCompleteListener { reviewBusy = false }
            } catch (_: Exception) {
                reviewBusy = false
            }
        }
    }

    /** The Settings row. The market intent is pinned to the Play Store. Another app can claim
     *  market:// when Play is missing, and startActivity would then succeed without opening this
     *  listing. That device gets the https page instead. This is not the in-app review API: a
     *  button has to open a page, not maybe show a dialog. */
    private fun openPlayListing() {
        val id = packageName
        val market = Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$id"))
            .setPackage("com.android.vending")
        val webListing = Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=$id"))
        try {
            startActivity(market)
        } catch (_: ActivityNotFoundException) {
            try { startActivity(webListing) } catch (_: Exception) {}
        } catch (_: Exception) {
            try { startActivity(webListing) } catch (_: Exception) {}
        }
    }

    /** Exposed to the web app as window.AndroidReview. requestReview() is the store sheet.
     *  openListing() is the Settings row. Both no-op from the page's point of view if Play declines. */
    inner class ReviewBridge {
        @JavascriptInterface
        fun requestReview() {
            runOnUiThread { try { launchInAppReview() } catch (_: Exception) {} }
        }
        @JavascriptInterface
        fun openListing() {
            runOnUiThread { try { openPlayListing() } catch (_: Exception) {} }
        }
    }

    /** Exposed to the web app as window.AndroidScan */
    inner class WebBridge {
        @JavascriptInterface
        fun scan() {
            runOnUiThread {
                // Read the scan prefs (default recognizer mode + whether to show the on-camera toggle),
                // then which collection a scan targets, then open the camera. Sensible defaults if either
                // bridge value is missing. evaluateJavascript returns a JSON-encoded string, so a JS string
                // arrives wrapped in quotes with inner quotes escaped: unwrap before parsing.
                web.evaluateJavascript("(window.SDScanPrefs && window.SDScanPrefs()) || ''") { rawPrefs ->
                    var mode = "full"
                    var showToggle = true
                    try {
                        val json = rawPrefs?.trim()?.removeSurrounding("\"")?.replace("\\\"", "\"")
                        if (!json.isNullOrEmpty() && json != "null") {
                            val obj = org.json.JSONObject(json)
                            mode = if (obj.optString("mode", "full") == "code") "code" else "full"
                            showToggle = obj.optBoolean("toggle", true)
                        }
                    } catch (_: Exception) {}
                    web.evaluateJavascript("(window.SDActiveCollection && window.SDActiveCollection()) || ''") { raw ->
                        val name = raw?.trim()?.removeSurrounding("\"")?.replace("\\\"", "\"")
                            ?.takeIf { it.isNotEmpty() && it != "null" } ?: ""
                        runOnUiThread { launchScanner(name, mode, showToggle) }
                    }
                }
            }
        }
    }
}

package app.spheredex

import android.content.Context
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.snapshots.SnapshotStateMap
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

// ---- Models ----

data class Card(
    val number: String, val name: String, val kind: String, val sub: String,
    val rare: String, val color: String, val type: String, val aptitude: String,
    val cost: String, val power: String, val attack: String, val set: String, val image: String
) {
    val elements: List<String> get() = if (type.isEmpty()) emptyList() else type.split("|")
    val base: String get() = number.replace(Regex("(OSR|SSP|TSR|TSP|SP|SR)$"), "")
    val isChase: Boolean get() = rare !in setOf("C", "U", "R", "RR", "TD", "PR")
}

data class SetInfo(val key: String, val name: String)

data class GradedSlab(var grader: String = "PSA", var grade: String = "10", var value: Double = 0.0)

data class OwnEntry(
    var qty: Int = 0, var wish: Boolean = false, var condition: String = "Near Mint",
    var notes: String = "", var marketValue: Double = 0.0, var graded: MutableList<GradedSlab> = mutableListOf()
) {
    val owned: Boolean get() = qty > 0 || graded.isNotEmpty()
    val totalValue: Double get() = qty * marketValue + graded.sumOf { it.value }
}

val CURRENCIES = listOf(
    Triple("USD", "$", 2), Triple("EUR", "€", 2), Triple("GBP", "£", 2),
    Triple("JPY", "¥", 0), Triple("CAD", "CA$", 2), Triple("AUD", "A$", 2)
)

// ---- Store (single instance held by the Activity) ----

class BinderStore(private val context: Context) {
    val sets: List<SetInfo>
    val cards: List<Card>
    private val byNumber: Map<String, Card>
    private val byNormalized: Map<String, Card>          // key without hyphen/spaces, for OCR matching
    val own: SnapshotStateMap<String, OwnEntry> = mutableStateMapOf()
    val currencyCode = mutableStateOf("USD")
    val revision = mutableStateOf(0)                 // bump to trigger recomposition on nested edits

    private val ownFile = File(context.filesDir, "paldeck_binder.json")

    init {
        val root = JSONObject(context.assets.open("paldeck_cards.json").bufferedReader().use { it.readText() })
        sets = root.getJSONArray("sets").let { a -> List(a.length()) { i -> a.getJSONObject(i).let { SetInfo(it.getString("key"), it.getString("name")) } } }
        cards = root.getJSONArray("cards").let { a ->
            List(a.length()) { i ->
                val o = a.getJSONObject(i)
                Card(o.getString("number"), o.getString("name"), o.getString("kind"), o.getString("sub"),
                    o.getString("rare"), o.getString("color"), o.getString("type"), o.getString("aptitude"),
                    o.getString("cost"), o.getString("power"), o.getString("attack"), o.getString("set"), o.getString("image"))
            }
        }
        byNumber = cards.associateBy { it.number }
        byNormalized = cards.associateBy { normalizeNum(it.number) }
        currencyCode.value = context.getSharedPreferences("paldeck", 0).getString("currency", "USD") ?: "USD"
        load()
    }

    fun card(number: String): Card? = byNumber[number]

    private fun normalizeNum(s: String) = s.uppercase().replace(Regex("[^A-Z0-9]"), "")

    /** Match an OCR-read number to a card, tolerating a missing/misread hyphen and stray trailing letters. */
    fun resolve(scanned: String): Card? {
        val s = normalizeNum(scanned)
        byNormalized[s]?.let { return it }
        // Fall back to the most specific stored number that this scan begins with.
        return byNormalized.entries
            .filter { s.startsWith(it.key) }
            .maxByOrNull { it.key.length }
            ?.value
    }

    /** resolve() for a printed number that may come off a Japanese card, which drops the leading E
     *  (BP01-001 for EBP01-001). The number as read is tried first; one with no leading E that does not
     *  resolve is tried with an E added. An E number is never reinterpreted. The flag is true when the E
     *  had to be added, i.e. the scan came off a Japanese print. Mirrors iOS CardResolver.resolveScan. */
    fun resolveScan(scanned: String): Pair<Card, Boolean>? {
        resolve(scanned)?.let { return it to false }
        val s = normalizeNum(scanned)
        if (s.isEmpty() || s.startsWith("E")) return null
        return resolve("E$s")?.let { it to true }
    }
    // ---- name matching (full-card scan) ----
    // The printed card NAME is large and clear even when the collector number is too small to OCR, so
    // matching the recognised text against card names is far more reliable than perceptual image hashing.

    private fun nameTokens(name: String): List<String> =
        name.uppercase().split(Regex("[^A-Z0-9]+")).filter { it.length >= 4 }

    private fun nameKey(name: String) = normalizeText(name).trim().replace(Regex(" +"), " ")

    /** Whole word only. "MOON" must not match inside "MOONLIGHT" or "LOUPMOON". */
    private fun hasWord(cand: String, token: String): Boolean {
        val padded = " $cand "
        return padded.contains(" $token ")
    }

    // How many base printings share a printed name. "Soul" is dozens of cards. A name match cannot
    // pick one of them.
    private val nameKeyCount: Map<String, Int> by lazy {
        val counts = HashMap<String, Int>()
        val seen = HashSet<String>()
        for (c in cards) {
            if (!seen.add(c.base)) continue
            val key = nameKey(c.name)
            if (key.isEmpty()) continue
            counts[key] = (counts[key] ?: 0) + 1
        }
        counts
    }

    // Distinctive name tokens -> one representative card per base printing (variants share a name; the
    // scan popup's variant picker then narrows to the exact printing).
    private val nameIndex: List<Pair<List<String>, Card>> by lazy {
        val seen = HashSet<String>()
        cards.mapNotNull { c ->
            if (!seen.add(c.base)) return@mapNotNull null
            val toks = nameTokens(c.name)
            if (toks.isEmpty()) null else toks to c
        }
    }

    /** Best card whose printed NAME overlaps one recognised line (or two adjacent lines, for a name that
     *  wraps); null when the match is weak. Matching per line, not across the whole frame, keeps a card's
     *  ability or flavour text from clustering another card's name tokens into a false match. Mirrors iOS
     *  CardResolver.resolveByName. */
    fun resolveByName(lines: List<String>): Card? {
        if (lines.isEmpty()) return null
        // Candidate haystacks: each line, plus each adjacent pair (a long name may wrap to a second line).
        val candidates = ArrayList<String>(lines.size * 2)
        for (i in lines.indices) {
            candidates.add(normalizeText(lines[i]))
            if (i + 1 < lines.size) candidates.add(normalizeText(lines[i] + " " + lines[i + 1]))
        }
        var best: Card? = null
        var bestHits = 0
        var bestScore = 0.0
        var bestTok = 0
        for ((toks, card) in nameIndex) {
            // Most of this card's tokens found within a SINGLE candidate (line/pair), not scattered.
            var hits = 0
            for (cand in candidates) {
                var h = 0
                for (t in toks) if (hasWord(cand, t)) h++
                if (h > hits) hits = h
            }
            if (hits == 0) continue
            val score = hits.toDouble() / toks.size
            if (hits > bestHits || (hits == bestHits && score > bestScore)) {
                bestHits = hits; bestScore = score; best = card; bestTok = toks.size
            }
        }
        if (best == null) return null
        // Several different cards share this printed name (Soul, a promo and its set card). Do not
        // guess one. The number read and the image match can still tell them apart.
        if ((nameKeyCount[nameKey(best.name)] ?: 0) > 1) return null
        return when {
            bestHits >= 2 && bestScore >= 0.5 -> best   // two or more distinctive words, half the name
            bestHits >= 1 && bestTok == 1 -> best        // a single-word name matched in full
            else -> null
        }
    }

    private fun normalizeText(s: String) = s.uppercase().replace(Regex("[^A-Z0-9]+"), " ")

    fun entry(number: String): OwnEntry = own[number] ?: OwnEntry()

    fun setEntry(number: String, e: OwnEntry) {
        if (!e.owned && !e.wish && e.notes.isEmpty() && e.marketValue == 0.0) own.remove(number) else own[number] = e
        revision.value++; save()
    }
    fun collect(number: String) {
        val e = entry(number).copy(); e.qty = maxOf(1, e.qty + 1); own[number] = e; revision.value++; save()
    }
    fun setCurrency(code: String) {
        currencyCode.value = code
        context.getSharedPreferences("paldeck", 0).edit().putString("currency", code).apply()
    }

    // stats
    fun ownedPrintings() = cards.count { entry(it.number).owned }
    fun masterOwned() = cards.filter { entry(it.number).owned }.map { it.base }.toSet().size
    fun masterTotal() = cards.map { it.base }.toSet().size
    fun chaseOwned() = cards.count { it.isChase && entry(it.number).owned }
    fun chaseTotal() = cards.count { it.isChase }
    fun binderValue() = own.values.sumOf { it.totalValue }

    fun format(v: Double): String {
        val cur = CURRENCIES.firstOrNull { it.first == currencyCode.value } ?: CURRENCIES[0]
        return cur.second + "%,.${cur.third}f".format(v)
    }

    // ---- persistence (compact JSON) ----
    private fun save() {
        val root = JSONObject()
        own.forEach { (num, e) ->
            val o = JSONObject()
                .put("qty", e.qty).put("wish", e.wish).put("condition", e.condition)
                .put("notes", e.notes).put("marketValue", e.marketValue)
            val g = JSONArray()
            e.graded.forEach { g.put(JSONObject().put("grader", it.grader).put("grade", it.grade).put("value", it.value)) }
            o.put("graded", g); root.put(num, o)
        }
        ownFile.writeText(root.toString())
    }
    private fun load() {
        if (!ownFile.exists()) return
        val root = JSONObject(ownFile.readText())
        root.keys().forEach { num ->
            val o = root.getJSONObject(num)
            val g = o.optJSONArray("graded") ?: JSONArray()
            val slabs = MutableList(g.length()) { i ->
                g.getJSONObject(i).let { GradedSlab(it.getString("grader"), it.getString("grade"), it.getDouble("value")) }
            }
            own[num] = OwnEntry(o.getInt("qty"), o.optBoolean("wish"), o.optString("condition", "Near Mint"),
                o.optString("notes", ""), o.optDouble("marketValue", 0.0), slabs)
        }
    }
}

// palette (hex ints matching the web tracker)
val COLOR_HEX = mapOf(
    "Red" to 0xFFd84a3d, "Blue" to 0xFF3f8fd6, "Green" to 0xFF57a64c,
    "Purple" to 0xFF8a5fd0, "Colorless" to 0xFFb0a892
)

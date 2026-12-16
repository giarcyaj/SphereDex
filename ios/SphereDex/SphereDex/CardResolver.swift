import Foundation

/// Loads the bundled card catalog and matches an OCR-read number to a real card,
/// tolerating a missing/misread hyphen and stray trailing characters.
/// Mirrors the Android BinderStore.resolve so both platforms scan identically.
final class CardResolver {

    /// normalized (letters+digits only, uppercased) -> canonical card number
    private var byNormalized: [String: String] = [:]
    /// canonical card number -> display name (for the live AR overlay)
    private var nameByNumber: [String: String] = [:]
    /// (distinctive name tokens, representative number, normalized printed name) per base printing
    private var nameIndex: [(tokens: [String], number: String, nameKey: String)] = []
    /// How many base printings share a printed name. More than one means a name match must not pick.
    private var nameKeyCount: [String: Int] = [:]

    init() {
        guard let url = Bundle.main.url(forResource: "paldeck_cards", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let cards = root["cards"] as? [[String: Any]] else {
            return
        }
        var seenBases = Set<String>()
        for card in cards {
            guard let number = card["number"] as? String else { continue }
            byNormalized[normalize(number)] = number
            let name = card["name"] as? String
            nameByNumber[number] = name
            // One representative card per base printing (variants share a name); the scan popup's
            // variant picker then narrows RR/OSR/SSP.
            if let name = name {
                let base = baseNumber(number)
                if !seenBases.contains(base) {
                    seenBases.insert(base)
                    let key = nameKey(name)
                    if !key.isEmpty { nameKeyCount[key, default: 0] += 1 }
                    let toks = nameTokens(name)
                    if !toks.isEmpty { nameIndex.append((toks, number, key)) }
                }
            }
        }
    }

    /// Display name for a canonical card number (English), for the AR translation overlay.
    func name(for number: String) -> String? { nameByNumber[number] }

    /// Best card whose printed NAME overlaps one recognised line (or two adjacent lines, for a name that
    /// wraps); nil when the match is weak. Matching per line, not across the whole frame, keeps a card's
    /// ability or flavour text from clustering another card's name tokens into a false match. The printed
    /// name is large and clear even when the collector number is too small to OCR, so this beats image
    /// feature-prints. Mirrors Android BinderStore.resolveByName.
    func resolveByName(_ lines: [String]) -> String? {
        if lines.isEmpty { return nil }
        // Candidate haystacks: each line, plus each adjacent pair (a long name may wrap to a second line).
        var candidates: [String] = []
        candidates.reserveCapacity(lines.count * 2)
        for i in lines.indices {
            candidates.append(normalizeText(lines[i]))
            if i + 1 < lines.count { candidates.append(normalizeText(lines[i] + " " + lines[i + 1])) }
        }
        var bestNumber: String?
        var bestKey = ""
        var bestHits = 0
        var bestScore = 0.0
        var bestTokCount = 0
        for entry in nameIndex {
            // Most of this card's tokens found within a SINGLE candidate (line/pair), not scattered.
            // Whole words only, so MOON does not match inside MOONLIGHT.
            var hits = 0
            for cand in candidates {
                var h = 0
                for t in entry.tokens where hasWord(cand, t) { h += 1 }
                if h > hits { hits = h }
            }
            if hits == 0 { continue }
            let score = Double(hits) / Double(entry.tokens.count)
            if hits > bestHits || (hits == bestHits && score > bestScore) {
                bestHits = hits; bestScore = score; bestNumber = entry.number
                bestKey = entry.nameKey; bestTokCount = entry.tokens.count
            }
        }
        guard let number = bestNumber else { return nil }
        // Several different cards share this printed name. Do not guess one.
        if (nameKeyCount[bestKey] ?? 0) > 1 { return nil }
        if bestHits >= 2 && bestScore >= 0.5 { return number }   // two or more distinctive words, half the name
        if bestHits >= 1 && bestTokCount == 1 { return number }   // a single-word name matched in full
        return nil
    }

    /// Whole word only. The candidate is already space separated.
    private func hasWord(_ cand: String, _ token: String) -> Bool {
        return (" " + cand + " ").contains(" " + token + " ")
    }

    private func nameKey(_ name: String) -> String {
        let parts = normalizeText(name).split(separator: " ").map(String.init)
        return parts.joined(separator: " ")
    }

    private func normalize(_ s: String) -> String {
        String(s.uppercased().filter { $0.isLetter || $0.isNumber })
    }

    private func normalizeText(_ s: String) -> String {
        String(s.uppercased().map { ($0.isLetter || $0.isNumber) ? $0 : " " })
    }

    /// Distinctive name words (uppercased, length >= 4), split on any non-alphanumeric.
    private func nameTokens(_ name: String) -> [String] {
        name.uppercased()
            .split(whereSeparator: { !($0.isLetter || $0.isNumber) })
            .map(String.init)
            .filter { $0.count >= 4 }
    }

    /// Strip a trailing rarity suffix so variants collapse to one base (mirrors Android Card.base).
    private func baseNumber(_ number: String) -> String {
        let up = number.uppercased()
        for s in ["OSR", "SSP", "TSR", "TSP", "SP", "SR"] where up.hasSuffix(s) {
            return String(number.dropLast(s.count))
        }
        return number
    }

    /// Exact normalized match, else the most specific stored number that this scan begins with.
    func resolve(_ scanned: String) -> String? {
        let s = normalize(scanned)
        if s.isEmpty { return nil }
        if let hit = byNormalized[s] { return hit }
        var best: (key: String, value: String)?
        for (key, value) in byNormalized where !key.isEmpty && s.hasPrefix(key) {
            if best == nil || key.count > best!.key.count { best = (key, value) }
        }
        return best?.value
    }

    /// resolve() for a printed number that may come off a Japanese card, which drops the leading E
    /// (BP01-001 for EBP01-001). The number as read is tried first; one with no leading E that does not
    /// resolve is tried with an E added. An E number is never reinterpreted. `japanese` is true when the E
    /// had to be added, i.e. the scan came off a Japanese print. Mirrors Android BinderStore.resolveScan.
    func resolveScan(_ scanned: String) -> (number: String, japanese: Bool)? {
        if let hit = resolve(scanned) { return (hit, false) }
        let s = normalize(scanned)
        if s.isEmpty || s.hasPrefix("E") { return nil }
        if let hit = resolve("E" + s) { return (hit, true) }
        return nil
    }
}

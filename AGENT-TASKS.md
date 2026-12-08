# SphereDex agent task list

Generated 2026-12-08 from a full pre release check of SphereDex 2.4.11 at commit `6ac0b26`. 46 agents across seven lanes (test suites, ES5 and old WebViews, native iOS, native Android, the live backend, the newest code, catalogue data, public site). Every finding was confirmed by a separate adversarial verifier. 11 further candidates were refuted and are not listed. Findings 6 (iPad scanner orientation) and 18 (unchecked live commit) are already handled and have been removed.

## Rules you must follow

1. `src/paldeck.html` is the ONLY file you edit for app changes. Then run `python tools/rebuild.py` and commit the source AND all four regenerated bundles together. CI fails the push on drift. Never hand edit `docs/app/index.html`, `docs/app/sw.js`, `app/src/main/assets/spheredex.html` or `ios/SphereDex/SphereDex/Resources/spheredex.html`.
2. No hyphens or dashes in any user facing copy.
3. Every `gap:` on a flex container needs a matching `.no-flexgap` margin fallback. That is a standing project rule and is itself finding 4.
4. Run Python suites with `PYTHONIOENCODING=utf-8` on Windows or three tests fail spuriously.
5. Never commit `.github/workflows/sieve-refresh.yml`.
6. One finding per branch and PR so each can be reviewed and reverted alone.

## Section A: self contained, take these unattended (18)

### 1. src/card-text-ja.json and the shipped CARD_TEXT_JA table are stale, so ESOUL-018 has no Japanese text in the 2.4.11 build

- **Severity:** high  **Lane:** suites
- **Where:** `src/card-text-ja.json`

**What is wrong**

`python tools/bake_card_text_ja.py --check` exits 1 and reports the committed file stale. Its report resolves 468 of 472 printings and names the only four that genuinely have no Japanese print: ESOUL-004, ESOUL-009, ESOUL-010 and ESOUL-017. ESOUL-018 is deliberately NOT in that list, meaning the official source does carry Japanese text for it and a re-bake would write it.

But the committed file holds 277 entries and ESOUL-018 is absent from all of them. The staleness is not confined to that JSON: tools/bake_card_text_ja.py's embed() injects a minified runtime copy into src/paldeck.html as `var CARD_TEXT_JA`, so the omission has propagated into what actually ships. I confirmed it in the built Android payload: 277 entries, ESOUL-018 missing.

The damage is bounded because the lookup degrades gracefully rather than crashing. applyCardLang() falls back to the English name and English rules when jaFor(id) returns nothing, and the comment there anticipates it ("A card with no Japanese print, and there is one, keeps its English name rather than showing a blank"). So this is wrong data, not a crash. The reason it slipped through is that no workflow runs this tool: grepping .github/workflows for bake_card_text_ja returns nothing, so its exit 1 is invisible to CI.

**How it shows up**

A Japanese-reading collector sets card language to Japanese in Settings and opens the Soul promos. Every other Soul card shows its printed Japanese name and effect from CARD_TEXT_JA, but ESOUL-018 has no entry, so applyCardLang() falls back and that one card renders with its English name and English rules text in the middle of a Japanese list. The official source does have the Japanese for it; the app simply shipped a table baked before the card was added. ESOUL-004/009/010/017 look the same but are legitimate (no Japanese print exists), so the user cannot tell the real gap from the expected ones.

**Evidence**

```
$ python tools/bake_card_text_ja.py --check ; echo RC=$?
fetched 476 Japanese records
resolved 468 of 472 printings
  with Japanese rules text   : 429
  mapped by number, no stats : 12 (Soul cards)
  re solved against the number: 26 (the promo series runs out of step)
  printed words learned        : 12 (colour, element and aptitude, derived not hand written)
  no Japanese print exists    : 4 (ESOUL-004, ESOUL-009, ESOUL-010, ESOUL-017)

C:\...\android\src\card-text-ja.json is stale, re run without --check
RC=1

Committed src/card-text-ja.json (277 entries):
  ESOUL-001 PRESENT / ESOUL-011 PRESENT
  ESOUL-004 MISSING / ESOUL-009 MISSING / ESOUL-010 MISSING / ESOUL-017 MISSING / ESOUL-018 MISSING

Embedded runtime table in src/paldeck.html:
  CARD_TEXT_JA entries: 277 ... ESOUL-018 MISSING

Shipped app/src/main/assets/spheredex.html:
  shipped entries: 277  ESOUL-018: MISSING

$ grep -rn "bake_card_text_ja" .github/workflows/
(no output - the check runs in no workflow)

Fallback, src/paldeck.html:4228-4232
      c.name = (row && row.n) ? row.n : (c.nameEn || c.name);
      if(typeof c.rulesEn === "string"){
        c.rules = (row && row.t) ? row.t : c.rulesEn;
```

**Verifier correction, read this, it changed the scope**

The staleness is real but the reporter picked the single least damaging card in it and understated the scope by a factor of ~195.

ACTUAL SCOPE (my own measurement, not the reporter's): the committed src/card-text-ja.json holds 277 entries; the catalogue the tool reads (app/src/main/assets/paldeck_cards.json) holds 472 printings. 195 printings have no Japanese entry at all, and a re-bake would add 191 of them (180 with real Japanese rules text) plus change 2 existing ones:
  missing by set = {EBP02: 164, EPR: 16, ESS01: 10, ESOUL: 5}
That is the ENTIRE Legends Awaken set (EBP02, 164 printings, the newest and most-promoted set, shipped 2026-10-26), all of Sleeve & Card Set Vol. 1 (ESS01), and 16 of the 2026 promos. ESOUL-018 is 1 of 191.

ESOUL-018 IS THE WEAKEST EXAMPLE, and the reporter's failure scenario for it is wrong on both halves:
- Its English catalogue name is the placeholder string "Soul" (src/paldeck.html:3962 `["ESOUL-018","Soul","Soul","","PR",...]`), and the Japanese a re-bake would write is `{"name":"ソウル","sourceNumber":"SOUL-018"}` — the same word in two scripts, with NO rules text.
- It has no English rules either: the embedded English CARD_TEXT has 202 entries and no ESOUL-018, so attachCardText (src/paldeck.html:5849) sets rulesKnown=false and rulesBlock (5936) returns "" — no rules text renders in either language. So "English rules text in the middle of a Japanese list" does not happen for this card.

The symptom the reporter described does happen, but for a different 17 printings: EPR-021 through EPR-029 (plus their S variants) and ESOUL-004 have English rules present (rulesKnown true) and no Japanese entry, so in Japanese mode they show English name ...

---

### 3. CATALOGUE_VERSION was not bumped when four new cards were baked in, so the catalogue delivery channel cannot ship them to anyone on 2.4.10

- **Severity:** medium  **Lane:** suites
- **Where:** `src/paldeck.html:4272`

**What is wrong**

Commit 1e0222e (merge of cursor/esoul-soul-promos, PR #111) added ESOUL-009, ESOUL-010, ESOUL-017 and ESOUL-018 to the baked card table, but left `var CATALOGUE_VERSION = 7` untouched. On main's first-parent line that merge lands AFTER the 2.4.10 what's-new commits (54a055a, 792296d), so 2.4.10 shipped carrying catalogue version 7 WITHOUT those four cards, and 2.4.11 carries version 7 WITH them. The same number now means two different card sets.

That breaks the delivery channel in both directions at once. The client refuses any payload that is not strictly newer (src/paldeck.html:4290, `if((+pay.version||0) <= CATALOGUE_VERSION) return 0;`), and the publish workflow refuses to publish any number other than the baked one (.github/workflows/publish-cards.yml:55-57). So the only publishable version is 7, and every install already on 7 rejects 7.

This is a documented invariant of the file, not my inference. The comment block directly above the constant says "Bump when new cards are baked into a build" and then spells out this exact trap three times ("5 rather than 4 on purpose", "6 rather than 5 on purpose", "7 rather than 6 on purpose"), each time because a payload republished at the same number left old installs stranded on a partial set. Every previous card-adding commit bumped it: 0377289 -> 7, d486715 -> 6, 2462bf5 -> 5, 78fec7e earlier. This merge is the first that did not.

Making it worse, the publish workflow's own safety net cannot see the problem. Its verification step probes `have=$((version - 1))`, i.e. have=6, which the server does answer with rows, so the step passes and the run reports success while the actual audience on version 7 is served nothing. Nothing guards the constant either: `grep -rln CATALOGUE_VERSION tools/test_*.cjs tools/test_*.py` returns nothing.

**How it shows up**

A collector is on SphereDex 2.4.10 (catalogue version 7 baked, ESOUL-009/010/017/018 not in it). Craig runs the Publish cards workflow to push the four new Soul promos out without waiting for the store update. The version gate at publish-cards.yml:55 allows only 7, because that is what src/paldeck.html still bakes. The payload goes live as version 7. On next launch the 2.4.10 app sends have=7; the server has 7, so it reports up to date, and even if it returned the rows the client would discard them at src/paldeck.html:4290 because 7 <= 7. The four Soul promos never reach that user through the channel built for exactly this, their Soul set stays four cards short with no error shown, and the workflow run goes green because its only verification probes have=6 instead of have=7.

**Evidence**

```
$ git log --oneline -G "CATALOGUE_VERSION = [0-9]" b97931c..HEAD -- src/paldeck.html
(no output - never bumped in the range)

$ git show b97931c:src/paldeck.html | grep -oE "var CATALOGUE_VERSION = [0-9]+"
var CATALOGUE_VERSION = 7
$ git show HEAD:src/paldeck.html | grep -oE "var CATALOGUE_VERSION = [0-9]+"
var CATALOGUE_VERSION = 7

Per-commit APP_VERSION / CATALOGUE_VERSION / card presence:
  b97931c  APP_VERSION = "2.4.10"  var CATALOGUE_VERSION = 7  ESOUL-009_present=0
  8bd4a85  APP_VERSION = "2.4.10"  var CATALOGUE_VERSION = 7  ESOUL-009_present=0
  3da16fe  APP_VERSION = "2.4.11"  var CATALOGUE_VERSION = 7  ESOUL-009_present=2

$ git log --first-parent --oneline b97931c..HEAD   (excerpt, newest first)
  1e0222e Merge pull request #111 from giarcyaj/cursor/esoul-soul-promos-5ce5
  792296d Merge pull request #116 from giarcyaj/cursor/roadmap-2-4-10-aac4
  54a055a Merge pull request #115 from giarcyaj/cursor/whats-new-2-4-10-aac4

src/paldeck.html:4290
    if((+pay.version||0) <= CATALOGUE_VERSION) return 0;      // this build already has these cards baked in

.github/workflows/publish-cards.yml:55-57
    baked=$(grep -oE 'var CATALOGUE_VERSION = [0-9]+' src/paldeck.html | grep -oE '[0-9]+')
    [ "$baked" = "${{ inputs.version }}" ] || {
      echo "::error::The app bakes $baked. Publishing a different number would either hide the cards from old builds or hand them to builds that already have them."

$ grep -rln "CATALOGUE_VERSION" tools/test_*.cjs tools/test_*.py
(no output - no suite guards it)
```

**Verifier correction, read this, it changed the scope**

The mechanism is real and I confirmed it against the live backend, which the reporter did not do. The published payload at version 7 genuinely lacks the four cards: `curl ".../api/catalogue?have=6"` returns `{"version":7,...}` with 468 rows and ESOUL-009/010/017/018 all absent (ESOUL-011 and EPR-029 are present), while `python tools/catalogue.py --all --version 7` over HEAD's table builds 472 rows with all four present. `curl ".../api/catalogue?have=7"` returns `{"version":7,"uptodate":true}`, so the server half of the gate is proven, not inferred, and the client half at src/paldeck.html:4290 is reached on a live path (fetchCatalogue is called at src/paldeck.html:19469 on boot and 19453 on wake). All three generated bundles bake 7 and contain the cards (docs/app/index.html, app/src/main/assets/spheredex.html, ios/.../spheredex.html).

Two corrections to the reporter. First, severity is medium, not high. Both stores are already on 2.4.11 (`/api/version?p=ios` and `p=android` both return "app":"2.4.11","released":"2.4.11"), so every user who updates gets the four cards baked in; the stranded audience is only installs still on 2.4.8 to 2.4.10 plus older installs that already fetched the 468-row version-7 payload. Nothing is corrupted and 2.4.11 is not unshippable, so this is not a blocker. Second, "cannot ship them to anyone" is slightly overstated: a hand POST to the backend admin catalogue route stamped 8 would be accepted by every install on 7, and the proper fix is a one-line bump to 8 in the next build, after which a published 8 payload reaches everyone including those now on 7. The reporter's precedent argument does hold up: 78fec7e bumped 3 to 4, d486715 5 to 6 and 0377289 6 to 7 ...

---

### 4. 97 flex rules use gap with no .no-flexgap fallback, breaking the documented project rule; 15 measured cases collapse to zero or negative spacing

- **Severity:** medium  **Lane:** es5
- **Where:** `src/paldeck.html:1119`

**What is wrong**

AGENTS.md line 108 states the rule: "Old Android WebViews: flex `gap` can collapse. Keep the `.no-flexgap` margin fallback working." The probe at line 3882 tags `<html class="no-flexgap">` when flex gap is unsupported, and the stylesheet carries 341 `.no-flexgap` rules covering 340 selectors. There is no catch-all rule — coverage is strictly per selector.

My audit of the stylesheet found 314 rules declaring a non-zero gap. Separating flex from grid (grid gap shipped in Chromium 57 and needs no fallback; flex gap is Chromium 84), 97 flex rules across 85 unique selectors declare a gap with no matching `.no-flexgap` fallback.

I then measured which of those actually degrade, rather than reporting all 97 as broken. Forcing every page visible and setting `gap:0` on the flagged selectors, 22 were measurable in the app's default state and 15 of those collapse to 0px or negative spacing — elements touching or overlapping, exactly the symptom the rule describes. The other 7 are unaffected because they space children with `justify-content:space-between` or auto margins, so their missing fallback is harmless.

The worst are on the Home carousel, which is on screen at startup for every user: `.featdots` goes from 5px to -1px (the carousel dots overlap), and `.featbody`, `.featmove`, `.featmovelist` and `.featpaircard` all collapse to 0 or -3px. `.missingtabs`, `.setrow` (Settings), `.deckhead`, `.missactions`, `.treleasetop` and `.treleaseactions` are also confirmed.

I am anchoring this on `.featdots` (line 1119) as the clearest confirmed case. The 21 commits in b97931c..HEAD added no `gap` declaration and removed no `.no-flexgap` rule, so this release did not change the situation.

Coverage gap to be explicit about: 63 of the 85 flagged selectors sit on pages or in states I could not render (empty collection, scan review, match, decks), so they are unverified in either direction.

**How it shows up**

A user on an Android WebView below Chromium 84 opens the app. The probe correctly tags `<html>` with `no-flexgap`, but because `.featdots` has no fallback rule the carousel dots at the bottom of the Home card lose their 6px separation and overlap by 1px, rendering as a single smudged bar instead of five distinct dots. In the same session the Home carousel's badge and mover rows lose all separation (0 and -3px), the Missing page tab row runs together, and each Settings row loses the 12px gap between its label and its control.

**Evidence**

```
Audit of the stylesheet:
  no-flexgap rules in stylesheet: 341
  selectors covered by a no-flexgap rule: 340
  rules that declare a non-zero gap: 314
  FLEX containers with non-zero gap and NO .no-flexgap fallback: 97

Runtime measurement on the live Android bundle, all pages forced visible, `gap:0` applied to the flagged selectors (nowH/oldH = min horizontal space between consecutive children before/after, in px):

  measured: 22, degradedCount: 15
  .featdots            nowH 5  -> oldH -1
  .featmovelist        nowV 0  -> oldV -3
  .featmove            nowH 5  -> oldH 0
  .featbody            nowV 6  -> oldV 0
  .featpaircard        nowV 5  -> oldV 0
  .missingtabs         nowH 7  -> oldH 0
  .missactions         nowH 6  -> oldH 0
  .treleasetop         nowH 8  -> oldH 0
  .treleaseactions     nowH 7  -> oldH 0
  .promo-release-art   nowH 4  -> oldH 0
  .dgform              nowH 8  -> oldH 0
  .setrow              nowV 12 -> oldV 0
  .deckhead            nowV 14 -> oldV 0
  .acctset             nowV 9  -> oldV 0
  .missingrow          nowH 11 -> oldH 0
  unaffected (space-between / auto margins): #foot, .acctsetrow, .homecard,
    .missingherohead, .ordrow, .palbar, .srcchain

No catch-all exists:
$ grep -o "\.no-flexgap[^{]*{[^}]*}" src/paldeck.html | grep -E "no-flexgap\s*\*|no-flexgap\s*>\s*\*\s*{"
(no output)

The flagged rule at line 1119:
  .featdots { display:flex; ... gap:6px; ... }
```

**Verifier correction, read this, it changed the scope**

The defect is real as described, but three things should be corrected or added.

(a) Scope is narrower than implied: iOS is entirely exempt. `ios/SphereDex/project.yml` line 7 sets `deploymentTarget: iOS: "15.0"`, and WebKit shipped flex gap in Safari 14.1, so the probe can never tag `no-flexgap` on iOS. This is old Android System WebView (Chromium <84) plus old browsers hitting the web app at spheredex.app/app/ — not "every user on a WebView below 84" across both stores.

(b) The most important finding the reporter missed is WHY this drifted, and it makes the finding more actionable than the finding itself. The project's recorded verification method is structurally blind to exactly these selectors. flexgap-fallback.md says to test by forcing `document.documentElement.className='no-flexgap'` on modern Chromium, and records "Verified Aug 2026: every view + card grid + detail modal + bell popup = 0 overlaps across 1000+ containers in forced mode". That check only works for a selector that HAS a `.no-flexgap <sel>{gap:0}` rule to neutralise native gap. For an uncovered selector, modern Chromium still honours `gap`, so forcing the class changes nothing and the check passes. I demonstrated this directly: my first harness run reported `.featdots(h)=5.0` both before and after setting `className='no-flexgap'`. Detecting these 94 selectors requires additionally forcing `gap:0`, which is what my second harness did. The maintenance rule has no enforcement and the documented test cannot catch a violation of it.

(c) One detail sharpened: `.setrow` degrades specifically through the phone media query at line 1467, `@media (max-width:560px){ .setrow { flex-direction:column; ...

---

### 5. Modal backdrop background has no fallback, so the dim behind every dialog disappears on WebViews below Chromium 111

- **Severity:** medium  **Lane:** es5
- **Where:** `src/paldeck.html:476`

**What is wrong**

`.scrim` sets its backdrop with `background:color-mix(in srgb,#0a0f14 64%,transparent)` and no preceding solid-colour declaration to fall back to. `color-mix()` is Chromium 111, so an older WebView treats the value as invalid and drops the whole `background` declaration, leaving the backdrop fully transparent (computed `rgba(0, 0, 0, 0)`). The `backdrop-filter:blur(4px)` on the same line is Chromium 76, so on anything below that the blur goes too, and nothing visually separates the sheet from the page behind it.

The stylesheet uses `color-mix()` 197 times. I checked the dangerous pattern specifically — a fixed light text colour sitting on a background that vanishes — and found only `.homescan` (837) and `.scanbtn` (1392), both of which are dead CSS: the class names appear nowhere in the markup or JS, only in the stylesheet, so neither is a real defect. Every other use I inspected is a `border-color`, `box-shadow` or tint that degrades gracefully to no tint. The project already knows the guard is needed: lines 2462 and 2506 wrap the scan popup's colour-mix tints in `@supports (color: color-mix(in srgb, red, blue))`, but the scrim and the other ~195 uses are unguarded.

Kept at low because the dialog itself stays readable on its own opaque panel; it is the separation from the page behind that is lost. Pre-existing, untouched by this release.

**How it shows up**

A user on an Android WebView below Chromium 111 taps a card. The sheet opens but the 64%-opaque dark backdrop never paints, so the grid behind stays at full brightness with no dim and no blur. On the onboarding and prompt dialogs, which use the same pattern, the dialog appears to float over a fully live page, and the tap-outside-to-close area gives no visual cue that it is a modal.

**Evidence**

```
The rule (src/paldeck.html:476):

  .scrim { position:fixed; inset:0; background:color-mix(in srgb,#0a0f14 64%,transparent); backdrop-filter:blur(4px);
    display:none; place-items:center; z-index:72;

Measured on the live Android bundle with #scrim opened, dropping the color-mix background as an old WebView would:
  modern:                bg "color(srgb 0.0392157 0.0588235 0.0784314 / 0.64)"
  oldWebViewSimulation:  bg "rgba(0, 0, 0, 0)"

Scale, and the two places the guard was applied:
$ grep -o "color-mix(" src/paldeck.html | wc -l
197
$ grep -o "@supports[^{]*" src/paldeck.html
  @supports not (background-image:repeating-conic-gradient(...))
  @supports block below
  @supports (color: color-mix(in srgb, red, blue))
  @supports (color: color-mix(in srgb, red, blue))

The two light-text-on-vanishing-background hits are dead CSS:
$ grep -o "homescan\|scanbtn" docs/app/index.html | sort | uniq -c
      1 homescan
      2 scanbtn
(all three occurrences are the CSS rules themselves; neither class is ever emitted)
```

**Verifier correction, read this, it changed the scope**

The defect is real but the reporter's mechanism is wrong in a way that matters, and its stated mitigation is false.

WHAT IS ACTUALLY BROKEN. It is not only the backdrop. `.modal` on the very next line (<local path> also carries color-mix with no fallback:

  .modal { background:linear-gradient(180deg, color-mix(in srgb,var(--gold) 7%, transparent), transparent 20%), var(--surface);
    border:1.5px solid color-mix(in srgb,var(--gold) 24%, var(--line-strong)); ...

Both the panel's background and its border drop. Because those values contain var(), they are parse-time valid and only fail at computed-value time, which per spec resolves to unset/initial, so there is no recovery. My browser measurement (below) shows `.modal` computing to background-color rgba(0,0,0,0), background-image none, border 0px none. Nothing inside `.modal` supplies an opaque fill either (.mmain is padding only; .mclosewrap's background is another color-mix gradient that drops the same way). So the reporter's reason for "low" — "the dialog itself stays readable on its own opaque panel" — does not hold. The card detail sheet's name, prices and Save/Wishlist buttons paint directly onto the live card grid with no panel and no border. That is the app's single most-used dialog: #scrim is opened from four call sites (src/paldeck.html:7076, 9601, 9653 and the sealed path).

WHAT IS NOT BROKEN. The reporter's claim that "the onboarding and prompt dialogs use the same pattern" is wrong. `.askscrim` (line 2329) uses a plain `background:rgba(6,8,13,.72)` and `.askbox` (line 2335) a plain `var(--surface)`; both measure correctly under the ...

---

### 7. "Take photo" in the multi-card photo scan silently opens the file browser instead of the camera when CAMERA permission has not been granted

- **Severity:** medium  **Lane:** native-android
- **Where:** `app/src/main/java/app/spheredex/MainActivity.kt:266`

**What is wrong**

The manifest declares android.permission.CAMERA (AndroidManifest.xml:4). Android documents that for apps targeting M+ that declare CAMERA, launching MediaStore.ACTION_IMAGE_CAPTURE without that permission granted throws SecurityException. ActivityResultContracts.TakePicture builds exactly that intent, and MainActivity launches it with no checkSelfPermission(CAMERA) and no permission request:

  266  if (params?.isCaptureEnabled == true) {
  267      val shot = newCaptureUri()
  268      if (shot != null) {
  269          pendingCapture = shot
  270          try { takePhotoLauncher.launch(shot); return true }
  271          catch (_: Exception) { pendingCapture = null }
  272      }
  273  }
  274  try { openDocLauncher.launch(chooserMimes(params?.acceptTypes)) }

SecurityException is a RuntimeException, so `catch (_: Exception)` swallows it and execution falls through to line 274, the system document picker. chooserMimes(["image/*"]) returns ["image/*"], so the user gets an image file browser. CAMERA is requested in exactly one place in the whole app, ScannerActivity.kt:239-241, i.e. only when the live code/full-card scanner is opened. Nothing in MainActivity asks for it and nothing tells the user why the camera did not open. This is the same class of failure the comment at MainActivity.kt:135-139 says was already fixed once.

**How it shows up**

Fresh install on Android 13+. The user never opens the live scanner (or opens it once and taps Deny on the camera prompt, which ScannerActivity.kt:139 handles by showing a message and staying open). They then go to Quick Add -> photograph a binder page -> tap "Take photo". The WebView reports isCaptureEnabled=true, takePhotoLauncher.launch throws SecurityException because CAMERA is declared but not granted, the catch at line 271 swallows it, and the system image file browser opens instead of the camera. The user cannot take a photo at all from inside the app, is never prompted for camera access, and gets no error explaining why.

**Evidence**

```
$ grep -rn "Manifest.permission.CAMERA\|permission.CAMERA" app/src/main/java/
app/src/main/java/app/spheredex/ScannerActivity.kt:239:        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
app/src/main/java/app/spheredex/ScannerActivity.kt:241:        else permLauncher.launch(Manifest.permission.CAMERA)

$ awk 'NR<=8' app/src/main/AndroidManifest.xml
...
  4      <uses-permission android:name="android.permission.CAMERA" />

$ grep -n "multiScanCam" src/paldeck.html
3869:      <button type="button" class="ok" id="multiScanCamBtn">Take photo</button>
3872:    <input type="file" id="multiScanCam" accept="image/*" capture="environment" hidden>
17630:    bindFile("multiScanCamBtn", "multiScanCam");
```

**Verifier correction, read this, it changed the scope**

The mechanism and severity are right; two details need adjusting. (1) The reporter's line "The user cannot take a photo at all from inside the app" is overstated. The live code/full-card scanner still works, because src/paldeck.html:18270 routes qScanBtn to window.AndroidScan.scan() -> ScannerActivity, which does request CAMERA at ScannerActivity.kt:239-241. "Choose photo" (multiScanFileBtn) also still works. The accurate statement is narrower: inside the multi-card Photo scan dialog, "Take photo" silently opens an image document picker instead of the camera, with no prompt and no explanation, for any user who has not already granted CAMERA via the live scanner. (2) The reporter missed a likely aggravation. AOSP's checkStartAnyActivityPermission sends RESULT_CANCELED to the result record BEFORE it throws. If that result reaches takePhotoLauncher's callback, the callback calls deliverChosen(null), which clears fileCallback while openDocLauncher is still open; the photo the user then picks from the fallback picker would be dropped entirely rather than scanned. I could not confirm the delivery ordering, so this is a possible extra symptom, not an established one.

---

### 8. release.yml, the only thing that builds the signed .aab, runs no tests and no bundle-drift check, so it can produce a shippable artifact from a tree with stale generated bundles

- **Severity:** medium  **Lane:** native-android
- **Where:** `.github/workflows/release.yml:14`

**What is wrong**

release.yml is triggered by `workflow_dispatch` only (line 14) and is the only workflow that runs `bundleRelease`; there is no Play upload automation anywhere in .github/workflows. Its job has no `needs: tests` and none of the guards tests.yml provides: no conflict-marker grep, no `node --check docs/app/sw.js`, no suite runs, and crucially no `python tools/rebuild.py` + `git diff --exit-code` step over app/src/main/assets/spheredex.html. build-apk.yml, which only produces a throwaway debug APK, does gate on tests (lines 21-26: `tests: uses: ./.github/workflows/tests.yml`, `build: needs: tests`). So the disposable artifact is gated and the one that goes to Google Play is not. Because workflow_dispatch lets the operator pick any ref, the signed .aab can be built from a branch or commit that never passed the drift check.

**How it shows up**

Someone edits src/paldeck.html, commits without running tools/rebuild.py, and dispatches "Build Release AAB" on that branch (or on main before build-apk.yml has finished). Nothing fails. The .aab is signed and uploaded to Play carrying the previous app/src/main/assets/spheredex.html, so the store release ships the old web payload while the web app at spheredex.app/app/ shows the new one. That exact shape of failure has bitten this project before (the 2.4.3 carousel fix was committed but not deployed and went unnoticed for two days).

**Evidence**

```
$ awk 'NR>=10&&NR<=24' .github/workflows/release.yml
  14    workflow_dispatch:
  16  permissions:
  17    contents: read
  19  jobs:
  20    release:
  21      runs-on: ubuntu-latest
  22      steps:
  23        - name: Checkout

$ grep -n "needs:\|uses: ./.github" .github/workflows/release.yml   -> no matches
$ grep -n "needs:\|uses: ./.github" .github/workflows/build-apk.yml
  21    tests:
  22      uses: ./.github/workflows/tests.yml
  25    build:
  26      needs: tests

$ grep -rn -i "bundleRelease" .github/workflows/
.github/workflows/release.yml:99:            ./gradlew bundleRelease --stacktrace --no-daemon
.github/workflows/release.yml:101:            gradle bundleRelease --stacktrace --no-daemon

tests.yml final step (present only there):
  python tools/rebuild.py
  git diff --exit-code -- docs/app/index.html docs/app/sw.js app/src/main/assets/spheredex.html ios/.../spheredex.html
```

**Verifier correction, read this, it changed the scope**

The gap is real, but the reporter's framing overstates it in one respect: the released ref is not normally unchecked, it is only un-interlocked. tests.yml runs on `pull_request` and, via build-apk.yml's `tests:` gate, on every push to main, so the commit an operator usually dispatches from has in practice already been through the drift check. What is missing is a hard interlock, and there are two genuinely reachable windows rather than a blanket hole: (1) tests.yml has no push trigger of its own (tests.yml:43-46), so a push to any non-main branch with no open PR runs zero guards, and workflow_dispatch can target that branch; (2) on main the drift check is advisory and after the fact, since direct commits do land on main (41e9e0c, e68075d, b97931c, c5a8721 are all direct main commits) and the push-triggered run only turns red afterwards, so a release dispatched before or despite that red run is unchecked. The reporter's 2.4.3 analogy is also loose: that incident was an undeployed backend commit, not Android bundle drift. Severity medium is correct, not higher: the worst case needs operator error on top of the missing gate, and compensating controls exist (PR and push-to-main gates, a visible red run, and the documented human step at AGENTS.md:87 to run the suites plus rebuild.py before a release). No actual drift exists today, so this is a latent pipeline gap, not a live defect.

---

### 11. shared/paldeck_cards.json is four cards stale, so the documented release-step catalogue check exits 1

- **Severity:** low  **Lane:** suites
- **Where:** `tools/make_native_catalog.py:28`

**What is wrong**

`python tools/make_native_catalog.py --check` exits 1: one of its three targets needs regenerating. The two that ship are fine. Android (app/src/main/assets/paldeck_cards.json) and iOS (ios/SphereDex/SphereDex/Resources/paldeck_cards.json) are byte-identical at sha 6caa86f35950 with 472 cards, matching the 472 strict-parsed rows in src/paldeck.html. The third target, ../shared/paldeck_cards.json in the parent workspace repo, has 468 and is missing exactly the four cards added in this range: ESOUL-009, ESOUL-010, ESOUL-017, ESOUL-018.

User impact is nil today, which is why this is low and not higher. I searched for consumers across the whole workspace: Android reads the asset copy (app/src/main/java/app/spheredex/Store.kt:54, `context.assets.open("paldeck_cards.json")`), both test suites that load a catalogue read the asset copy (tools/test_card_language.cjs:20, tools/test_native_scan_numbers.cjs:18), and the only reference to the shared path outside the generator is a comment in ios/Paldeck/Model.swift:4. make_native_catalog.py's own docstring calls it "sibling of the repo, for reference". So nothing builds or runs from the stale file.

The cost is process, not runtime. The command the tool's docstring prescribes as the release step now exits 1 for a reason that does not matter, which is exactly how a genuine staleness later gets waved through, and no workflow runs it (grepping .github/workflows for make_native_catalog returns nothing) so this has been failing silently. The file also already shows as modified and uncommitted in the parent repo, so the next regeneration adds more noise to a diff nobody is watching.

**How it shows up**

Craig follows the release step written in tools/make_native_catalog.py's docstring and runs `python tools/make_native_catalog.py --check` after baking new cards. It exits 1 and prints 'stale native catalog'. The two catalogues that actually ship are correct, so the only honest reading of that failure is 'ignore it' - and once that command is known to cry wolf, a future run where the Android or iOS catalogue really has drifted from src/paldeck.html gets the same shrug. That is the drift the script exists to prevent: its own header records 35 promo cards once going invisible to the native scanners, so a Code-mode scan of EPR-002 did not resolve and Full-card mode fell back to the wrong printing.

**Evidence**

```
$ python tools/make_native_catalog.py --check > out 2>&1 ; echo REAL_RC=$?
REAL_RC=1
stale native catalog (1 of 3 targets need regenerating): ..\..\shared\paldeck_cards.json

Comparison of the three targets:
  android bytes=151636 sha=6caa86f35950 cards=472
  ios     bytes=151636 sha=6caa86f35950 cards=472
  shared  bytes=150556 sha=342032f8d42f cards=468
  in android not shared: 4 ['ESOUL-009', 'ESOUL-010', 'ESOUL-017', 'ESOUL-018']
  in shared not android: 0 []

$ grep -rn "make_native_catalog" .github/workflows/
(no output - runs in no workflow)

Consumers found (none read the shared copy):
  android/app/src/main/java/app/spheredex/Store.kt:54  context.assets.open("paldeck_cards.json")
  android/tools/test_card_language.cjs:20              app/src/main/assets/paldeck_cards.json
  android/tools/test_native_scan_numbers.cjs:18        app/src/main/assets/paldeck_cards.json
  android/ios/Paldeck/Model.swift:4                    // MARK: - Card model (mirrors shared/paldeck_cards.json)   [comment only]

$ cd .. && git status --porcelain -- shared/
 M shared/paldeck_cards.json
```

**Verifier correction, read this, it changed the scope**

The claim is accurate on every point I could test; two refinements, neither changing severity.

(1) The reporter under-cited the prescription. They attributed it only to the generator's docstring, which would make it a mere code comment. It is also written into the repo's own instruction files, which is the stronger citation:
  - <local path> under "## Card catalogue": "After adding cards to src/paldeck.html (and bumping CATALOGUE_VERSION), run: python tools/make_native_catalog.py / python tools/make_native_catalog.py --check  # fails if any copy is stale"
  - <local path>
So the false failure is handed to every agent working in this repo, not just to Craig reading a docstring.

(2) The mechanism is structural and recurring, not a one-off missed step. The shared target is in a DIFFERENT git repo from the other two. tools/make_native_catalog.py:48 points SHARED_JSON at ../../shared/paldeck_cards.json, i.e. the parent workspace repo, while ANDROID_JSON and IOS_JSON (lines 46-47) are inside the android repo. `git log -1 134c252` shows Cursor Agent, 2026-11-14, "Add four official English Soul promos from the card list" added the four cards and regenerated both in-repo catalogues in that same commit — the android repo simply cannot carry a file that lives outside it. Combined with line 126's `targets = [t for t in (...) if os.path.exists(os.path.dirname(t))]`, the shared target is silently dropped in any clone without the workspace parent (so CI never writes it and never notices), and divergence will reappear on every future card ...

---

### 12. Two layout guards in test_v21.cjs are skipped on every machine, including CI, because nothing provides the puppeteer path they gate on

- **Severity:** low  **Lane:** suites
- **Where:** `tools/test_v21.cjs:741`

**What is wrong**

`canMeasureSignIn` requires both /usr/local/bin/google-chrome and /tmp/pw/package.json to exist. The two tests gated on it are 'sign-in inputs stay a single line at 1280, 390 and 320px' (line 743) and 'Match and Portfolio stay on the phone screen' (line 794).

Nothing ever creates /tmp/pw/package.json. tests.yml installs no dependencies at all and says so explicitly in its own header comment: "Everything is stdlib-only on both runtimes: no dependency install step to rot." There is no npm install, no pip install and no puppeteer step in any job. So the path cannot exist on the runner, and it does not exist on this PC either. These two tests therefore report skipped everywhere and have never executed in any environment I can observe.

That is different in kind from the third skip I saw (tools/test_scan_pixels.cjs:565, gated on findChrome(), which probes /opt/google/chrome/chrome and similar paths that a GitHub ubuntu-latest image does normally ship, so that one plausibly does run in CI). These two are gated on an artefact nothing produces. They are also the only responsive-layout assertions in the suite, in a project whose history includes shipping a real layout regression (the flex-gap badge overlap).

**How it shows up**

Someone adds a field to the sign-in form, or widens the .acctform input padding, so the inputs wrap onto two lines at 320px. The test written to catch precisely that measures nothing, because /tmp/pw/package.json does not exist on the runner, so it is counted as skipped. CI reports 53 tests with 0 failures, the push is green, build-apk.yml proceeds, and the broken sign-in layout ships to phones on the narrow end. The same applies to Match and Portfolio overflowing a phone screen.

**Evidence**

```
tools/test_v21.cjs:739-741
  const chromeBin = '/usr/local/bin/google-chrome';
  const puppeteerPkg = '/tmp/pw/package.json';
  const canMeasureSignIn = fs.existsSync(chromeBin) && fs.existsSync(puppeteerPkg);

tools/test_v21.cjs:743
  test('sign-in inputs stay a single line at 1280, 390 and 320px', { skip: !canMeasureSignIn }, async () => {
tools/test_v21.cjs:794
  test('Match and Portfolio stay on the phone screen', { skip: !canMeasureSignIn }, async () => {

$ node tools/test_v21.cjs | tail -6
ℹ tests 53
ℹ pass 51
ℹ fail 0
ℹ skipped 2

$ grep -nE "npm install|npm ci|pip install|puppeteer|/tmp/pw" .github/workflows/tests.yml
(no output - nothing installs puppeteer or creates /tmp/pw)

.github/workflows/tests.yml header:
  # Everything is stdlib-only on both runtimes: no dependency install step to rot.
```

**Verifier correction, read this, it changed the scope**

The mechanism and the severity are right; two details of the framing need adjusting.

(1) "the only responsive-layout assertions in the suite" is slightly overstated. Static source-text guards do exist: tools/test_v21.cjs:725-730 pins the exact .acctform flex rules and asserts class="acctform stack" appears 3 times, and .no-flexgap margin-fallback regexes appear at tools/test_chase_check.cjs:53, tools/test_import_trackers.cjs:436 and tools/test_stock_glance.cjs:933. These are regex matches against src/paldeck.html, so they fail if someone edits those specific rules, but they do not cover the reporter's stated trigger (adding a field to the form, or widening padding on .sortsel, which no static guard pins). The correct statement is: these two skipped tests are the only tests anywhere in the suite that MEASURE real layout geometry. Verified: scrollWidth/clientWidth occur only in tools/test_v21.cjs and only inside these two tests, and tools/test_portfolio_chart.cjs:38 is a hand-written stub getBoundingClientRect returning fixed numbers, not a real measurement.

(2) The contrast drawn with tools/test_scan_pixels.cjs is wrong in detail, though in the claim's favour. findChrome() at tools/test_scan_pixels.cjs:337-348 deliberately does NOT probe /usr/local/bin, with the comment "The /usr/local/bin wrapper pins one debugging port, so a second run never dumps. Prefer the browser binary itself." So /usr/local/bin/google-chrome is apparently a known runner wrapper, and the chromeBin half of the guard may well be satisfiable in CI. It does not matter: the && requires /tmp/pw/package.json too, and nothing produces that.

(3) Also worth noting: test_v21.cjs runs TWICE in CI, once as ...

---

### 13. Card art has no height without aspect-ratio, so every card tile renders blank on WebViews below Chromium 88

- **Severity:** low  **Lane:** es5
- **Where:** `src/paldeck.html:306`

**What is wrong**

`.card .art` is the art frame of every card tile. Its only height source is `aspect-ratio:63/88` — the computed `height` is `auto`, and all four of its children (`.fallback`, the `<img>`, `.num`, `.rgem`) are `position:absolute`, so nothing is in flow to give the box height. I confirmed this against the live Android bundle: `inflowChildCount: 0`, `computedHeightProp: "auto"`, `childPositions: ["fallback:absolute","cardimg:absolute","num:absolute","rgem:absolute"]`.

A WebView that does not know `aspect-ratio` drops the declaration, leaving the frame at zero height. There is no `@supports` guard and no `padding-bottom` percentage fallback — the stylesheet has only 3 `@supports` blocks in total (one for repeating-conic-gradient, two for color-mix), none for aspect-ratio.

`aspect-ratio` is Chromium 88. The app's own feature probe at line 3882 states its target as "old WebViews (Chromium <84 / Safari <14.1)" and the project built 341 `.no-flexgap` rules to serve that range, and `app/build.gradle.kts` sets `minSdk = 24` (Android 7.0, factory WebView Chromium 51). The app's pervasive use of `var(--…)` puts its real floor at Chromium 49. So the whole 49-83 window the `.no-flexgap` system exists for is a window in which card art is invisible.

Note the list view is unaffected: line 267 gives `.grid.list .card>.art { height:70px }` an explicit height. Only the default grid view collapses. This is pre-existing (line unchanged since at least fec1ee2, 2026-09-26) and the 21 commits in b97931c..HEAD neither caused nor worsened it.

I could not test a real old WebView; I modelled the failure by overriding the exact declaration in a modern engine, which reproduces declaration-drop behaviour but not every old-engine quirk.

**How it shows up**

A user opens the Android app on a device whose System WebView is below Chromium 88 (any Android 7/8 device whose WebView has not been updated; minSdk is 24 and the factory WebView on Android 7.0 is Chromium 51). On the Collection or Browse page in the default grid view, every card tile computes its art frame at 0px tall instead of 221px, and the card shrinks from 349px to 128px. No card image, no colour fallback tile, no set number and no rarity gem is visible — the grid shows name and price text only. Switching to list view works, because that path sets an explicit height:70px.

**Evidence**

```
Measured in the live Android bundle (http://localhost:8766/spheredex.html) by cloning a real `.card` into a 160px host and dropping only the declarations an old WebView would not understand:

{
  "baseline_modern":       { "artH": 221, "fallbackH": 221, "imgH": 221 },
  "only_aspectRatio_lost": { "artH": 0,   "fallbackH": 0,   "imgH": 0   },
  "only_inset_lost":       { "artH": 221, "fallbackH": 46,  "imgH": 221 }
}

The rule itself (identical at line 306 of src/paldeck.html, docs/app/index.html, app/src/main/assets/spheredex.html and ios/SphereDex/SphereDex/Resources/spheredex.html):

  .card .art { aspect-ratio:63/88; position:relative; overflow:hidden; transition:filter .25s, opacity .25s; }
  .art img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; z-index:1; background:var(--surface-2); }

No guard exists:
$ grep -o "@supports[^{]*" src/paldeck.html
  @supports not (background-image:repeating-conic-gradient(from 0deg, red 0deg 1deg, blue 1deg 2deg))
  @supports block below
  @supports (color: color-mix(in srgb, red, blue))
  @supports (color: color-mix(in srgb, red, blue))
```

**Verifier correction, read this, it changed the scope**

The CSS defect is real and the mechanism is right, but two parts of the report are wrong and the severity should be low, not high.

1. The missing colour fallback tile is not caused by this bug. The reporter lists "no colour fallback tile" among the consequences of the aspect-ratio collapse. `.fallback`'s ONLY background declaration (src/paldeck.html:307-308) is `background:radial-gradient(... color-mix(in srgb, var(--_ec) 82%, #fff) ...)`, and `grep -n "^\s*\.fallback"` confirms no other background rule exists for it. `color-mix()` is Chromium 111 (March 2023), so that declaration is dropped and the tile is transparent on every engine below 111 whether or not `aspect-ratio` works. Fixing line 306 would not bring the colour tile back on a pre-88 engine.

2. The "whole 49-83 window the .no-flexgap system exists for" argument fails for the same reason. 194 of the stylesheet's 201 `color-mix()` uses are unguarded (measured by brace-matching the two `@supports (color: color-mix(...))` blocks), so the app's real CSS floor is already ~Chromium 111 by its own usage. The existence of one targeted flex-gap fallback is not a stylesheet-wide old-engine contract. The reporter's "341 .no-flexgap rules" is also roughly double the actual figure: `grep -c "no-flexgap" src/paldeck.html` returns 170.

3. Reachability is far narrower than "any Android 7/8 device whose WebView has not been updated". Chromium 88 shipped January 2021; Chrome/Android System WebView kept updating Android 7 and 8 devices through Chrome 119 in late 2023. So a minSdk-24 device with a maintained WebView sits around 119, comfortably above 88. The trigger needs a device whose WebView has not updated in about five ...

---

### 14. About 59 MB of the shipped dex is Compose material-icons-extended and Coil that the app never executes, and R8 is switched off so none of it is stripped

- **Severity:** low  **Lane:** native-android
- **Where:** `app/build.gradle.kts:37`

**What is wrong**

The Android app is a WebView shell: MainActivity and ScannerActivity both use setContentView with plain Views, there is no @Composable, no setContent, no MaterialTheme and no Icons.* anywhere in the 2,854 lines of Kotlin. The only Compose API used is three imports in Store.kt (mutableStateMapOf, mutableStateOf, SnapshotStateMap) for a state map that only the scanner's card lookup touches. io.coil-kt:coil-compose (line 73) is never imported at all. Yet the build pulls the Compose BOM, compose.ui, material3, material-icons-extended and Coil, and `isMinifyEnabled = false` on the release build type means R8 removes none of it. The measured dex is 59.1 MB with ~57,000 `compose/material/icons` class descriptors in it. The comment's reason for disabling minification (keeping @JavascriptInterface intact) is solvable with a keep rule rather than by turning off all shrinking, so the dead code is being shipped for a reason that does not require shipping it.

**How it shows up**

Every user installing or updating SphereDex from Play downloads and stores tens of MB of icon and Compose classes that no code path can reach. app/build.gradle.kts:37 keeps R8 off, so the release AAB carries the same dex as the measured debug APK (the dependency block has not changed since that APK was built, verified by diff). On a metered connection or a low-storage phone a ~97 MB artifact for a card tracker is a real download and install cost, and it inflates the size Play shows on the listing.

**Evidence**

```
$ grep -rn "androidx.compose" app/src/main/java/
app/src/main/java/app/spheredex/Store.kt:4:import androidx.compose.runtime.mutableStateMapOf
app/src/main/java/app/spheredex/Store.kt:5:import androidx.compose.runtime.mutableStateOf
app/src/main/java/app/spheredex/Store.kt:6:import androidx.compose.runtime.snapshots.SnapshotStateMap

$ grep -rn "@Composable|setContent\(|compose.material.icons|Icons\.|MaterialTheme|coil" app/src/main/java/   -> no matches

APK composition (app/build/outputs/apk/debug/app-debug.apk, read with zipfile, nothing extracted):
  dex (code)                   59.1 MB uncompressed  (5 entries)
  lib/ native                  58.6 MB uncompressed  (20 entries)
  assets/img (card art)        13.9 MB uncompressed  (393 entries)
  res/                          3.0 MB uncompressed  (524 entries)
  apk on disk: 97.2 MB

Class-descriptor counts inside the dex files:
  androidx/compose             118228
  compose/material/icons        56983
  coil                           1276
  androidx/camera                 4020
  com/google/mlkit                 541

$ git diff <commit before the cached APK>..HEAD -- app/build.gradle.kts | grep -E "^[+-].*(implementation|platform|camerax|mlkit|coil|compose-bom|firebase)"
(no dependency lines changed)
```

**Verifier correction, read this, it changed the scope**

The defect is real but the reporter's impact figure and class counts are both wrong, and the mechanism is simpler than "R8 is off".

1. The 97 MB download does not happen. Release ships as an App Bundle, not the universal APK the reporter measured: .github/workflows/release.yml:99 runs `./gradlew bundleRelease` and uploads app/build/outputs/bundle/release/app-release.aab. The 96.3 MiB file the reporter weighed carries four ABIs, and 43.3 MiB of that is native libs Play omits per device. My measurement of what an arm64 phone actually receives (base + one ABI split, before density/language res splitting) is 53.1 MiB, not ~97 MB. So "a ~97 MB artifact ... is a real download and install cost" overstates it by roughly 2x.

2. The class-descriptor counts are inflated about 2.5x. Counting proper `L...;` descriptor boundaries across all five dex files I get androidx/compose 44,016 and androidx/compose/material/icons 22,826 references, not 118,228 and 56,983. The reporter appears to have counted raw substring hits including method and field references. The honest figure that still makes the point is 11,398 DISTINCT `Landroidx/compose/material/icons/...;` class descriptors in classes.dex.

3. The mechanism is not primarily "R8 is switched off". The dependencies are unconditional `implementation` lines for libraries with zero call sites. Deleting app/build.gradle.kts lines 55 (activity-compose), 56 (compose.ui), 57 (material3), 58 (material-icons-extended) and 73 (coil-compose), and keeping only androidx.compose.runtime — the single artifact BinderStore's three imports need — removes the bulk with R8 still off and no keep rule required. material-icons-extended alone accounts for ...

---

### 15. The native card catalogue the Android scanner reads has no CI drift guard; make_native_catalog.py --check is run nowhere

- **Severity:** low  **Lane:** native-android
- **Where:** `tools/make_native_catalog.py:32`

**What is wrong**

app/src/main/assets/paldeck_cards.json is what BinderStore loads (Store.kt:54) and is the only card list the Android scanner resolves against. It is generated from src/paldeck.html by tools/make_native_catalog.py, which ships a --check mode specifically labelled "for CI". That check is not referenced in any workflow or test. tests.yml's drift step covers only docs/app/index.html, docs/app/sw.js and the two spheredex.html payloads; the native catalogue is not in that list. The script's own docstring records that this exact failure already happened: "The JSON was hand-made once and never regenerated, so 35 promo cards baked into the web build were invisible to the native scanners". I verified the Android and iOS copies are currently in sync, but the out-of-repo shared/ copy is already stale, which demonstrates nothing is watching.

**How it shows up**

A new set or promo is baked into src/paldeck.html and rebuild.py is run (which regenerates the three HTML bundles and passes CI) but make_native_catalog.py is not. Every gate goes green and the release ships. The web app shows the new cards, but the Android native scanner's BinderStore does not contain them, so store.resolveScan returns null for the new numbers: Code mode reads the printed number off a new card and reports nothing, and Full-card mode falls back to the nearest hash match, i.e. the wrong card. This is exactly the 35-promo outcome recorded in the script's docstring.

**Evidence**

```
$ grep -rn "make_native_catalog" tools/ .github/
tools/make_native_catalog.py:31:  python tools/make_native_catalog.py            # regenerate all three
tools/make_native_catalog.py:32:  python tools/make_native_catalog.py --check    # exit 1 if any would change (for CI)
(no other references anywhere)

$ PYTHONIOENCODING=utf-8 python tools/make_native_catalog.py --check
stale native catalog (1 of 3 targets need regenerating): ..\..\shared\paldeck_cards.json
EXIT=1

tests.yml drift step covers only:
  docs/app/index.html docs/app/sw.js app/src/main/assets/spheredex.html ios/SphereDex/SphereDex/Resources/spheredex.html
```

**Verifier correction, read this, it changed the scope**

The gap is real and the severity (low) is right, but the reporter's Full-card mode mechanism is wrong and should be replaced.

Full-card mode does NOT "fall back to the nearest hash match". CardImageMatcher indexes the bundled art file names in assets/img, not the catalogue (CardImageMatcher.kt:39, :90, :150), and it rejects a weak match outright: `if (bestDist > maxDistance) return null` (CardImageMatcher.kt:129), called with REJECT_DISTANCE from ScannerActivity.kt:453. So the hash stage would find the NEW card's art correctly.

The wrong-card outcome comes one line later, at ScannerActivity.kt:456: `val card = match?.let { store.resolve(it.first) }`. BinderStore.resolve (Store.kt:75-85) normalises the number and, on a miss, falls back to "the most specific stored number this scan begins with". So with a stale catalogue:
- a new PARALLEL (e.g. EBP02-001SSP) normalises to EBP02001SSP, which startsWith the stored EBP02001, and silently resolves to the BASE printing EBP02-001. I reproduced the exact prefix arithmetic: EBP02-001SSP -> EBP02-001, EBP01-025OSR -> EBP01-025, ESOUL-017 -> None. That is a silently wrong card added to the user's collection, and is sharper than the reporter described.
- a wholly new number with no stored prefix (ESOUL-017) returns null, so Code mode reports nothing. That part of the claim is correct.

Also worth stating: this is a missing-guard/process risk, not a live defect. The two SHIPPED copies are currently in sync with src (472 rows both sides, no set difference, Android and iOS byte-identical, both committed clean). The only stale copy is ../../shared/paldeck_cards.json, which is outside this repo, in a different git repo, and the script's ...

---

### 17. ScannerActivity locks portrait but declares no configChanges, and targetSdk 36 means Android 16 ignores the orientation lock on large screens

- **Severity:** low  **Lane:** native-android
- **Where:** `app/src/main/AndroidManifest.xml:116`

**What is wrong**

ScannerActivity is declared with android:screenOrientation="portrait" and, unlike MainActivity (which lists orientation|screenSize|screenLayout|keyboardHidden|uiMode|fontScale|density|smallestScreenSize|locale|layoutDirection), it declares no android:configChanges at all. With targetSdk = 36, Android 16 ignores app-declared orientation restrictions on displays whose smallest width is at least 600dp, so on a tablet or an unfolded foldable the scanner can rotate. With no configChanges the activity is destroyed and recreated on that rotation, which re-runs onCreate, rebuilds the view tree and restarts CameraX from scratch. Nothing is persisted across it: `handled`, `processing`, `mode` and the BinderStore lazy are all instance state, and `mode` is re-read from the intent extra, so the on-camera Code/Full toggle also snaps back to whatever the caller passed.

**How it shows up**

On an Android 16 tablet or unfolded foldable, the user opens the scanner, switches the on-camera toggle from Full card to Code, lines a card up, and the device rotates (or the fold state changes). Because the orientation lock is ignored at targetSdk 36 and there is no configChanges entry, ScannerActivity is recreated: the camera restarts, the in-progress frame work is thrown away, and the mode reverts to the value in the launch intent, losing the toggle choice the user just made. I could not confirm this on a device; it is read from the manifest plus the documented Android 16 behaviour.

**Evidence**

```
$ grep -n "ScannerActivity" -A3 app/src/main/AndroidManifest.xml
114:            android:name=".ScannerActivity"
115-            android:exported="false"
116-            android:screenOrientation="portrait"
117-            android:theme="@style/Theme.SphereDex" />

(contrast MainActivity, AndroidManifest.xml:24)
  android:configChanges="orientation|screenSize|screenLayout|keyboardHidden|uiMode|fontScale|density|smallestScreenSize|locale|layoutDirection"

$ grep -n "targetSdk" app/build.gradle.kts
  21:        targetSdk = 36

ScannerActivity.kt:166-167 re-reads mode/toggle from the intent on every onCreate:
  mode = if (intent.getStringExtra("mode") == "code") "code" else "full"
  val showToggle = intent.getBooleanExtra("toggle", true)
```

**Verifier correction, read this, it changed the scope**

The reporter's facts and mechanism are right, but the write-up is incomplete in two ways, and the severity stays low.

1. The trigger is NOT exclusive to Android 16. `screenOrientation` has been ignored in multi-window/split-screen since API 24, and the app never sets `android:resizeableActivity="false"` (grep found no occurrence anywhere in the repo), so it is resizeable by default at minSdk 24. A split-screen resize changes screenSize/smallestScreenSize/screenLayout, and with no `configChanges` that recreates ScannerActivity on any supported Android version, not just a targetSdk-36 large screen. So the state loss is reachable more widely than "Android 16 tablet or unfolded foldable", though scanning a card in split-screen is an unusual thing for a user to do.

2. There is a second consequence the reporter missed, and it is the more interesting one: once the activity actually runs in landscape, the drawn reticle and the region the image matcher hashes stop agreeing. I evaluated the two real formulas (computeReticle at ScannerActivity.kt:66-73 and centerCardCrop at ~ScannerActivity.kt:497) in node:

   portrait 1000x1600  -> reticle(full) 820x1120   hashCrop 860x1202   (both card-shaped, agree)
   landscape 1600x1000 -> reticle(full) 1312x700   hashCrop 687x960    (diverge badly)
   foldable 2000x1200  -> reticle(full) 1640x840   hashCrop 824x1152

   In landscape the reticle's full-card branch is capped by `h * 0.7`, so it becomes a wide short box, while centerCardCrop keeps a fixed 400/559 card aspect clamped to 0.96 * height and so stays tall and narrow. The user lines the card up inside the wide box, but the perceptual hash is fed a tall centre strip, so full-card ...

---

### 20. Turning off "Show card number and rarity" no longer hides the rarity on the 52 Structure (location) cards

- **Severity:** low  **Lane:** new-code
- **Where:** `src/paldeck.html:329`

**What is wrong**

The setting works by adding `noov` to <html> and hiding `.noov .card .art .num, .noov .card .art .rgem`. Commit 3da16fe stopped emitting the `.rgem` corner badge on landscape tiles (artHTML line 6239 now renders it only when `hi || !isLandscapeCard(c)`) and moved the rarity into a new `.landrare` pill that tileCaptionRare emits inside `.cbody`, not inside `.art` (call site line 6283, between the dateline and the price row). The hide rule is scoped to `.art`, so it cannot match the new pill and no `.noov .landrare` rule was added. The card number is still hidden for these tiles because it stayed in `.art`, so the result is a half-applied setting rather than an unchanged one.

**How it shows up**

A user turns Settings > Show card number and rarity off to get a clean view of the art, then browses Cards. Every Pal, Event, Gear and Soul tile loses its number and rarity badge as before, but all 52 Structure/location cards (for example EBP01-015SP, and the 15 U and 12 C locations) still show a coloured rarity pill under the card name. The setting appears to have partly failed, and the grid is inconsistent between card types.

**Evidence**

```
src/paldeck.html:326
  .noov .card .art .num, .noov .card .art .rgem { display:none; }
src/paldeck.html:329 (new)
  .landrare { align-self:center; font-family:var(--font-mono); font-size:.72rem; font-weight:800;
src/paldeck.html:6203 (new)
    return '<span class="landrare" style="background:'+rareVar(c.rare)+';color:#fff" title="'+esc(name)+'">'+esc(c.rare)+'</span>';
src/paldeck.html:6280-6284 (the pill is inside .cbody, not .art)
      '<div class="cbody">'+
        '<div class="cname">'+esc(c.name)+'</div>'+
        '<div class="dateline">'+(dateTag||'')+'</div>'+
        tileCaptionRare(c)+
`grep -n noov src/paldeck.html` returns only lines 326 and 18315 (the class toggle), so there is no `.noov .landrare` rule anywhere.
Count of affected cards, from app/src/main/assets/paldeck_cards.json: Counter({'Pal': 309, 'Event': 58, 'Structure': 52, 'Gear': 36, 'Soul': 17})
```

**Verifier correction, read this, it changed the scope**

The reporter's mechanism is correct in every detail; only a small framing point needs adding. The setting's user-facing description (src/paldeck.html:3450) says it hides "the card number and rarity badges on top of the art", and the new .landrare pill sits below the art in .cbody, so it obscures no artwork and the stated purpose ("Turn this off for a cleaner view of the art") is still met for these cards. The real defect is the narrower inconsistency: the toggle is titled "Show card number and rarity", the in-code comment at src/paldeck.html:325 states the setting "off hides both badges on grid tiles", and with it off 52 of 472 tiles still display a coloured rarity pill while every other tile shows neither badge. Cosmetic only, no data or crash impact, so low is the right severity. Fix is a one-line CSS addition next to line 326 (e.g. adding `.noov .card .landrare` to the existing hide rule), after which the existing tools/test_collection_entry.cjs would need a case for the interaction, which it currently lacks.

---

### 21. The new tile date line renders a dangling leading middot, for example "· added 2d ago"

- **Severity:** low  **Lane:** new-code
- **Where:** `src/paldeck.html:6275`

**What is wrong**

dateTag was written as a continuation fragment, beginning with "· ", because it used to be appended after the card name inside the same .cname element, where the middot separated the name from the date. Commit 3da16fe moved it into its own reserved `.dateline` row and dropped the name prefix, but left the fragment unchanged, so the middot now opens a line with nothing in front of it. `.card .dateline` has no ::before and the div holds only dateTag, so nothing supplies the missing left-hand side. The new test only asserts the div's structure (test_collection_entry.cjs lines 81-83 match on the height and the concatenation), never the text, so it does not catch this.

**How it shows up**

A user adds any card to a collection, or opens the Collected or Wishlist view where the added date is shown. The tile draws the card name on one line and then, centred on the line below it, the text "· added 2d ago" with a leading separator bullet that separates nothing. Every tile that shows a date is affected, on all three platforms.

**Evidence**

```
src/paldeck.html:6275-6276
    if(wishMode && wished && wt) dateTag='<span class="datetag">· added '+esc(relTime(wt))+'</span>';
    else if(at && (collectedMode || has(s))) dateTag='<span class="datetag">· added '+esc(relTime(at))+'</span>';
src/paldeck.html:6282
        '<div class="dateline">'+(dateTag||'')+'</div>'+
The removed line (git diff b97931c..HEAD) shows the old placement that the middot was written for:
-        '<div class="cname">'+esc(c.name)+(dateTag? ' <small class="datetag" style="font-weight:400;opacity:.72">'+dateTag+'</small>':'')+'</div>'+
tools/test_collection_entry.cjs:82 only checks the shape: assert.match(source, /<div class="dateline">'\+\(dateTag\|\|''\)\+'<\/div>/);
```

---

### 23. Workspace shared/paldeck_cards.json is 4 cards stale, so the documented --check gate fails

- **Severity:** low  **Lane:** data
- **Where:** `shared/paldeck_cards.json`

**What is wrong**

AGENTS.md:94-102 states the catalogue copies are kept byte-identical and that `python tools/make_native_catalog.py --check` "fails if any copy is stale". It currently fails. The Android and iOS copies are correct and byte-identical to each other (so the native scanners are fine), but the workspace-root copy one level above the repo is missing the four Soul promos added on 5 Dec (commit 1e0222e). The committed version of that file in the workspace repo is further behind still, at 277 cards. Path: <local path> Side note for the task premise: the app itself reports 472, not 468 — TOTAL = CARDS.length (src/paldeck.html:4248) and is rendered as "X of 472 cards collected" (src/paldeck.html:6346) and "All sets 472" on the Key page (src/paldeck.html:14074). 468 is exactly what this stale file says, which is probably where that number came from.

**How it shows up**

Run the command AGENTS.md tells a contributor or agent to run before shipping cards — `python tools/make_native_catalog.py --check` — and it exits 1 at HEAD (3da16fe) even though nothing is actually wrong with the shipped app. That is a gate that is red for a reason nobody needs to act on, which is how a real staleness later gets waved through. Separately, anything reading the workspace copy (tools/make_native_catalog.py lists it as a target; the workspace README and routeA-backfill/tools reference it) sees 468 cards and does not know ESOUL-009, ESOUL-010, ESOUL-017 or ESOUL-018 exist. Not a user-facing bug: the two copies the scanners load are correct.

**Evidence**

```
$ python tools/make_native_catalog.py --check
stale native catalog (1 of 3 targets need regenerating): ..\..\shared\paldeck_cards.json
EXIT=1

$ md5sum app/src/main/assets/paldeck_cards.json ios/SphereDex/SphereDex/Resources/paldeck_cards.json ../shared/paldeck_cards.json
52780823c1a3c84a39dc6ad69f534365 *app/src/main/assets/paldeck_cards.json
52780823c1a3c84a39dc6ad69f534365 *ios/SphereDex/SphereDex/Resources/paldeck_cards.json
3e71d6fee28fec550690aad37e078b9d *../shared/paldeck_cards.json

card counts: android 472, ios 472, workspace shared 468   (src RAW+RAW2 = 472)
in android not shared: ['ESOUL-009', 'ESOUL-010', 'ESOUL-017', 'ESOUL-018']
in shared not android: []

$ cd ../ && git show HEAD:shared/paldeck_cards.json | (count cards)
HEAD 277   WORKTREE 468
```

**Verifier correction, read this, it changed the scope**

The core fact is right and reproducible, but the blast radius the reporter describes is wrong in two ways.

1. No consumer is misled. I grepped the whole workspace for readers of the catalogue: <local path> tools/bake_card_text_ja.py:39, tools/fetch_pal_art.py:24, tools/test_card_language.cjs:20 and tools/test_native_scan_numbers.cjs:18 all read app/src/main/assets/paldeck_cards.json. Nothing anywhere reads ../shared/paldeck_cards.json. routeA-backfill/tools/make_native_catalog.py:48 lists it only as a WRITE target, and the workspace README:25 quotes the regenerate command, it does not read the file. So "anything reading the workspace copy sees 468 cards" has no actual referent; the script's own docstring calls that copy "(sibling of the repo, for reference)".

2. No CI gate is red and no release is blocked. `grep -rn "native_catalog|paldeck_cards" .github/` in the android repo returns nothing; .github/workflows/tests.yml runs the unittest suites plus a rebuild-and-diff drift check (lines 228-240) and never invokes make_native_catalog.py. The failure is also machine-local by design: tools/make_native_catalog.py:126 filters targets to those whose parent directory exists, so on a fresh clone or in CI the shared sibling is absent and --check passes with 2 targets. It only fails on Craig's PC, where the workspace layout happens to have a shared/ sibling.

So the accurate statement is: the documented pre-ship command exits 1 on the local machine because of an unversioned reference mirror that no code reads, and one run of `python tools/make_native_catalog.py` (no flag) clears it. Low is the ...

---

### 24. Legends Awaken set blurb still says the card list is incomplete, under a 100% progress bar

- **Severity:** low  **Lane:** data
- **Where:** `src/paldeck.html:8374`

**What is wrong**

SET_META.EBP02 carries blurb:"Revealed cards from official posts. The full list is still coming." That was true while the set was being staged; the set is complete now. The app's own 2.4.6 release note says "Legends Awaken in full · all 164 cards with official art" (src/paldeck.html:4414), the catalogue holds 165 EBP02 printings, and I confirmed against the official card list that nothing is missing: all 100 base numbers are present with no gaps, EBP02-101 and EBP02-102 are 404 on the official site, and a 7-card parallel sample matches the official printings exactly. The blurb renders as the set row's subtitle on the Releases page (src/paldeck.html:16168).

**How it shows up**

A collector who has finished Legends Awaken opens Releases. renderReleases() draws the EBP02 row with live=true (Date.parse("Oct 30, 2026") is in the past), so the badge reads "● Available"; immediately under it the blurb reads "The full list is still coming.", and immediately under that the progress line reads "165 / 165 collected · 100%". The page tells them the checklist is incomplete and 100% complete in the same three lines, so a finished set looks untrustworthy.

**Evidence**

```
$ grep -n 'EBP02: { release:"Oct 30, 2026"' src/paldeck.html
8374:    EBP02: { release:"Oct 30, 2026", box:"BOX_BANNER_BP02", blurb:"Revealed cards from official posts. The full list is still coming." }

base-number gap scan over the catalogue:
EBP02    base numbers 100  range 1..100  GAPS: []

official site probe (en.palworld-official-cardgame.com/.../cardlist/EBP02/):
EBP02-101 -> 404 ; EBP02-102 -> 404
EBP02-001: base OSR SSP | EBP02-002: base OSR SP | EBP02-004: base SP SR | EBP02-005: base SR | EBP02-009: base | EBP02-010: base | EBP02-050: base OSR SP
catalogue for the same bases: ['EBP02-050','EBP02-050OSR','EBP02-050SP'] / ['EBP02-004','EBP02-004SP','EBP02-004SR']  -> exact match

$ grep -n '2.4.6' src/paldeck.html (notes map)
4414:      "Legends Awaken in full · all 164 cards with official art",
```

**Verifier correction, read this, it changed the scope**

The defect is real as described, but two details need adjusting.

(1) The reporter's official-site evidence does not hold up and should be discarded. Both URL forms on en.palworld-official-cardgame.com are client-rendered and indiscriminate: `cardlist/?cardno=EBP02-N` returns HTTP 200 and an identical 60912-byte shell for 001, 100, 101 and 102 alike, and `cardlist/detail/EBP02-N/` returns 404 for all four including EBP02-001, which certainly exists. Their "EBP02-101 -> 404 ; EBP02-102 -> 404" is an artifact of the probe, not proof the set is capped at 100 bases. This does not rescue the claim, because completeness is independently established inside the repo (see reasoning): commit 94384a4 took the set from 56 to all 164 official printings sourced from the official list and did not touch the blurb.

(2) The scope is wider than the reporter framed. They built the scenario around a collector at 100%, but line 16168 guards the blurb only on truthiness, so every user who opens Releases sees it. A collector at 40/165 reads "The full list is still coming" and can reasonably conclude the app is missing cards rather than that they are, which undercuts trust in the set's missing list and in the "Wishlist missing" button on that same row. Severity stays low: it is stale user-facing copy with no functional or data-integrity impact.

Mechanism is otherwise exactly right, and the fix is a one-line copy change at src/paldeck.html:8374 to match the EBP01 convention (e.g. a 164 card booster set).

---

### 26. The service worker's asset cache budget is now smaller than the catalogue, so the PWA icons are evicted first

- **Severity:** low  **Lane:** site
- **Where:** `docs/app/sw.js:20`

**What is wrong**

MAX_ASSETS is 600 and the comment states the budget covers the card art plus the 86 PalDex renders with margin. docs/app/img now holds 607 files and all of them are reachable from the bundle: 508 appear as literal "img/..." strings, and the remaining 99 (86 PAL_*.webp, 13 EFFIGY_*.webp) are reached through the PAL_ART and EFFIGY_FILE filename maps at src/paldeck.html lines 14138 and 14840. Add the 3 ICONS and manifest.webmanifest, which also fall through to the ASSETS cache, and a fully browsed install reaches about 611 entries against a 600 cap. trimAssets deletes cache.keys().slice(0, len - MAX_ASSETS), and Cache.keys() is insertion order; the ICONS are the very first things put into ASSETS by the install handler, so they are the first things removed.

**How it shows up**

A collector who browses the whole catalogue and the PalDex pushes the ASSETS cache past 600 entries. trimAssets removes the oldest 11, which are icon-192.png, icon-512.png and icon-512-maskable.png plus the first card art they ever viewed. Their installed PWA then has no cached icon, and the earliest art is refetched on every subsequent view instead of being served from cache, which is the 14MB re-download the comment was written to prevent.

**Evidence**

```
$ grep -n 'MAX_ASSETS\|const ICONS' docs/app/sw.js
16:const ICONS = ['./icon-192.png', './icon-512.png', './icon-512-maskable.png'];
20:const MAX_ASSETS = 600;

$ ls docs/app/img | wc -l
607

$ grep -o '"img/[A-Za-z0-9_./-]+"' docs/app/index.html | sort -u | wc -l
508
$ python ...  # unreferenced by a literal img/ string
unreferenced by web bundle: 99
Counter: [('PAL', 86), ('EFFIGY', 13)]
$ grep -n 'var PAL_ART' src/paldeck.html
14138:  var PAL_ART = {"Lamball":"PAL_Lamball.webp","Cattiva":"PAL_Cattiva.webp",...
```

**Verifier correction, read this, it changed the scope**

The accurate version, and it is still only worth low:

TRUE: the cap is now below the reachable asset set. 607 files in docs/app/img are all reachable, plus manifest.webmanifest, 5 head-referenced favicons and the 3 pre-cached ICONS, so 616 candidates against MAX_ASSETS = 600 (docs/app/sw.js:20). The catalogue ALONE crossing 600 is new in this batch (598 img files at b97931c, 607 at HEAD), which is sharper than the reporter's framing. The comment at sw.js lines 17-19, "the budget covers both", is now factually wrong: there is no margin, and the ASSETS cache can never hold the whole catalogue.

TRUE: the icons are evicted. Running the real trimAssets confirms it, and it survives the obvious counter-argument that each release's install handler re-puts the ICONS and moves them to the back.

WRONG, the reporter's impact: "the 14MB re-download the comment was written to prevent" does not happen. The ASSETS branch is stale-while-revalidate and creates `const network = fetch(req).then(...)` unconditionally, before `return cached || network`, so every asset request goes to the network on every view whether or not it is cached. Caching in this worker never saves bandwidth; it saves first paint and provides offline. Evicting 16 entries costs zero extra bytes. The comment's 14MB concern was about versioning the asset cache with the shell (a cold wipe every release), which is a different thing from trimming.

WRONG, the reporter's headline harm: "Their installed PWA then has no cached icon" overstates it. An installed PWA's launcher icon is held by the OS from install time, not read out of the Cache API at launch, and manifest.webmanifest is also still in the SHELL cache via ...

---

### 27. The landing page still says the app covers only Dawn of Palpagos, omitting Legends Awaken

- **Severity:** low  **Lane:** site
- **Where:** `docs/index.html:1`

**What is wrong**

The Features section reads "Every card across the Dawn of Palpagos booster, both trial decks, and the event promos, with new sets added as they release." SETS in src/paldeck.html line 4146 has six entries, including EBP02 "Booster · Legends Awaken" and ESS01 "Sleeve & Card Set Vol. 1", neither of which the landing page names. Legends Awaken has been complete at 164 cards since 26 October 2026, and the app's own carousel copy says "Legends Awaken in full · all 164 cards with official art". The public site is the first thing a prospective user reads and it is six weeks behind the product.

**How it shows up**

A collector who opened Legends Awaken packs searches for a tracker, lands on spheredex.app, reads that the app covers the Dawn of Palpagos booster, the two trial decks and the promos, and leaves without installing, even though all 164 Legends Awaken cards have been in the app with official art since October.

**Evidence**

```
$ grep -n 'var SETS' src/paldeck.html
4146:var SETS = { EBP01:{name:"Booster · Dawn of Palpagos", ...}, ETD01:{...}, ETD02:{...}, PR2026:{...}, ESS01:{name:"Sleeve & Card Set Vol. 1", ...}, EBP02:{name:"Booster · Legends Awaken", short:"Booster"} };

$ grep -o '"Legends Awaken[^"]*"' docs/app/index.html | sort | uniq -c
      1 "Legends Awaken in full · all 164 cards with official art"
     25 "Legends Awaken"

docs/index.html, Features: "Every card across the Dawn of Palpagos booster, both trial decks, and the event promos, with new sets added as they release."
```

**Verifier correction, read this, it changed the scope**

The defect is real but the mechanism is slightly off in two ways. (1) The sentence is not literally false: it ends with "with new sets added as they release", so it reads as a forward promise rather than a wrong claim. The accurate statement of the defect is that the enumeration of covered sets is stale and undersells coverage, naming 4 of the 6 sets in the catalogue. (2) The reporter named only EBP02; ESS01 "Sleeve & Card Set Vol. 1" is also unnamed on the landing page (grep for "sleeve" in docs/index.html matches nothing in the set copy). Additional context that strengthens it: EBP02 is the LARGEST set in the catalogue, not a minor one. Per-set counts from <local path> are EBP02:165, EBP01:162, PR2026:54, ETD01:39, ETD02:38, ESS01:10 (468 rows, 6 sets). The hero binder aria-label at docs/index.html line 285 ("A binder page of Dawn of Palpagos cards") and all 12 binder images (EBP01-*.webp) are EBP01-only as well, so the omission is the whole top of the page, not one bullet. Finally, docs/index.html is hand maintained, not generated: tools/rebuild.py line 52 sets WEB_HTML = "docs/app/index.html" and that is its only index.html reference, so the fix is a direct edit of docs/index.html line 313 (plus optionally line 285) with no rebuild needed. Severity low is correct: marketing copy, no functional impact.

---

## Section B: ask Craig first, these touch the backend repo, store state or a product decision (4)

### 2. The live Worker is built from backend source that does not exist in the local clone; the clone is five weeks stale and deploying from it would roll the Worker back

- **Severity:** high  **Lane:** backend-live
- **Where:** `spheredex-backend/src/index.ts:33`

**What is wrong**

The local backend clone at <local path> is on main at d6f34b0 with a clean working tree, and `git rev-list --left-right --count origin/main...HEAD` reports `0 0`, so it looks in sync. It is not: the remote-tracking ref is itself stale. `git ls-remote origin main` returns 510640a, and `git cat-file -t 510640a` says "Not a valid object name", so the real tip is not even in the object store. The newest local commit is dated 2026-10-29, while the Worker has been deployed ten times since, most recently 2026-12-07T10:52:13Z. Two consequences. First, every repo-vs-live comparison made from this clone is wrong, and this lane already hit one: wrangler.jsonc:63 reads "APP_LATEST_WEB": "2.4.7" while the live endpoint serves 2.4.8. Second, the bundled RELEASE_NOTES map (line 33) holds only 2.4.1 through 2.4.7 and RELEASE_ART only 2.4.3 through 2.4.7, yet live serves 2.4.11 notes and UPDATE_2_4_11.webp. Because /api/version builds art as `env.APP_LATEST_ART || RELEASE_ART[latest]` and the live art differs per platform (2.4.11 for ios, 2.4.8 for web), the art must be coming from the deployed bundled map, not from an env override. So the deployed map contains 2.4.8/2.4.10/2.4.11 entries that the clone does not have.

**How it shows up**

Someone fixes the stale web floor the obvious way: edits APP_LATEST_WEB in this clone's wrangler.jsonc and runs `wrangler deploy`. That ships index.ts as it stands here, five weeks behind. RELEASE_ART loses its 2.4.11 key, so `art` fails the `^https://spheredex\.app/app/img/...webp$` test, becomes "", and is dropped from the reply; RELEASE_NOTES loses 2.4.8 through 2.4.11. An iOS or Android user still on 2.4.8 then opens Home: src/paldeck.html:15140 sets behind=true, ver="2.4.11", their own build has no 2.4.11 entry, and with no server notes `notes` falls to the placeholder at line 15155, so the update card reads "SphereDex 2.4.11 is here" over the generic "Fresh cards & prices / Improvements to speed & reliability / Behind the scenes fixes that keep prices honest" with set art instead of the real 2.4.11 highlights and banner. APP_LATEST_WEB also drops from 2.4.8 to 2.4.7, and APP_LATEST (what pre-platform builds get) from 2.4.8 to 2.4.6.

**Evidence**

```
$ git -C spheredex-backend rev-parse HEAD
d6f34b0fdb456ae8d370d3d6da5d3ebbea5dd809
$ git -C spheredex-backend ls-remote origin main
510640aa75398e7ac4acfa6f2b313eadeb58ab98	refs/heads/main
$ git -C spheredex-backend cat-file -t 510640a
fatal: Not a valid object name 510640a
$ git -C spheredex-backend log -1 --format='%ad' --date=iso
2026-10-29 23:49:06 +0000
$ ./node_modules/.bin/wrangler deployments list | grep '^Created:' | tail -1
Created:     2026-12-07T10:52:13.815Z
$ awk '/^const RELEASE_ART/,/^};/' src/index.ts | grep -oE '"2\.[0-9]+\.[0-9]+"'
"2.4.3" "2.4.4" "2.4.5" "2.4.6" "2.4.7"      <- no 2.4.8, 2.4.10 or 2.4.11
$ curl ".../api/version?v=2.4.11&p=ios"
{"app":"2.4.11",...,"art":"https://spheredex.app/app/img/UPDATE_2_4_11.webp"}
```

**Verifier correction, read this, it changed the scope**

The defect is real and the mechanism is right, but three details need correcting and one is unverified.

1) Only the local-deploy path is silent; the CI path self-protects. The reporter's scenario names `wrangler deploy`, which is accurate and is the README-documented path (README.md:71). But `git push origin main` from this clone would NOT silently roll the Worker back: local main (d6f34b0) is behind the real remote tip (510640a), so push is rejected non-fast-forward and .github/workflows/deploy.yml never runs. The danger is specifically `npm run deploy` / `wrangler deploy` from this directory, not a push.

2) iOS and Android `app` would not drop to 2.4.6. latestForPlatform (src/index.ts:2495-2508) lets the D1-detected store version win when it is newer than the var floor, and a Worker deploy does not touch D1, so ios/android would keep reporting 2.4.11. The damage there is narrower than a version rollback but still real: `latest` stays 2.4.11, the stale bundled maps have no 2.4.11 key, so both `notes` and `art` are dropped from the reply. The version rollbacks are confined to the two values with no store detection behind them: APP_LATEST_WEB 2.4.8 -> 2.4.7 and APP_LATEST 2.4.8 -> 2.4.6, exactly as the reporter said.

3) The placeholder is at src/paldeck.html:15152, not 15155. The behind= line at 15140 is correct.

4) The "deployed ten times since, most recently 2026-12-07T10:52:13Z" claim is unverified here (no wrangler credentials used, `gh` not installed). It is not needed: the divergence is proven by the live reply itself.

One addition the reporter understated: because APP_LATEST_NOTES and APP_LATEST_ART are absent from wrangler.jsonc, a deploy from this clone ...

---

### 9. Dawn of Palpagos 2nd Edition booster box is permanently stuck as an upcoming pre-order

- **Severity:** medium  **Lane:** data
- **Where:** `src/paldeck.html:8499`

**What is wrong**

The SEALED row for box-ebp01-2e carries pre:true with date:"late Oct 2026". applyReleased() clears p.pre only when sealShipped(p) is true, and sealShipped() requires a day number: its regex is /^\s*([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})/i, which "late Oct 2026" never matches (src/paldeck.html:8840-8846). So the product can never auto-release, and only a data edit can clear it. Nothing corrects it at runtime either: I fetched the live feeds and neither carries anything that applies to this product. Note the product is not even on the official product listing any more (all three pages of https://en.palworld-official-cardgame.com/products list bp01/bp02/bp03, td01-td04, ss01, both Special Sets, the Upgrade Set and accessories, with no 2nd Edition entry), so no sweep row is coming. The same row is present in all three generated bundles (grep -c 'id:"box-ebp01-2e"' returns 1 in docs/app/index.html, app/src/main/assets/spheredex.html and ios/SphereDex/SphereDex/Resources/spheredex.html), so web, Android and iOS are all affected.

**How it shows up**

Open Releases on any platform on 7 Dec 2026. renderReleases() builds the upcoming block from SEALED.filter(preOrToday) (src/paldeck.html:16190); preOrToday returns true because p.pre is still true. The row renders with the badge "✦ On the horizon" and the date text "late Oct 2026", and because the block sorts on upDate(d)=monDateTime(d), which resolves a bare "Oct 2026" to the 28th, it sorts FIRST — ahead of the 18 Dec Eternal Ascent trial decks. So the "Coming up · preorder products" list is headed by a box that shipped about six weeks ago, and the staleness grows every day. The Sealed page is wrong the same way: the pre-order branch at src/paldeck.html:9256-9263 draws a "Preorder" tag and "Out late Oct 2026", and stockPre(p) (p.pre && !sealShipped(p)) makes the stock line read as pre-orders for box-ebp01-2e, which is in STOCK_ALL_IDS (src/paldeck.html:5477).

**Evidence**

```
$ grep -n 'id:"box-ebp01-2e"' src/paldeck.html
8499:    { id:"box-ebp01-2e", set:"Dawn of Palpagos", rel:"Dawn of Palpagos 2nd Edition", name:"Booster Box · 2nd Edition", ... pre:true, date:"late Oct 2026" },

My date audit over the real SEALED array (node, today 2026-12-07):
id               date              pre  exact       past  upcoming  flag
box-ebp01-2e     late Oct 2026     Y     -           ?      Y         VAGUE (no day) | pre:true + vague date => upcoming forever
td-ea-rg         Dec 18, 2026      Y     2026-12-18  n      Y
box-bp02         Oct 30, 2026      Y     2026-10-30  Y      n          <- an exact past date DOES auto-clear

$ curl -s "https://spheredex-backend.craigjayedit.workers.dev/api/releases?have=0"  (HTTP 200)
products: 6 -> box-bp03, pack-bp03, box-eternal-ascent, pack-eternal-ascent, td-ea-rg, td-ea-bp   (no box-ebp01-2e)

$ curl -s "https://spheredex-backend.craigjayedit.workers.dev/api/news"  (HTTP 200)
items 20; "2nd Edition" mentions in live feed: 0   -> buildReleaseOverrides() has nothing to match nk:["2nd Edition"]
```

**Verifier correction, read this, it changed the scope**

The user-visible symptom is confirmed, but the reporter's framing ("the code can never auto-release it") inverts cause and effect, and it misses the worst consequence.

ROOT CAUSE IS STALE DATA, NOT A CODE DEFECT. The vague-date behaviour is deliberate and documented in three places, and the surrounding code is carefully guarded against exactly the guess the reporter treats as the bug:
- src/paldeck.html:8838-8839: "A vague 'late Oct 2026' has no day, so it stays unknown and the baked in pre flag keeps its say."
- src/paldeck.html:15566-15568: "monDateTime falls back to the 28th for a bare 'Mon YYYY', so 'late Oct 2026' parses as a real day and the 2nd Edition box would announce itself as released on a date nobody published" — sealDayKnown() (15571) therefore keeps it out of the "While you were away" digest. I confirmed that guard works.
- Home is also guarded: consider() at src/paldeck.html:15241 drops any group whose featTime is <= now, and the headline skip at 15277 skips releaseDaysUntil < 0. The 2nd Ed box is excluded from the Home release slide entirely. The reporter did not claim Home, and Home is genuinely clean.
So the fix is a one-line data edit (give the row its real ship day, or drop it), not a code change. The row has been unchanged since it was added in commit 63db84b with the then-accurate "late Oct 2026"; nobody went back to pin the day once it shipped.

A CONSEQUENCE THE REPORTER MISSED, and the one that actually costs a user something: the p.pre branch in renderSealed (src/paldeck.html:9256-9263) and in openSealedDetail (src/paldeck.html:9583-9601) render NO qty stepper, and the sheet prints "Not released yet, so there is no market price." So anyone who ...

---

### 19. /api/version tells web clients the newest build is 2.4.8, three releases stale, with 2.4.8's release notes and banner, and nothing can ever advance it

- **Severity:** low  **Lane:** backend-live
- **Where:** `spheredex-backend/src/index.ts:2505`

**What is wrong**

latestForPlatform resolves a floor from APP_LATEST_WEB, then lets a store reading override it when newer. Line 2505 hardcodes that reading to null for anything that is not ios or android: `const seen = platform === "ios" ? live?.ios : platform === "android" ? live?.android : null;`. So for web, `detected` at 2506 is always undefined, the condition at 2507 can never fire, and the function returns the floor verbatim. storever.ts has no web reader at all (`grep -n web src/storever.ts` matches only an unrelated comment about push URLs), which is by design: wrangler.jsonc:58 says "The web has no listing to read, so APP_LATEST_WEB stays the one number that is still set here." That makes the web number a manual step at every release, and it was last taken to 2.4.8. 2.4.9, 2.4.10 and 2.4.11 all shipped on web without it being raised, so `app` is 2.4.8 while `released` is 2.4.11, and the notes and art are selected by `latest`, which is 2.4.8. The fix is either to raise APP_LATEST_WEB to 2.4.11 and keep raising it, or better, remove the manual step: give storever.ts a web reader that fetches https://spheredex.app/app/sw.js (or index.html) and parses the build stamp, feed it in as live.web, and let the existing newest-wins branch at 2507 handle web like the two stores. The stamp is already published and machine readable (`BUILD = '2.4.11-2bcc275e'`).

**How it shows up**

A web user whose cached shell is 2.4.7 or older (the service worker is network-first, so this is a user who has not reloaded since 2.4.7). APP_VERSION="2.4.7", the server replies app="2.4.8". At src/paldeck.html:19411, verNum("2.4.8")=20408 > verNum("2.4.7")=20407, so offerUpdate fires and toasts "Version 2.4.8 is ready. Reload the page to get it." At 15140 behind=true, so ver becomes "2.4.8", notes come from updateNotesFor which returns the server's 2.4.8 bullets, and since that old build has no RELEASE_ART["2.4.8"] the art falls to _latestArt = UPDATE_2_4_8.webp. The Home carousel card reads "New update available / SphereDex 2.4.8 is here" with 2.4.8's three bullets and 2.4.8's banner, and the away panel adds the row "SphereDex 2.4.8 is available" (line 15635), while the build actually live on web is 2.4.11. The user is told to update to something three releases behind what they would get. Note the limit: a web user already on 2.4.11 sees nothing wrong, because behind evaluates false and featVersion returns their own version, and RELEASE_HIGHLIGHTS and RELEASE_ART both carry a 2.4.11 key, so the card uses the correct bundled notes and banner.

**Evidence**

```
$ curl ".../api/version?v=2.4.11&p=web"
{"app":"2.4.8","cards":468,"released":"2.4.11","notes":["Print your collection, share wants and spares, and track cards out for grading",...],"art":"https://spheredex.app/app/img/UPDATE_2_4_8.webp"}
$ curl ".../api/version?v=2.4.11&p=ios"
{"app":"2.4.11",...,"art":".../UPDATE_2_4_11.webp"}
$ curl ".../api/version?v=2.4.11"        # no p, falls back to APP_LATEST
{"app":"2.4.8",...}
src/index.ts:2505  const seen = platform === "ios" ? live?.ios : platform === "android" ? live?.android : null;
src/index.ts:2506  const detected = cleanVersion(seen?.v);
src/index.ts:2507  if (detected && (!floor || storeVerNum(detected) > storeVerNum(floor))) return detected;
$ grep -nE "web" src/storever.ts
232:// url is an in app route, never a website: a push that opens a browser is a push people turn off.
```

**Verifier correction, read this, it changed the scope**

The mechanism is exactly right, but the headline overstates the impact: no web user on the current build is affected, and the reachable trigger is much narrower than "web clients are told the newest build is three releases stale" implies.

What I confirmed as stated:
- <local path> is verbatim as quoted, with no guard in the surrounding context. `floor` is APP_LATEST_WEB for web, `seen` is hardcoded null for anything but ios/android, so `detected` is undefined and the 2507 newest-wins branch is dead for web.
- storever.ts genuinely has no web reader: `metaKey(platform: "ios" | "android")` (line 34) is typed to exclude web, and `releasedVersion` (lines 197-201) reads ios/android only. The only `web` grep hit is the unrelated line 232 comment.
- In the handler, both `notes` (index.ts:2579-2591) and `art` (2596) are keyed off `latest`, so the stale number drags 2.4.8's notes and banner with it.
- My own curl of the live worker reproduced the reporter's output exactly: p=web -> app 2.4.8 / 2.4.8 bullets / UPDATE_2_4_8.webp; p=ios and p=android -> 2.4.11; no p -> 2.4.8; released=2.4.11 in every case. And the web really is on 2.4.11 (sw.js `BUILD = '2.4.11-2bcc275e'`, index.html `APP_VERSION = "2.4.11"`).

Where the reporter overstates it. Three independent client guards neutralize this for every current web user, and I read each one:
1. src/paldeck.html:19411 `if(latest && verNum(latest) > verNum(APP_VERSION)) offerUpdate(latest)` - verNum("2.4.8")=20408 < verNum("2.4.11")=20411, so no toast.
2. featVersion (15025-15039) is driven by `released`, which is correctly 2.4.11 because releasedVersion reads the two stores; ...

---

### 22. The live version endpoint reports 2.4.8 as the latest build for the web channel while iOS and Android report 2.4.11

- **Severity:** low  **Lane:** new-code
- **Where:** `src/paldeck.html:19388`

**What is wrong**

The app sends its platform and takes j.app as the newest installable build, caching j.notes and j.art with it (lines 19388-19403). Queried live, p=ios and p=android both answer app 2.4.11 with the 2.4.11 notes and banner, but p=web answers app 2.4.8 with the 2.4.8 notes and UPDATE_2_4_8.webp, while released is 2.4.11 on all three. So the server's own reply is internally inconsistent: it says 2.4.11 is live on both stores and simultaneously that 2.4.8 is the newest web build. Visible damage today is limited, because featVersion returns the install's own 2.4.11 and RELEASE_HIGHLIGHTS["2.4.11"] wins over the cached server notes whenever the install is not behind, so an up-to-date web user still sees the right carousel lines. The stale value does leave the 2.4.8 lines and the 2.4.8 banner URL sitting in palvault-latest-notes and palvault-latest-art on web, which updateNotesFor would serve first for any version missing from RELEASE_HIGHLIGHTS, and it makes the server's per-version install accounting wrong for the web front. I could not read the deployed backend to tell whether the web value is a deliberate floor, so treat the severity as the lower bound. Flagging it because the standing rule from the 2.4.3 incident is to check the live /api/version rather than the repo; it is server state, not code from these 21 commits, so it probably belongs to the release lane.

**How it shows up**

A web user opens spheredex.app/app/ on 2.4.11. The version check stores _latestAppVersion 2.4.8, _latestNotes as the three 2.4.8 lines and _latestArt as UPDATE_2_4_8.webp in localStorage. The carousel still reads correctly because RELEASE_HIGHLIGHTS["2.4.11"] takes precedence, but the next release whose number is not added to RELEASE_HIGHLIGHTS (as happened with 2.4.9, which has release-notes/2.4.9.md but no RELEASE_HIGHLIGHTS or release-art entry) would fall through updateNotesFor to those cached 2.4.8 lines and announce the wrong release.

**Evidence**

```
curl -s "https://spheredex-backend.craigjayedit.workers.dev/api/version?v=2.4.11&p=<p>"
  p=ios     -> {'app': '2.4.11', 'released': '2.4.11', 'art': 'https://spheredex.app/app/img/UPDATE_2_4_11.webp'}
  p=android -> {'app': '2.4.11', 'released': '2.4.11', 'art': 'https://spheredex.app/app/img/UPDATE_2_4_11.webp'}
  p=web     -> {'app': '2.4.8',  'released': '2.4.11', 'art': 'https://spheredex.app/app/img/UPDATE_2_4_8.webp'}
and the no-parameter call returns the 2.4.8 notes:
  {"app":"2.4.8",...,"released":"2.4.11","notes":["Print your collection, share wants and spares, and track cards out for grading", ...],"art":".../UPDATE_2_4_8.webp"}
Client use, src/paldeck.html:19388-19402
    fetch(apiBase()+"/api/version?v="+encodeURIComponent(APP_VERSION)+"&p="+(isIosApp()?"ios":(isAndroidApp()?"android":"web")),{cache:"no-store"})
        var latest=j && j.app ? String(j.app) : "";
        if(latest){ _latestAppVersion = latest; if(notes && notes.length) _latestNotes = notes; ... localStorage.setItem("palvault-latest-notes", JSON.stringify(_latestNotes)); ... }
```

**Verifier correction, read this, it changed the scope**

The core fact is confirmed and I settled the question the reporter left open, but two parts of their write-up are wrong and one present-day effect is missing.

SETTLED (reporter could not read the backend): the web value is NOT a deliberate floor, it is a stale hand-set variable. <local path> latestForPlatform(): for web, floor = APP_LATEST_WEB || APP_LATEST and seen = null, with the comment "The web is published by a push, not by a store, so nothing detects it and it keeps its own var." wrangler.jsonc:62-65 sets APP_LATEST_WEB "2.4.7" under "Bump each one when that version is LIVE on that front." Live web is on 2.4.11 (curl https://spheredex.app/app/index.html -> APP_VERSION = "2.4.11"), so the deployed 2.4.8 is three releases behind its own documented contract. This is backend env state, not code from the 21 commits, so it belongs to the release lane.

WRONG: "it makes the server's per-version install accounting wrong for the web front." src/index.ts:2569-2571 bumps ver:<day>:<v> and verx:<day>:<platform>:<v> using v, the version the install itself reports, not latest. The digest reader at src/index.ts:2261-2267 selects ver:<day>:% and splits the version out of the key; nothing in the backend compares a tally against APP_LATEST_*. Web installs on 2.4.11 are counted as 2.4.11. APP_LATEST_WEB cannot affect the accounting at all.

UNDERSTATED GUARD: the stale 2.4.8 banner can never reach an up-to-date web user, and not only because of featVersion. src/paldeck.html:15159 is an explicit guard: if(!mapped && _latestArt && (behind || _latestAppVersion===ver)). With _latestAppVersion "2.4.8" and ver "2.4.11" both ...

---

## What the check could not cover

The per lane coverage self reports are kept out of this file because they quote local absolute paths. Ask Craig for them if you need to know what a lane did and did not read.

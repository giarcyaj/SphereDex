# Upcoming PalDex cards

This file is the contract for upcoming PalDex printings, including new cards for Pals with older prints. The app reads it live. For a text only reveal, update the JSON without editing the app bundles. When adding verified art, include the original image and refresh the offline copy as described below. Publishing an X post to News does not add it here. Verify each Pal against the official announcement before adding a record.

## Location and live URL

| | |
| --- | --- |
| Path in this repo | `docs/paldex/upcoming-cards.json` |
| Live URL | `https://spheredex.app/paldex/upcoming-cards.json` |

`docs/` is the GitHub Pages site for spheredex.app. A file at `docs/paldex/upcoming-cards.json` is served at `https://spheredex.app/paldex/upcoming-cards.json` once it is on `main`. Pages sends `Access-Control-Allow-Origin: *`, so the web app and the store WebViews can read it.

The app also ships a snapshot inside `src/paldeck.html` (`UPCOMING_CARDS_FALLBACK`) for offline use. Refresh this snapshot from the JSON when preparing a new app release. At launch and on resume the app checks the live feed. It compares `updated_at` across the bundle, the saved copy and the live feed so older data cannot overwrite a newer snapshot.

## Document

```json
{
  "updated_at": "2026-09-28T10:49:15Z",
  "entries": []
}
```

| Field | Where | Type | Rule |
| --- | --- | --- | --- |
| `updated_at` | top level | string | ISO 8601 UTC timestamp for the moment this file was last edited. Bump it on every change. |
| `entries` | top level | array | One object per official reveal. Order does not matter. Append new objects at the end. |
| `pal` | entry | string | PalDex name, exactly as in the app (`Anubis`, `Chillet Ignis`). Not a card subtitle. |
| `set` | entry | string | Set name shown on the tile, such as `Legends Awaken`. |
| `set_code` | entry | string | Product or card prefix, such as `EBP02` or `SS01`. Uppercase letters and digits. |
| `release_date` | entry | string | `YYYY-MM-DD`. The label hides once this date is in the past. |
| `card_name` | entry | string or null | Printed card name when official. `null` when only artwork was shown. Never guess. |
| `card_number` | entry | string or null | Printed number when official, such as `EBP02-049`. `null` when unknown. |
| `source_url` | entry | string | Absolute `https` URL of the official post or page. |
| `revealed_at` | entry | string | ISO 8601 timestamp of that post. |
| `art` | entry | optional object | `media` identifies the official image and `frame` locates the printed card within it. Omit until the art is verified. |

A row is a duplicate when `pal`, `set_code`, `card_number` (empty when null) and `source_url` are all the same. Two reveals of the same Pal are two rows when the post or the card number differs.

Leave out anything that is not a Pal. Do not add rumours. The app ignores a row that breaks this table.

## Pal picture

A PalDex tile always pictures the Pal, never the card. The card face shows on the small reveal button and in the sheet it opens. A Pal new to the feed therefore needs its render: run `python tools/fetch_pal_art.py`, size the new files with `python tools/normalise_pal_art.py PAL_<Name>.webp`, look at them, then add the new names to `PAL_ART` in `src/paldeck.html`. If the wiki has no render yet, list the Pal in `UPCOMING_WITHOUT_RENDER` in `tools/test_pal_art.cjs`, and its tile shows the set, date and card name as text.

## Reveal artwork

Use the official English announcement linked by `source_url`. Verify the name, number and parallel suffix on the image itself. A single post can show multiple Pals or several prints, so check which photo belongs to each row. Preserve the original Pocketpair / Bushiroad image and the link back to the post.

For example, the Shadowbeak standard print is the second photo of [the 24 December announcement](https://x.com/PalworldOCG_EN/status/2135918387318739001).

```json
{
  "art": {
    "media": "HaIUzWPbgAA8zDx",
    "frame": [1920, 1080, 270, 178, 518, 724]
  }
}
```

1. Store the original JPEG from the official photo URL at `docs/app/img/REVEAL_<media>.jpg`. The media ID is the filename stem of the attached photo, for example `HaIUzWPbgAA8zDx`. Keep it separate from the released card catalogue and scanner data.
2. Record the image width and height, followed by the left edge, top edge, width and height of the card face, all in pixels. Keep the full card in view, including the printed code. If the image or its frame is unknown, omit `art` and keep the text and source.
3. Refresh `UPCOMING_CARDS_FALLBACK` in `src/paldeck.html` with the updated JSON on one line. Run `python tools/rebuild.py` and commit the original and mirrored images with the source and bundles. The build checks all three copies.
4. Run `node --test tools/test_upcoming_cards.cjs`. In PalDex open Upcoming and check the face, print number and original link for every variant.

The app uses bundled images for the offline snapshot. An earlier build with artwork support can load new images from the SphereDex site after a feed update. The app never needs to load the image from X directly.

## How the tile uses it

The Upcoming filter lists Pals with a reveal whose `release_date` is today or later in UTC. The label `Card upcoming in <set>` names the soonest set. If the Pal has older cards, tapping this label opens its reveals while tapping the tile still opens missing cards. A Pal with no older cards opens its reveals directly. When a reveal has artwork, its card face shows on that label and in the sheet; the tile still pictures the Pal. If the reveals on screen have different dates, the label carries the date too. Selecting a print in the detail sheet changes the picture, card number and source link together.

The app retires the reveal after its release date or when that specific number enters the catalogue. If the number is unknown, it checks for the Pal in that set. A reveal never adds to catalogue, wishlist, ownership or completion totals.

# Winning tournament decks

`docs/paldex/tournament-decks.json` (live at `https://spheredex.app/paldex/tournament-decks.json`) holds the winning deck recipes from official events. The app loads it the same way as `upcoming-cards.json`: live file first, then the last saved copy, then the copy shipped in `src/paldeck.html` (`TOURNAMENT_DECKS_FALLBACK`).

Add an event by running `python tools/fetch_tournament_decks.py <event page URL> --held-date YYYY-MM-DD --held-date-source <URL>`. It reads every `data-recipe-id` on the official page, fetches each recipe's JSON and appends one object to `events`. Never type counts by guesswork. A deck the script cannot read is left out and printed on stderr, to be typed in by hand from the official page, and the script exits with status 1. On a re-run, a deck already saved for that event that fails to download keeps its saved copy unchanged, with a warning on stderr. A re-run also keeps the event's saved `date`, `date_kind` and `date_source`; pass `--held-date` and/or `--held-date-source` only to replace them.

| Field | Where | Rule |
| --- | --- | --- |
| `readme` | top level | What the file is and where it comes from. |
| `events` | top level | One object per event. Append new ones at the end. |
| `name`, `source_url` | event | Title and URL of the official deck recipe page. |
| `date`, `date_kind` | event | `YYYY-MM-DD`. `held` when a source states the day it was held (`date_source` names it), else `published` (the recipe page date). |
| `published` | event | Date shown on the recipe page. |
| `decks` | event | One object per transcribed deck. |
| `placement`, `player`, `deck_code` | deck | As printed on the recipe (`deck_code` only when given). |
| `source_id`, `source_url` | deck | Official recipe id and its JSON URL. |
| `cards` | deck | `{"number", "count", "zone"}` rows. `zone` is the official card type: `pal`, `structure`, `gear` or `event`. |

The card sheet shows `In N of M winning decks at official events`. N counts the decks that list the card (or its base card, for a parallel) in any zone, once per deck. M counts every deck in the file. A card in no deck shows nothing. A **Tournament staple** is a card in at least 25% of those decks and in at least 2 of them (`TOURNAMENT_STAPLE` in `src/paldeck.html`).

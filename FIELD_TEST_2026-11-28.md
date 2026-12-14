# Owner's phone-browser test — 25 findings (2026-11-28)

Source: the owner tested https://atewithme.com in the phone's browser on 2026-11-28. Status column is updated as items ship.
Each fix still follows branch → beta → tests → production and adds a section 18 row to the audit doc.

Legend: **Fix** = small bug, no design needed · **Build** = new behaviour, needs design/tests · **Design** = needs the owner's decision first · **Test** = verification job

| # | Finding (owner's words, shortened) | Kind | Notes from first look | Status |
|---|---|---|---|---|
| 1 | Voice to text misses accents, pronunciations, dialects | Build | Browser SpeechRecognition only; already on ROADMAP ("voice accuracy"). Quick win: let the person pick a language/dialect (e.g. English-India); real fix is server-side transcription | open |
| 2 | HEIC copied from iPhone to Mac → "format not supported"; same photo from the phone works | Fix | HEIC→JPEG conversion exists in js/labels.js (heic2any) | ✅ live 2026-12-06 (twenty-second release, audit row 18.84): the owner's original files (4 of 4 failed) carry "auxl"/"cdsc" links that the old libheif inside heic2any refuses; the app now retries once with those two link types renamed in a copy. All 4 real files convert; not tried on a phone (phones read HEIC themselves) |
| 3 | Text in a box does not wrap properly on the phone | Fix | Screenshot was mentioned but not attached | ✅ live 2026-12-06 (twenty-first release): fixed in the code (branch field-test-release-1): the "what made it so good" box now shows two lines so its hint wraps, and the password-confirm hint is shorter |
| 4 | AI photo reading is slow, then "Couldn't reach AI, Gemini took too long"; don't name the AI tool; fix the timeouts | Fix + Build | Wording is in supabase/functions/gemini-proxy/core.mjs (3 places, 504). Timeout cause to investigate (image size sent, model, retry, background fill-in) | ✅ live 2026-12-06 (twenty-first release): wording fixed in the code (no provider name shown). Timeouts still open: one real call on production took 32.7 s for a 4 KB text request, so the model is slow, not the photo; the proxy lets the app set nothing but the answer format, so the fix is server-side (lower the model's thinking level) = edge-function change, beta first |
| 5 | Photo's date and place not read from metadata (old photo shows as today; location asked for) | Build | Touches policy: reading a photo's embedded location must be in the privacy policy / DATA_MAP. iOS Safari often strips location from picked photos | ✅ live and switched on 2026-12-06 (twenty-third release; audit rows 18.82, 18.83; migration 065, everyone agrees to the new Terms version again). Owner objected to extra taps (2026-12-06), so it now fills in the date (new entry, day not chosen) and the place (entry with no place) at once, with a one-tap Undo; it only offers "Use this date" / "Use this place" where it would overwrite something the person entered. The place is named by Apple Maps (Apple devices) or Google Maps (Android), OpenStreetMap as the fall-back (audit row 18.86). Not tried on a real phone |
| 6 | "Who made it" shows "Something Else", should read "Someone else" | Fix | The shared "Something else" free-text option in js/capture.js (single-choice groups) | ✅ live 2026-12-06 (twenty-first release): fixed in the code: reads "Someone else" in Who made it |
| 7 | "Gulab Jamun Muffin" not split into Gulab Jamun + Muffin from the central library; user must be able to edit | Build | Ties to the food ontology; ROADMAP | open |
| 8 | Same for recipes: show the canonical recipe, let the user modify | Build | As 7 | open |
| 9 | If they say they watched YouTube / a food channel, ask for the URL | Build | Small; trigger on the text | open |
| 10 | Food item → disable "drink", and vice versa | Fix | | open |
| 11 | Half-star ratings (2.5, 3.5, 4.5), max 5 | Build | js/capture.js stars are whole numbers; check the stored rating column/constraints (may need a migration) | open |
| 12 | After "Skip" in the cleanup screen, go back to My entries | Fix | | ✅ live 2026-12-06 (twenty-first release): fixed in the code: Skip and Merge on the clean-up page remember the choice and return to My entries when nothing is left |
| 13 | Review-cleanups badge should vanish by itself once handled | Fix | | ✅ live 2026-12-06 (twenty-first release): fixed in the code: a skipped group no longer counts for the banner on My entries |
| 14 | Food graph on the phone cannot be panned, only zoomed | Fix | js/graph-view.js | ✅ live 2026-12-06 (twenty-first release): fixed in the code: a drag on a node now pans/pinches like the empty space (taps still select) |
| 15 | Graph nodes and edges: rethink what to show and how | Design | | open |
| 16 | Graph at hundreds/thousands of entries | Design | Grouping, limits, search | open |
| 17 | "AI insights" on the graph page: needed? we already have one elsewhere | Design | Recommend removing the duplicate once checked | ✅ live 2026-12-06 (twenty-first release): checked: "What your graph noticed" is rule-based (taste match, friend-loved places with Want to try, signature dishes) and is kept; the separate "✨ AI Insights / Generate Insights" block on Stats (sent the whole journal to the AI, generic output) is removed in the code, per the owner's decision |
| 18 | Why can the knowledge-graph nodes be moved? | Design | Recommend locking them | ✅ live 2026-12-06 (twenty-first release): done in the code: nodes are locked (owner agreed) |
| 19 | Encourage logging; special incentive for adding ingredients and recipes (fuel for the ontology) | Design | | open |
| 20 | Is the restaurant name picked from photo metadata or GPS? (thought not) | Build | | open |
| 21 | Exact dish name from the restaurant's published menu; what the restaurant says it contains, spice level, veg/non-veg/vegan, calories | Build | External data; licensing/scraping to be checked | open |
| 22 | Trips section not fully tested | Test | | open |
| 23 | "What to try" recommendations from friends and groups plus own entries not tested | Test | | open |
| 24 | "Where should we eat" from other users / inner circle: only name + count, nothing to open; show circle vs other user, their rating and why/what they liked, and what was ordered | Build | Privacy rules for sharing apply | ✅ live 2026-12-06 (twenty-first release): circle part built in the code, not deployed: each place opens to show the dish, stars, who and why (what they liked, their note) for every meal in your circle, with the two best dishes on the closed card and a source badge on every card. **Other 8w/me households part is on hold by the owner's choice (2026-11-30): it waits for the food ontology (see below).** |
| 25 | "Your patterns": only Mon/Wed/Fri shown, first column cut off, marks drawn past the end of the months | Fix | | ✅ live 2026-12-06 (twenty-first release): fixed in the code: the month names and the squares now share the same columns (before, the names used a narrower column width than the squares, so on a phone the squares ran far past the month names) |

## Decisions and notes from the owner (2026-11-28)

- #24: show what people ordered. Without it the recommendation is useless. Build: dishes shown per place, marked circle vs other user, with star rating and the reason if given. Privacy default proposed: dish names and ratings may be shown for other users without a name; a person's free-text reason is shown only for inner circle unless that person chose to share publicly (to be confirmed against the privacy policy before building).
- #18 agreed (nodes locked). #17: check first, remove if nothing great (done, see table).
- #10: no food/drink toggle exists in the app today (only an optional "And to drink?" text on the dish sheet); need the owner to say where it was seen.
- #2: the HEIC sample arrived through chat already converted to JPEG with no metadata, so it could not reproduce the error. 2026-12-06: the owner pointed to the original .heic files in Downloads on this Mac; they reproduce it and the cause is found and fixed in the code (audit row 18.84).
- #7, #8, #20, #21: owner asked which free "gold standard" food database to use; answer given in chat (FoodOn + Wikidata + Open Food Facts taxonomies + USDA FoodData Central; check licences first).

### #24 follow-up, 2026-11-29: the "other households" part is not built yet, and why
- Owner confirmed the default (dish names + ratings for other users, no names; free-text reasons for the inner circle only).
- Checked before building: the Privacy Policy and the data map say nothing about other households seeing aggregated place ratings (migration 011 already does this), and the Terms allow showing your content to the people you choose to share with. Showing a dish and rating from one household to strangers is a wider use than the policy describes, so it needs the owner's decision (and probably a policy sentence and a new Terms version) before any database change.
- Today's numbers (production and beta, counts only): 6 places are logged by 3+ households; 48 dishes at those places; 4 of them logged by 2 households; none by 3. A floor of 3 households per dish would show nothing today; a floor of 2 would show 4 dishes; no floor shows 48 single-household dishes, which is the option closest to publishing one family's journal. Free text in `food` can also hold personal words, which a floor of 2+ households filters out.
- Not building the rating-with-reason for strangers: there is no "share publicly" setting, and none will be invented.

### #24 decision, 2026-11-30: wait for the food ontology (owner chose option 2)
- The "other 8w/me households" part is **not built and not scheduled** until dishes can be matched across households. With a floor of 3 households per dish nothing shows today (0 dishes); matching "Gulab Jamun Muffin", "gulab jamun" and the like to one canonical dish is what makes dishes pile up to 3.
- That matching is the food-ontology work in the knowledge-graph chat (branch `parked/kg-food-ontology`, migrations 058-060, parked, beta only). It is the same work as #7 and #8, and it is where #20 and #21 (restaurant and menu details) belong. This chat does not touch it.
- When the ontology is live: floor of 3 households per dish, dish name and star rating only, no free text, plus a Privacy Policy sentence and a new Terms version (four places must agree). Migration number to be taken at that time (061 is free today).
- Nothing else changes now: the circle part stays as built and is deployed with Release 1 when the owner says "deploy".

### Extra finding, 2026-12-06: the "Here" button left no place (Chilly Paneer, 2 December)
- The owner's entry kept showing "Here"; the iPhone Journal app found the restaurant on its own. A read-only look at production showed the entry saved with no place, address or position at all, so the lookup never answered, and its failure message was out of sight (it went to a status line under the writing box while the Where sheet was open).
- Even a lookup that works returns the building or road, not the restaurant (OpenStreetMap's ordinary answer). Live since 2026-12-06 (twenty-second release, audit row 18.85): each failure says what to do (iPhone: Settings, Privacy & Security, Location Services, Safari Websites), the wait is 20 s, and the editor asks for the nearest named place first.
- Open: why the owner's lookup failed that day is not known (the phone's location permission for the browser is the likely cause); try Here again on the phone now that it is live. Since the twenty-third release (2026-12-06, audit row 18.86) the place is named by Apple Maps on Apple devices and Google Maps on Android; Apple's keys are set on production, Google's is not yet; no real look-up has been made yet, so try Here at a restaurant on the phone.

## Release status, 2026-12-06
Field-test release 1 and the circle part of #24 went live in the twenty-first release (9b147a7); #2 (HEIC) and the "Here" finding went live in the twenty-second (5f81ce7); #5 (photo date and place, now switched on) and the Apple/Google place names (audit row 18.86) in the twenty-third. Still open: #1, #4, #7-#11, #15, #16, #19-#23; #24 other-households waits for the food ontology.

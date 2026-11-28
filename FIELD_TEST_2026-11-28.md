# Owner's phone-browser test — 25 findings (2026-11-28)

Source: the owner tested https://atewithme.com in the phone's browser on 2026-11-28. Status column is updated as items ship.
Each fix still follows branch → beta → tests → production and adds a section 18 row to the audit doc.

Legend: **Fix** = small bug, no design needed · **Build** = new behaviour, needs design/tests · **Design** = needs the owner's decision first · **Test** = verification job

| # | Finding (owner's words, shortened) | Kind | Notes from first look | Status |
|---|---|---|---|---|
| 1 | Voice to text misses accents, pronunciations, dialects | Build | Browser SpeechRecognition only; already on ROADMAP ("voice accuracy"). Quick win: let the person pick a language/dialect (e.g. English-India); real fix is server-side transcription | open |
| 2 | HEIC copied from iPhone to Mac → "format not supported"; same photo from the phone works | Fix | HEIC→JPEG conversion exists in js/labels.js (heic2any); needs the failing file to reproduce | open (need file) |
| 3 | Text in a box does not wrap properly on the phone | Fix | Screenshot was mentioned but not attached | open (need screenshot) |
| 4 | AI photo reading is slow, then "Couldn't reach AI, Gemini took too long"; don't name the AI tool; fix the timeouts | Fix + Build | Wording is in supabase/functions/gemini-proxy/core.mjs (3 places, 504). Timeout cause to investigate (image size sent, model, retry, background fill-in) | open |
| 5 | Photo's date and place not read from metadata (old photo shows as today; location asked for) | Build | No EXIF reading exists in js/. Touches policy: reading a photo's embedded location must be in the privacy policy / DATA_MAP. iOS Safari often strips location from picked photos | open |
| 6 | "Who made it" shows "Something Else", should read "Someone else" | Fix | The shared "Something else" free-text option in js/capture.js (single-choice groups) | open |
| 7 | "Gulab Jamun Muffin" not split into Gulab Jamun + Muffin from the central library; user must be able to edit | Build | Ties to the food ontology; ROADMAP | open |
| 8 | Same for recipes: show the canonical recipe, let the user modify | Build | As 7 | open |
| 9 | If they say they watched YouTube / a food channel, ask for the URL | Build | Small; trigger on the text | open |
| 10 | Food item → disable "drink", and vice versa | Fix | | open |
| 11 | Half-star ratings (2.5, 3.5, 4.5), max 5 | Build | js/capture.js stars are whole numbers; check the stored rating column/constraints (may need a migration) | open |
| 12 | After "Skip" in the cleanup screen, go back to My entries | Fix | | open |
| 13 | Review-cleanups badge should vanish by itself once handled | Fix | | open |
| 14 | Food graph on the phone cannot be panned, only zoomed | Fix | js/graph-view.js | open |
| 15 | Graph nodes and edges: rethink what to show and how | Design | | open |
| 16 | Graph at hundreds/thousands of entries | Design | Grouping, limits, search | open |
| 17 | "AI insights" on the graph page: needed? we already have one elsewhere | Design | Recommend removing the duplicate once checked | open |
| 18 | Why can the knowledge-graph nodes be moved? | Design | Recommend locking them | open |
| 19 | Encourage logging; special incentive for adding ingredients and recipes (fuel for the ontology) | Design | | open |
| 20 | Is the restaurant name picked from photo metadata or GPS? (thought not) | Build | | open |
| 21 | Exact dish name from the restaurant's published menu; what the restaurant says it contains, spice level, veg/non-veg/vegan, calories | Build | External data; licensing/scraping to be checked | open |
| 22 | Trips section not fully tested | Test | | open |
| 23 | "What to try" recommendations from friends and groups plus own entries not tested | Test | | open |
| 24 | "Where should we eat" from other users / inner circle: only name + count, nothing to open; show circle vs other user, their rating and why/what they liked (not what was ordered) | Build | Privacy rules for sharing apply | open |
| 25 | "Your patterns": only Mon/Wed/Fri shown, first column cut off, marks drawn past the end of the months | Fix | | open |

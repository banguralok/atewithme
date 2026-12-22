# Hacker News (Show HN): rules, and how 8w/me measures up

Prepared 2026-12-22 for the owner's review. Nothing here has been posted, and nothing in the app was changed for it.

## 1. What this is based on

I fetched and read these pages in full on 2026-12-22 (all public, no login needed). The rules below are paraphrased from them, not copied. If a rule matters to you, read the page itself.

| Page | Address |
|---|---|
| Guidelines | https://news.ycombinator.com/newsguidelines.html |
| Show HN rules | https://news.ycombinator.com/showhn.html |
| FAQ | https://news.ycombinator.com/newsfaq.html |
| Show HN tips (a moderator's comment, linked from the Show HN page, edited 2026-03-28) | https://news.ycombinator.com/item?id=22336638 |
| Formatting | https://news.ycombinator.com/formatdoc |

**Not stated on any of those pages, so I have not guessed it:**
- The maximum title length. It is widely believed to be 80 characters, but the submit page needs a login, so I could not read it. Check the form when you are signed in.
- Whether a brand-new account is limited in what it can post, and the exact "small points threshold" for reaching the Show page. The FAQ says "small" and gives no number.
- How the anti-abuse software or ranking decides anything. The FAQ lists the factors (flags, anti-abuse software, overheated-discussion demotion, account or site weighting, moderator action) but not how they work.
- The best day or time to post. HN publishes no rule on it.

## 2. The rules that apply to you (with what each means for 8w/me)

### What qualifies as a Show HN
1. It must be something you made, that people can **try**. Landing pages, sign-up pages, newsletters, lists, blog posts and fundraisers are not allowed as Show HN.
2. It should be **non-trivial** and personal to you. Explain how and why you made it.
3. You must have worked on it personally, and you must be **around to discuss it** in the thread.
4. It need not look slick. Early-stage is fine.
5. Make it **easy to try, ideally with no sign-up or email step**. The moderator's tips add: HN users get annoyed when asked to sign up, wait for a confirmation email and jump through hoops.
6. If it is not ready for people to try, wait and post when it is.
7. The title starts with "Show HN".
8. A new version or small upgrade is not enough for another Show HN. A major overhaul is probably fine. Reposting a new release should happen at most once or twice a year, with a comment linking the earlier thread and saying what changed.

### Titles and submissions
- No capital-letter shouting, exclamation marks, or praise of your own work in the title.
- Do not put the site's name in the title (HN shows the site name beside it).
- No gratuitous numbers ("10 ways...").
- Submit the original source, not a write-up about it.
- Add [video] or [pdf] to the title if the link is one of those.
- In a text submission you cannot make a link. To add your story, submit the link and write the backstory as a comment (the tips say your text normally shows at the top of a Show HN with a link, but if not, add it as the first comment; either is fine).
- Do not post on HN to ask or tell the moderators something. Email hn@ycombinator.com instead.
- **Do not delete and repost.** Deletion is only for things that should not have been submitted.
- Reposts: allowed in small numbers only if the story got no significant attention in about a year; otherwise they are buried as duplicates.

### Promotion and votes (the rules most likely to hurt a launch)
- **Do not ask anyone to upvote or comment.** Not friends, not family, not users. This is stated in the guidelines, the Show HN page and the FAQ. The FAQ says they penalise or ban submissions, accounts and sites that break it.
- **No booster comments** from friends or fans. Real, interesting comments from them are fine; promotional ones are treated as spam and readers spot them.
- Do not use HN mainly for promotion. Posting your own work part of the time is fine; the account should mostly be curiosity.
- The moderator's tip: do not make your username the name of your company or project. Use something that shows a person is here, not a brand.
- Optional, from the same tip: put an email address in your profile so moderators can contact you and send a repost invite.
- Do not accuse others of astroturfing or shilling in comments. Email hn@ycombinator.com if you suspect abuse.

### Generated text (new, and strict)
- The guidelines say do not put generated text in HN posts, and do not automate posting.
- The moderator's tip (2026-03-28 edit) goes further: **write everything by hand. No LLM may generate any of it, not even to edit, polish or spruce up**, because readers are very sensitive to it right now. Using LLMs for your work is fine; using them for text you post is not.
- The comment guidelines say the same for comments: no generated or AI-edited text.
- **What this means for me:** I will not write or edit your title, your first comment or your replies. I can supply facts, a checklist and answers to technical questions, which you then write up yourself in your own words.

### Content of your first comment (from the tips)
- Say plainly what the project is and does. Without this the thread becomes "I can't tell what this is".
- Give the backstory: how you came to build it, and what is different about it.
- Drop anything that sounds like marketing or sales. Use factual, direct language. Personal stories and technical detail work well.
- Link earlier HN threads if relevant.

### In the thread (comments)
- Be kind; no snark; answer curiously; no name-calling. The Show HN page adds that people sharing work deserve respect, and commenters should ask out of curiosity, not cross-examine.
- Reply to the strongest reading of a comment, assume good faith, and do not argue about voting or ask "did you read it".
- Comments close after two weeks.
- If a comment is abusive, flag it; do not feed it.
- Throwaway accounts are acceptable for sensitive information only, not as a routine.

## 3. How 8w/me measures up today (checked against the repo)

| Requirement | What is true now | Verdict |
|---|---|---|
| Try it without barriers | Home page and app are blocked outside 9 countries (US, Canada, UK, Australia, Switzerland, India, Singapore, Malaysia, UAE) with a "not available in your country yet" page (release notes, "Where 8w/me is offered"; enforced by `netlify/edge-functions/country-gate.js`). Anyone reading from outside those nine countries (for example, continental Europe) gets the block page, not the app. I have no figures on where HN's readers are, so I do not claim how many that is. | **Blocker** |
| No sign-up or email steps | Sign-up needs an email, password, confirmed email, a tick that you are 18 or older, and a tick agreeing to the Terms (`login.html`). | **Blocker** (HN says "ideally" none) |
| A public demo | The seeded demo (about 1,200 invented meals, no login, no network) exists only on your Mac: `python3 scripts/dev-server.py 5174 --demo`. It has no public address. | Not available yet |
| Hosted beta as a fallback | `https://beta--atewithme.netlify.app` returns 404 (Netlify branch deploys not enabled); it also needs a test login. | Not usable |
| Something people can "hold in their hands" | The iPhone app is live in the App Store (version 1.0.1; 1.0.2 is pending your upload). Android is not built. | Fine for iPhone only |
| Non-trivial, personal | Yours to explain. The repo shows about 69 migrations, a full test suite, an iPhone app and a food graph, so it is not a one-off. | Fine |
| Around to discuss it | Your commitment, not mine. Plan hours when you can answer. | Open |
| AI disclosure | Privacy page states the Gemini features run only on button press and send your text (and photo if allowed) to Google. | Ready |
| Legal entity | Terms and Privacy name ATEWITHME, New Jersey, United States. | Ready |
| Source code | README shows a clone address on GitHub. I did not check whether the repository is public. Readers will ask. | Owner to confirm |

## 4. Open decisions for you (I have not made any of them)

1. **How will HN readers try it without a barrier?** Options, none done: (a) a public, no-login demo with invented data; (b) lifting the country block for the day; (c) a video plus the App Store link only. Option (c) would not meet the "make it easy to try" rule as well. (b) changes a legal and product decision you recorded earlier.
2. **Which account posts it?** A personal username, not "atewithme". A very new account that only posts its own project fits poorly with the "not primarily promotion" rule; the pages give no minimum, so I cannot say how it will be treated.
3. **Who answers the thread, and when?** Pick a window when you can reply for several hours.
4. **Is the source repository public?** If not, expect "is it open source?" in the first comments.
5. **Does the launch wait for 1.0.2?** The Show HN rule says small upgrades do not count, but the first Show HN is fine whichever version is live.

## 5. Not HN rules, my judgment about what readers may probe

Label: opinion, not from HN's pages.
- Where the data goes (Supabase, Google Gemini), what is stored, and whether you can export or delete it (the app has a delete-account page).
- Why a food journal needs sign-in, and why only nine countries.
- Whether traffic from the front page could hit limits: per-user AI cap, email sign-up sending limits, hosting plan limits. **I have not tested this and did not check today's limits.** Nothing may be load-tested on production; any test would be on the beta stage.

## 6. Checklist before you post (tick each yourself)

- [ ] Read the Show HN page and the tips comment again on the day, in case they changed.
- [ ] A way to try it without signing up is live and tested by someone outside the country gate.
- [ ] Title is "Show HN: ..." with a plain description, no capitals for emphasis, no exclamation mark, no praise, no site name, and fits the length shown in the form.
- [ ] URL submitted (not text); backstory ready to paste as the first comment if it does not appear at the top.
- [ ] Title and comment written by you, with no LLM help of any kind, including editing.
- [ ] Posting account is a person's name, with an email in the profile if you wish.
- [ ] Nobody has been asked to vote or comment. Friends and family are not sent the link with a request.
- [ ] You are free to reply promptly for the first several hours.
- [ ] You will not delete and repost if it sinks. If it gets no attention, wait and ask the moderators by email about a repost invite.
- [ ] Replies are kind, curious and written by hand.

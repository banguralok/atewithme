# Fonts

Self-hosted copies of the three typefaces the site uses. They are the same variable font files, split by
character range, that Google Fonts served to browsers before (so nothing looks different); they are served from
this site so visitors' browsers no longer contact Google, and the Content-Security-Policy needs no font origin.

| Family | Use | Licence |
|---|---|---|
| Sora | headings (display) | SIL Open Font License 1.1 |
| Geist | body text | SIL Open Font License 1.1 |
| Geist Mono | labels and numbers | SIL Open Font License 1.1 |

Source: https://fonts.google.com (Sora, Geist, Geist Mono), retrieved 2026-10-20 as woff2.
The licence permits using and redistributing the fonts with a project, including on a website; it does not permit
selling the font files on their own. `css/fonts.css` holds the `@font-face` rules; to add a weight or a language
range, regenerate it from the Google Fonts stylesheet and download the new files here.

// The one place text is made safe to put inside HTML. Every page script that builds markup from text a person (or
// anyone they share with) typed -- a dish name, a note, a display name, a caption -- goes through these two
// functions, so there is exactly one implementation to get right (audit item 7.7). Before this there were 21
// copies of it, in three slightly different versions, and one of them did not encode quote marks.
//
//   escapeHtml(value)  the text, safe both as page content and inside a quoted attribute (title="...", value="...",
//                      data-x="..."): & < > " ' are encoded. null and undefined become an empty string; anything
//                      else is turned into text first, so 0 and false show as "0" and "false".
//   escapeUrl(value)   a web address that is safe to use as href/src: only http(s) addresses survive (a
//                      javascript:, data: or vbscript: address becomes an empty string), and what is returned is
//                      already escaped for an attribute.
//
// Loaded before every other app script. tests/no-unescaped-html.test.mjs fails if a page script builds markup from
// a value that is neither escaped, a number, nor on the reviewed list of values that are safe by construction.
function escapeHtml(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeUrl(value) {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim()) ? escapeHtml(value.trim()) : '';
}

// The order of an entry's photos (audit item 1.9). The first photo is the cover: it is the picture on the entry's card in the journal,
// on a trip page and on a share card. Until now it was always whichever photo was added first. The Photos sheet of the entry editor
// now lets the person make another photo the cover, or move a photo earlier or later. This file only works out the new order; it
// never changes a photo itself (its caption, its stored file and its small copy all travel with it).
const AteWithMePhotoOrder = (() => {
  // A new list with the item at `from` taken out and put at `to`. An index outside the list changes nothing.
  function move(list, from, to) {
    const out = Array.isArray(list) ? list.slice() : [];
    const ok = (i) => Number.isInteger(i) && i >= 0 && i < out.length;
    if (!ok(from) || !ok(to) || from === to) return out;
    const [item] = out.splice(from, 1);
    out.splice(to, 0, item);
    return out;
  }

  // Makes the photo at `index` the cover (the first), keeping the others in the order they had.
  function makeCover(list, index) {
    return move(list, index, 0);
  }

  return { move, makeCover };
})();

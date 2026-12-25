// Searches the docs in the browser, from search-index.js, which the build writes. Nothing is sent
// anywhere. Every word of the query must appear in a section; sections whose heading or page title
// has the words come first.
(function () {
  var index = window.SEARCH_INDEX || [];
  var params = new URLSearchParams(window.location.search);
  var query = (params.get('q') || '').trim();
  var input = document.getElementById('search-page-q');
  var status = document.getElementById('search-status');
  var list = document.getElementById('search-results');
  if (input) input.value = query;
  if (!query || !list) return;

  var words = query.toLowerCase().split(/\s+/).filter(Boolean);
  var results = [];
  for (var i = 0; i < index.length; i++) {
    var entry = index[i];
    var heading = entry.heading.toLowerCase();
    var title = entry.title.toLowerCase();
    var text = entry.text.toLowerCase();
    var all = heading + ' ' + title + ' ' + text;
    var score = 0;
    var every = true;
    for (var w = 0; w < words.length; w++) {
      var word = words[w];
      if (all.indexOf(word) < 0) {
        every = false;
        break;
      }
      if (heading.indexOf(word) >= 0) score += 10;
      if (title.indexOf(word) >= 0) score += 5;
      score += Math.min(text.split(word).length - 1, 5);
    }
    if (every) results.push({ entry: entry, score: score });
  }
  results.sort(function (a, b) {
    return b.score - a.score;
  });
  results = results.slice(0, 30);

  status.textContent =
    results.length === 0
      ? 'Nothing matches “' + query + '”. Try fewer or shorter words.'
      : results.length + (results.length === 1 ? ' section matches' : ' sections match') + ' “' + query + '”.';

  results.forEach(function (result) {
    var entry = result.entry;
    var item = document.createElement('li');
    var link = document.createElement('a');
    link.href = entry.page + (entry.anchor ? '#' + entry.anchor : '');
    link.textContent = entry.heading === entry.title ? entry.title : entry.heading + ' — ' + entry.title;
    item.appendChild(link);
    var snippet = document.createElement('p');
    snippet.textContent = excerpt(entry.text, words[0]);
    item.appendChild(snippet);
    list.appendChild(item);
  });

  /** About 160 characters of the text, around the first match. */
  function excerpt(text, word) {
    var at = text.toLowerCase().indexOf(word);
    var start = Math.max(0, at - 60);
    var part = text.slice(start, start + 160);
    return (start > 0 ? '…' : '') + part + (start + 160 < text.length ? '…' : '');
  }
})();

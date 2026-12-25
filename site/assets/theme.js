// Runs in <head>, before the page is drawn. Without JavaScript the page follows the system's light or
// dark setting, and search is hidden; with it, search is shown and a button switches the theme.
(function () {
  var root = document.documentElement;
  var KEY = 'ds-scanner-docs-theme';
  root.classList.remove('no-js');
  var saved = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch (e) {
    // Storage can be blocked; the system's setting still applies.
  }
  if (saved === 'light' || saved === 'dark') root.setAttribute('data-theme', saved);

  function current() {
    var set = root.getAttribute('data-theme');
    if (set) return set;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  document.addEventListener('DOMContentLoaded', function () {
    var slot = document.getElementById('theme-slot');
    if (!slot) return;
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'theme-toggle';
    function label() {
      var dark = current() === 'dark';
      button.textContent = dark ? 'Light theme' : 'Dark theme';
      button.setAttribute('aria-label', dark ? 'Switch to the light theme' : 'Switch to the dark theme');
    }
    button.addEventListener('click', function () {
      var next = current() === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      try {
        localStorage.setItem(KEY, next);
      } catch (e) {
        // Not saved; it still applies to this page.
      }
      label();
    });
    label();
    slot.appendChild(button);
  });
})();

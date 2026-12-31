(function() {
  const saved = localStorage.getItem('mw3-theme');
  if (saved) document.documentElement.setAttribute('data-theme', saved);
  const btn = document.getElementById('theme-toggle');
  if (btn) btn.onclick = () => {
    const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', cur);
    localStorage.setItem('mw3-theme', cur);
  };
  const input = document.getElementById('search');
  const box = document.getElementById('search-results');
  let idx = null;
  if (input && box) {
    input.addEventListener('input', async () => {
      const q = input.value.trim().toLowerCase();
      if (!q) { box.style.display = 'none'; box.innerHTML = ''; return; }
      if (!idx) {
        try { idx = await (await fetch('search-index.json')).json(); } catch { idx = []; }
      }
      const hits = idx.filter(x => x.title.toLowerCase().includes(q) || x.text.toLowerCase().includes(q)).slice(0, 8);
      box.style.display = 'block';
      box.innerHTML = hits.length
        ? hits.map(h => '<a href="' + h.slug + '">' + h.title + '</a>').join('')
        : '<span>검색 결과 없음</span>';
    });
  }
})();

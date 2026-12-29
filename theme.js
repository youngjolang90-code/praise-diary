// 화면 색. 고른 색은 이 기기의 브라우저에 기억합니다.
window.DIARY_THEME = (() => {
  const COLORS = [['green', '초록', '#EDF4F1'], ['rose', '장미', '#FAF1F3'], ['blue', '파랑', '#EFF3FA'], ['violet', '보라', '#F4F1FA'], ['brown', '갈색', '#F7F2EC']];
  const valid = c => COLORS.some(([id]) => id === c);
  function get() {
    let c = null;
    try { c = localStorage.getItem('diary-color'); } catch {}
    if (valid(c)) return c;
    c = (window.DIARY_CONFIG || {}).color;
    return valid(c) ? c : 'green';
  }
  function show(c) {
    document.documentElement.dataset.color = c;
    const m = document.querySelector('meta[name=theme-color]');
    if (m) m.content = COLORS.find(([id]) => id === c)[2];
  }
  function set(c) {
    if (!valid(c)) return;
    try { localStorage.setItem('diary-color', c); } catch {}
    show(c);
  }
  show(get());
  return { COLORS, get, set };
})();

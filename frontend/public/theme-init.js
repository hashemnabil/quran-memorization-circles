(function () {
  var mode = 'system';
  try { var stored = localStorage.getItem('qc.theme'); if (stored === 'light' || stored === 'dark') mode = stored; } catch (_) {}
  var dark = mode === 'dark' || mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  document.documentElement.style.backgroundColor = dark ? '#101c20' : '#f5f1e8';
  var meta = document.querySelector('meta[name="theme-color"]');
  if ((location.pathname === '/' || location.pathname === '/login') && !window.Capacitor?.isNativePlatform?.()) {
    var onboardingDone = false;
    try { onboardingDone = localStorage.getItem('qc.onboarding.completed') === '1'; } catch (_) {}
    if (!onboardingDone || location.pathname === '/login') {
      var photo = document.createElement('link');
      photo.rel = 'preload';
      photo.as = 'image';
      photo.fetchPriority = 'high';
      photo.href = '/onboarding/school-' + (onboardingDone ? '3' : '7') + (matchMedia('(max-width: 640px)').matches ? '-compact' : '') + '.webp';
      document.head.appendChild(photo);
    }
  }
  if (meta) meta.content = dark ? '#101c20' : '#f5f1e8';
})();

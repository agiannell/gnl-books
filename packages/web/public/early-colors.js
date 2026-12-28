(() => {
  let stored = null;
  try {
    stored = localStorage.getItem('family-library-colors');
  } catch {
    // Blocked storage: follow the device.
  }
  const dark = stored === 'dark' || (stored !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  const background = dark ? '#111110' : '#f9f9f8';
  document.documentElement.style.backgroundColor = background;
  document.querySelector('meta[name="theme-color"]').setAttribute('content', background);
})();

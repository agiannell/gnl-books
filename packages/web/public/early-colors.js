(() => {
  let stored = null;
  try {
    stored = localStorage.getItem('family-library-colors');
  } catch {
    // Blocked storage: follow the device.
  }
  const dark = stored === 'dark' || (stored !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  document.documentElement.style.backgroundColor = dark ? '#111110' : '#f9f9f8';
})();

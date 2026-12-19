/** Đăng ký service worker (chỉ ở bản build) để app Home Screen mở được khi offline. */
export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  const register = () => {
    try {
      navigator.serviceWorker.register(new URL('sw.js', document.baseURI)).catch(() => {});
    } catch {
      /* bỏ qua */
    }
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

/** true khi đang chạy như app Home Screen (standalone) thay vì trong tab Safari. */
export function isStandalone(): boolean {
  return (
    (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches) ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

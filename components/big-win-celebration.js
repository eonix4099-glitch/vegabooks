(function () {
  let activeResolver = null;
  let activeTimeout = null;

  function createSparks(container) {
    container.replaceChildren();
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) return;

    const palette = ['#fff1bd', '#f3d299', '#ff87b7', '#72d9bf', '#87b8ff', '#d4b1ff'];
    const count = window.innerWidth < 600 ? 12 : 20;
    for (let i = 0; i < count; i++) {
      const spark = document.createElement('span');
      spark.className = 'win-celebration-spark';
      spark.style.setProperty('--spark-size', `${4 + (i % 5) * 2}px`);
      spark.style.setProperty('--spark-color', palette[i % palette.length]);
      spark.style.setProperty('--spark-duration', `${1.7 + (i % 4) * 0.35}s`);
      spark.style.setProperty('--spark-delay', `${(i % 7) * 0.16}s`);
      spark.style.setProperty('--spark-x', `${-90 + Math.random() * 180}px`);
      spark.style.setProperty('--spark-y', `${-150 - Math.random() * 180}px`);
      spark.style.left = `${8 + Math.random() * 84}%`;
      spark.style.top = `${55 + Math.random() * 28}%`;
      container.appendChild(spark);
    }
  }

  function closeOverlay(toast) {
    if (activeTimeout) window.clearTimeout(activeTimeout);
    activeTimeout = null;
    toast.classList.add('is-exiting');
    window.setTimeout(() => {
      toast.classList.add('hidden');
      toast.classList.remove('is-exiting', 'big-win-celebration');
      toast.querySelector('.win-celebration-rays')?.remove();
      toast.querySelector('.win-celebration-sparks')?.remove();
      const resolver = activeResolver;
      activeResolver = null;
      if (resolver) resolver();
    }, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 240);
  }

  function show(options) {
    const toast = document.getElementById(options.toastId || 'winToast');
    if (!toast) return Promise.resolve();

    if (activeResolver) {
      window.clearTimeout(activeTimeout);
      activeResolver();
      activeResolver = null;
    }

    return new Promise((resolve) => {
      activeResolver = resolve;
      toast.classList.remove('hidden', 'is-exiting');
      toast.classList.add('big-win-celebration');
      toast.setAttribute('role', 'dialog');
      toast.setAttribute('aria-modal', 'false');
      toast.setAttribute('aria-label', `${options.title || 'Win'} ${options.amount || ''}`);

      if (!toast.querySelector('.win-celebration-rays')) {
        const rays = document.createElement('div');
        rays.className = 'win-celebration-rays';
        rays.setAttribute('aria-hidden', 'true');
        toast.prepend(rays);
      }

      if (!toast.querySelector('.win-celebration-sparks')) {
        const sparks = document.createElement('div');
        sparks.className = 'win-celebration-sparks';
        sparks.setAttribute('aria-hidden', 'true');
        toast.appendChild(sparks);
        createSparks(sparks);
      }

      let dismiss = toast.querySelector('.win-celebration-dismiss');
      if (!dismiss) {
        dismiss = document.createElement('button');
        dismiss.type = 'button';
        dismiss.className = 'win-celebration-dismiss';
        dismiss.textContent = 'Continue';
        toast.querySelector('.win-toast-card')?.appendChild(dismiss);
      }
      dismiss.onclick = () => closeOverlay(toast);

      window.setTimeout(() => {
        if (dismiss.isConnected) dismiss.focus({ preventScroll: true });
      }, 80);
      document.addEventListener('visibilitychange', function resumeCelebration() {
        if (document.visibilityState === 'visible') {
          document.removeEventListener('visibilitychange', resumeCelebration);
          closeOverlay(toast);
        }
      });
      const hold = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? Math.min(options.holdMs || 900, 240)
        : options.holdMs || 1750;
      activeTimeout = window.setTimeout(() => closeOverlay(toast), hold);
    });
  }

  window.BigWinCelebration = Object.freeze({ show });
})();

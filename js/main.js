document.addEventListener('DOMContentLoaded', () => {
  const logo = document.getElementById('logo-cut');
  if (logo) {
    logo.addEventListener('click', () => {
      // brief visual feedback
      logo.style.transform = 'scale(0.94)';
      setTimeout(() => {
        logo.style.transform = '';
      }, 150);
    });
  }

  document.querySelectorAll('.patch').forEach(patch => {
    patch.addEventListener('click', () => {
      const anim = patch.dataset.anim;
      if (!anim) return;
      // restart the animation
      patch.style.animation = 'none';
      void patch.offsetWidth; // force reflow
      patch.style.animation = '';
    });
  });
});

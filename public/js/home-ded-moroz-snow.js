(async () => {
  const media = document.querySelector('.home-hero__media--native');
  if (!media) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches && !media.dataset.winterMotionEnabled) {
    await new Promise(resolve => media.addEventListener('winter:enable-motion', resolve, {once: true}));
  }

  const canvas = document.createElement('canvas');
  canvas.className = 'winter-snow-canvas';
  canvas.dataset.snowBuild = 'radial-drift-v4';
  canvas.setAttribute('aria-hidden', 'true');
  media.append(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const flakes = [];
  const radius = 96;
  const debug = { flakeCount: 0, gustEnergy: 0, touchCount: 0, gustMaxSpeed: 0, maxDisplacement: 0, affectedFlakes: 0 };
  window.winterDebug = debug;
  let width = 0;
  let height = 0;
  let pointer;
  let previousTime = 0;

  function newFlake(scatter) {
    const near = Math.random() ** 2.4;
    return {
      x: Math.random() * width,
      y: scatter ? Math.random() * height : -8 - Math.random() * 48,
      depth: near,
      size: .43 + near * 1.62 + Math.random() * .22,
      fall: 13 + near * 36 + Math.random() * 12,
      phase: Math.random() * Math.PI * 2,
      spin: .5 + Math.random() * 1.5,
      tint: Math.random(),
      driftX: 0,
      driftY: 0
    };
  }

  function resize() {
    const rect = media.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    width = rect.width;
    height = rect.height;
    pointer = undefined;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = 2 * Math.max(165, Math.min(330, Math.round(width * height / 3800)));
    flakes.length = 0;
    for (let i = 0; i < count; i++) flakes.push(newFlake(true));
    debug.flakeCount = flakes.length;
  }

  function disturb(clientX, clientY, touch) {
    const rect = canvas.getBoundingClientRect();
    const point = {x: clientX - rect.left, y: clientY - rect.top};
    if (point.x < 0 || point.x > width || point.y < 0 || point.y > height) {
      releasePointer();
      return;
    }
    if (touch) debug.touchCount++;
    pointer = {...point, lastMove: performance.now()};
  }

  function releasePointer() {
    if (pointer) pointer.lastMove = Math.min(pointer.lastMove, performance.now() - 150);
  }

  window.addEventListener('mousemove', event => {
    disturb(event.clientX, event.clientY, false);
  }, {passive: true, capture: true});
  media.closest('.home-hero').addEventListener('touchstart', event => {
    const finger = event.touches[0];
    if (finger) disturb(finger.clientX, finger.clientY, false);
  }, {passive: true, capture: true});
  window.addEventListener('touchmove', event => {
    const finger = event.touches[0];
    if (finger) disturb(finger.clientX, finger.clientY, true);
  }, {passive: true, capture: true});
  window.addEventListener('blur', releasePointer);
  document.addEventListener('mouseleave', releasePointer);
  window.addEventListener('touchend', releasePointer, {passive: true});
  window.addEventListener('touchcancel', releasePointer, {passive: true});

  function draw(flake) {
    const fade = Math.min(1, Math.max(0, (height - flake.y) / (height * .22)));
    ctx.globalAlpha = fade * (.31 + flake.depth * .22 + flake.tint * .19);
    ctx.fillStyle = flake.tint > .32 ? '#eef4ff' : '#f8ead8';
    ctx.save();
    ctx.translate(flake.x + flake.driftX, flake.y + flake.driftY);
    ctx.rotate(flake.phase);
    const r = flake.size;
    ctx.beginPath();
    if (r < .75) {
      ctx.ellipse(0, 0, r * 1.12, r * .78, 0, 0, Math.PI * 2);
    } else {
      ctx.moveTo(-r * .95, -.12);
      ctx.lineTo(-r * .18, -r * .72);
      ctx.lineTo(r * .83, -r * .26);
      ctx.lineTo(r * .52, r * .71);
      ctx.lineTo(-r * .35, r * .63);
      ctx.closePath();
    }
    ctx.fill();
    ctx.restore();
  }

  function pointerStrength(now) {
    if (!pointer) return 0;
    const time = Math.max(0, Math.min(1, (now - pointer.lastMove - 150) / 420));
    return 1 - time * time * (3 - 2 * time);
  }

  function animate(now) {
    const dt = previousTime ? Math.min(.035, (now - previousTime) / 1000) : .016;
    previousTime = now;
    ctx.clearRect(0, 0, width, height);

    const strength = pointerStrength(now);
    const ease = 1 - Math.exp(-6.5 * dt);
    debug.gustEnergy = strength;
    debug.gustMaxSpeed = 0;
    debug.maxDisplacement = 0;
    debug.affectedFlakes = 0;
    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];
      f.phase += f.spin * dt;
      let targetX = 0;
      let targetY = 0;
      if (strength > 0) {
        const dx = f.x - pointer.x;
        const dy = f.y - pointer.y;
        const distance = Math.hypot(dx, dy);
        if (distance < radius) {
          const falloff = 1 - (distance / radius) ** 2;
          const displacement = (34 + f.depth * 8) * strength * falloff ** 2 / Math.max(distance, 14);
          targetX = dx * displacement;
          targetY = dy * displacement;
        }
      }
      const stepX = (targetX - f.driftX) * ease;
      const stepY = (targetY - f.driftY) * ease;
      const step = Math.hypot(stepX, stepY);
      const smoothStep = step > 105 * dt ? 105 * dt / step : 1;
      f.driftX += stepX * smoothStep;
      f.driftY += stepY * smoothStep;
      const distance = Math.hypot(f.driftX, f.driftY);
      debug.gustMaxSpeed = Math.max(debug.gustMaxSpeed, dt ? step * smoothStep / dt : 0);
      debug.maxDisplacement = Math.max(debug.maxDisplacement, distance);
      if (distance > 4) debug.affectedFlakes++;
      f.x += (4 + Math.sin(f.phase) * (4 + f.depth * 8)) * dt;
      f.y += f.fall * dt;
      if (f.y > height + 12 || f.x < -18 || f.x > width + 18) {
        flakes[i] = newFlake(false);
      } else {
        draw(f);
      }
    }
    requestAnimationFrame(animate);
  }

  new ResizeObserver(resize).observe(media);
  resize();
  requestAnimationFrame(animate);
})();

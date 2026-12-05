(async () => {
  const media = document.querySelector('.home-hero__media--native');
  const canvas = document.querySelector('#winter-native-frame');
  if (!media || !canvas) return;
  const visual = media.querySelector('.winter-native-visual') || media;
  const ctx=canvas.getContext('2d',{alpha:false});
  if (!ctx) return;
  const scene=media.closest('.home-hero');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const button = scene.querySelector('.winter-motion-toggle');
    if (!button) return;
    button.hidden = false;
    await new Promise(resolve => button.addEventListener('click', () => {
      media.dataset.winterMotionEnabled = 'true';
      media.dispatchEvent(new Event('winter:enable-motion'));
      button.hidden = true;
      resolve();
    }, {once: true}));
  }
  const load=url=>new Promise((resolve,reject)=>{
    const img=new Image(); img.onload=()=>resolve(img); img.onerror=reject; img.src=url;
  });
  fetch(media.dataset.motionManifest || 'assets/native/motion.json').then(response=>{
    if (!response.ok) throw Error('Motion atlas unavailable');
    return response.json();
  }).then(async data=>{
    const narrow = matchMedia('(max-width: 900px)');
    const idleOnTouch = matchMedia('(max-width: 900px) and (hover: none)');
    const layout = narrow.matches ? data.mobile : data.desktop;
    const sheets = [];
    const loadSheet = async (file, index) => { sheets[index] = await load(file); };
    if (narrow.matches) {
      const neutralSheet = Math.floor(data.neutral / layout.capacity);
      await loadSheet(layout.files[neutralSheet], neutralSheet);
      void Promise.allSettled(layout.files.map((file, index) => index === neutralSheet ? null : loadSheet(file, index)));
    } else {
      await Promise.all(layout.files.map(loadSheet));
    }
    const count = data.angles.length;
    const wrap = frame => ((frame % count)+count)%count;
    const circular = (from,to)=>((to-from+count*1.5)%count)-count/2;
    const firstAngle = data.angles[0];
    const direction = Math.sign(data.angles[count - 1]-firstAngle) || 1;
    const angles = data.angles.map(value => direction*(value-firstAngle));
    const response = 10;
    const maxRate = 43;
    let target=data.neutral, position=target, speed=0, last=0, lastFrame=-1, lastInput=0, pointer=0;
    const started = performance.now();
    let xAlignment;
    function updateAlignment(){
      xAlignment=parseFloat(getComputedStyle(visual).getPropertyValue('--winter-frame-x'))/100;
      lastFrame=-1;
    }
    updateAlignment();
    narrow.addEventListener('change',updateAlignment);
    const geometry=()=>{
      const area=visual.getBoundingClientRect();
      const scale=Math.max(area.width/layout.width,area.height/layout.height);
      const w=layout.width*scale,h=layout.height*scale;
      return {area,x:(area.width-w)*xAlignment,y:(area.height-h)*.5,w,h};
    };
    function aim(clientX,clientY){
      const g=geometry();
      const x=g.area.left+g.x+g.w*data.anchor.x,y=g.area.top+g.y+g.h*data.anchor.y;
      const dx=clientX-x,dy=clientY-y;
      lastInput=performance.now();
      if(Math.hypot(dx,dy)<42)return;
      const degrees=Math.atan2(-dy,dx)*180/Math.PI;
      const goal=((direction*(degrees-firstAngle)%360)+360)%360;
      for(let index=0;index<count;index++){
        const nextAngle=angles[index+1]??360;
        if(goal<=nextAngle){
          const span=nextAngle-angles[index];
          target=wrap(index+(span>.01?(goal-angles[index])/span:0));
          break;
        }
      }
      pointer++;
    }
    function render(frame){
      const g=geometry();
      const dpr=Math.min(devicePixelRatio||1,2);
      const w=Math.round(g.area.width*dpr), h=Math.round(g.area.height*dpr);
      if(!w||!h)return;
      if(w!==canvas.width||h!==canvas.height){canvas.width=w;canvas.height=h;lastFrame=-1;}
      if(frame===lastFrame)return;
      lastFrame=frame;
      const tile=frame%layout.capacity;
      const image=sheets[Math.floor(frame/layout.capacity)];
      ctx.setTransform(dpr,0,0,dpr,0,0);
      ctx.drawImage(image,(tile%layout.cols)*layout.width,Math.floor(tile/layout.cols)*layout.height,
        layout.width,layout.height,g.x,g.y,g.w,g.h);
      if(!canvas.classList.contains('is-ready'))canvas.classList.add('is-ready');
    }
    function animate(now){
      const dt=last?Math.min(.022,(now-last)/1000):0;
      last=now;
      if (!lastInput || now - lastInput > 5200) {
        const idleStart = lastInput ? lastInput + 5200 : started;
        const idleOffset = idleOnTouch.matches ? 7 * Math.sin((now - idleStart) * .00125) : 0;
        target = wrap(data.neutral + idleOffset);
      }
      const error=circular(target,position);
      if(Math.abs(error)<.025&&Math.abs(speed)<.06){
        position=target;
        speed=0;
      }else if(dt){
        const carry=speed+response*error;
        const decay=Math.exp(-response*dt);
        const offset=(error+carry*dt)*decay-error;
        const movement=Math.max(-maxRate*dt,Math.min(maxRate*dt,offset));
        const nextPosition = wrap(position + movement);
        const nextFrame = wrap(Math.round(nextPosition));
        if (sheets[Math.floor(nextFrame / layout.capacity)]) {
          speed=offset===movement?(speed-response*carry*dt)*decay:movement/dt;
          position=nextPosition;
        } else {
          speed = 0;
        }
      }
      render(wrap(Math.round(position)));
      window.nativeWinterDebug={frame:lastFrame,target,pointer,frames:count};
      requestAnimationFrame(animate);
    }
    const aimTouch = event => {
      const touch = event.touches[0];
      if (touch) aim(touch.clientX, touch.clientY);
    };
    scene.addEventListener('pointermove', event => {
      if (event.pointerType !== 'touch') aim(event.clientX, event.clientY);
    }, {passive: true});
    scene.addEventListener('touchstart', aimTouch, {passive: true});
    scene.addEventListener('touchmove', aimTouch, {passive: true});
    requestAnimationFrame(animate);
  }).catch(()=>{});
})();

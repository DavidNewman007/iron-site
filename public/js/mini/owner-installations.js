import {installationLink,isSafariPage} from './install-link.js?v=3012work2';
// Keep signed links out of persistent storage. Give the active anchor its
// temporary href only within the original tap, without an async round trip.
export function privatePanel({host,banner,load,open,onChange}){
  let pending=false,denied=false,owner=false,until=0;
  let managing=false,uncertain=false,selection=false;
  let active=[],qrDialog=null;
  const make=(tag,cls,label)=>{
    const el=document.createElement(tag);el.className=cls;
    if(label!=null)el.textContent=label;
    return el;
  };
  function showQr(entry){
    if(qrDialog||pending||denied||uncertain||!isSafariPage(entry.url))return;
    const modal=make('dialog','reviewQrDialog');
    qrDialog=modal;
    const caption=[entry.name,entry.variant,entry.exporter].filter(Boolean).join(' · ');
    const top=make('div','reviewQrTop');
    const title=make('h2','',caption);
    title.id='reviewQrTitle';modal.setAttribute('aria-labelledby',title.id);
    const close=make('button','','×');close.type='button';close.setAttribute('aria-label','Закрыть QR-код');
    close.onclick=()=>dismiss();
    top.append(title,close);
    const box=make('div','reviewQrBox');
    const remaining=make('p','reviewQrTime');
    const update=make('button','reviewQrUpdate','Обновить QR-код');update.type='button';
    const hint=make('p','reviewNote','Наведите камеру второго iPhone и откройте ссылку в Safari. Telegram на нём не нужен.');
    modal.append(top,hint,box,remaining,update,make('p','reviewNote','Показывайте код только на своих устройствах.'));
    let timer,deadline=until;
    function tick(){
      const seconds=Math.floor((deadline-Date.now())/1000);
      if(seconds<1){
        clearInterval(timer);box.replaceChildren();box.hidden=true;
        remaining.textContent='Срок действия кода истёк.';return;
      }
      remaining.textContent='Осталось '+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
    }
    function draw(item){
      clearInterval(timer);box.replaceChildren();box.hidden=true;
      const bits=item?.qr;
      const size=Math.sqrt(bits?.length||0);
      if(!isSafariPage(item?.url)||size<21||size>177||!Number.isInteger(size)||(size-21)%4||!/^[01]+$/.test(bits)){
        remaining.textContent=item?.paused?'Выдача на паузе.':'Ссылка недоступна. Обновите код.';return;
      }
      const canvas=make('canvas','');
      canvas.setAttribute('aria-label','QR-код · '+caption);
      canvas.width=canvas.height=(size+8)*8;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.fillStyle='#000';
      for(let y=0;y<size;y++)for(let x=0;x<size;x++){
        if(bits[y*size+x]==='1')ctx.fillRect((x+4)*8,(y+4)*8,8,8);
      }
      box.append(canvas);box.hidden=false;
      deadline=until;
      timer=setInterval(tick,1000);tick();
    }
    update.onclick=async()=>{
      if(pending||denied)return;
      clearInterval(timer);box.replaceChildren();box.hidden=true;
      update.disabled=true;remaining.textContent='Обновляем ссылку…';
      const fresh=await refresh(true);
      if(!modal.open)return;
      if(!fresh){
        remaining.textContent=denied?'Откройте мини-приложение заново.':'Проверьте интернет и повторите.';
      }else draw(active.find(row=>row.appId===entry.appId&&row.variant===entry.variant&&row.exporter===entry.exporter));
      update.disabled=denied;
    };
    function dismiss(){
      clearInterval(timer);
      box.replaceChildren();
      if(modal.open)modal.close();
      modal.remove();
      if(qrDialog===modal)qrDialog=null;
      window.removeEventListener('pagehide',dismiss);
    }
    modal.onclose=dismiss;
    modal.onclick=e=>{
      if(e.target!==modal)return;
      const r=modal.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dismiss();
    };
    window.addEventListener('pagehide',dismiss);
    document.body.append(modal);modal.showModal();draw(entry);
    if(Date.now()>=until)update.click();
  }
  function expire(){
    active=[];until=0;
    host.replaceChildren(make('p','reviewNote','Время проверки истекло. Закройте мини-приложение и откройте IRON RuStore заново из бота.'));
    onChange();
  }
  function display(data,keepDeadline=false){
    const comparing=selection===true,happ=selection==='happ',imazing=selection==='imazing';
    active=data.items;
    if(!keepDeadline)until=Date.now()+Math.max(1,data.ttl-15)*1000;
    host.hidden=false;banner.hidden=true;
    const head=make('div','reviewHead');
    head.append(make('strong','','Проверка запуска'),make('span','','Только вам'));
    const note=make('p','reviewNote',imazing?
      'Откройте каждое приложение один раз. Отметьте, появился ли запрос Apple, заполнен ли адрес или приложение закрылось. Нажмите «Отмена». Пароль и код не вводите.':happ?
      'Тот же файл iMazing, что при установке через 3uTools. Для проверки выберите другой iPhone без установленного Happ. Если появится окно Apple, проверьте адрес и нажмите «Отмена».':comparing?
      'Один аккаунт, одна сборка. Сравните, заполнен ли адрес при первом запуске. Нажмите «Отмена», пароль не вводите. Не заменяйте рабочее приложение.':
      'Открывайте по одному. Если iPhone запросит вход, проверьте адрес и нажмите «Отмена». Пароль и код не вводите.');
    const status=make('p','reviewStatus');status.role='status';
    const fragment=document.createDocumentFragment();
    const explanation=make('p','reviewNote','Пауза закрывает все ранее выданные ссылки профиля. При возобновлении вы получите новые. Уже скачанные файлы останутся на устройствах.');
    fragment.append(head);
    if((data.canCompare||data.canImazing||data.canHapp)&&!managing){
      const modes=make('div','reviewModes');
      const choices=[[false,data.canImazing?'Архив':'Три приложения']];
      if(data.canImazing)choices.push(['imazing','iMazing']);
      if(data.canCompare)choices.push([true,'Сравнить IPA']);
      if(data.canHapp){choices.push(['happ','Happ']);modes.classList.add('withHapp')}
      for(const [mode,label] of choices){
        const pick=make('button','',label);pick.type='button';
        pick.setAttribute('aria-pressed',String(mode===selection));
        pick.onclick=()=>{if(mode!==selection&&!pending&&!uncertain)refresh(true,null,mode)};
        modes.append(pick);
      }
      fragment.append(modes);
    }
    if(comparing||happ){
      const a=active[0];
      fragment.append(make('strong','reviewPairTitle',a.name+' '+a.version+' · сборка '+a.build));
      if(managing)explanation.textContent='Один личный профиль для Happ и обоих вариантов ЛУКОЙЛ. Пауза закроет все три ссылки. После возобновления старые ссылки останутся закрытыми.';
    }
    if(imazing&&managing)explanation.textContent='Одна пауза для обоих экспортов iMazing и архивного VLC с этого аккаунта. Ранее выданные ссылки закроются.';
    fragment.append(managing?explanation:note);
    for(const entry of ((comparing||imazing)&&managing?active.slice(0,1):active)){
      const row=make('div','reviewRow');
      const icon=imazing?make('span','reviewPairIcon',managing?'iM':String(active.indexOf(entry)+1)):
        comparing?make('span','reviewPairIcon',managing?'AB':entry.variant):make('img','');
      if(!comparing&&!imazing){
        icon.alt='';icon.width=44;icon.height=44;
        if(Number.isSafeInteger(entry.appId))icon.src='/assets/mini/'+entry.appId+([650377962,6746188973].includes(entry.appId)?'.png':'.jpg');
      }
      const info=make('div','reviewInfo');
      const title=imazing&&managing?entry.profile:managing&&(happ||comparing)?'Happ и ЛУКОЙЛ':comparing?entry.exporter:entry.name;
      info.append(make('strong','',title),make('span','reviewSource',imazing?'iMazing · '+entry.version:entry.profile),
        make('span','reviewSize','iOS '+entry.minIos+'+ · '+Math.round(entry.bytes/1000000)+' МБ'));
      const direct=installationLink(entry.manifestUrl);
      const backup=isSafariPage(entry.url);
      if(managing){
        const toggle=make('button','reviewToggle',entry.locked?'Закрыто':entry.paused?'Возобновить':'На паузу');
        toggle.type='button';
        toggle.disabled=entry.locked||uncertain;
        toggle.setAttribute('aria-label',toggle.textContent+' · '+entry.profile);
        toggle.dataset.paused=String(entry.paused);
        info.lastChild.textContent=entry.locked?'Ограничено на сервере':entry.paused?'Выдача на паузе':'Выдача включена';
        toggle.onclick=()=>refresh(true,{appId:entry.appId,revision:entry.revision,paused:!entry.paused});
        row.append(icon,info,toggle);fragment.append(row);
        continue;
      }
      const launch=make(direct?'a':'button','reviewGo',direct?'Скачать':backup?'В Safari':'Недоступно');
      if(comparing&&direct)launch.textContent+=' '+entry.variant;
      if(!direct&&!backup&&entry.paused)launch.textContent='На паузе';
      launch.setAttribute('aria-label',launch.textContent+' · '+title);
      const help=make('div','reviewHelp');help.hidden=true;
      const viaSafari=make('button','reviewSafari','Открыть в Safari');viaSafari.type='button';
      viaSafari.onclick=()=>{
        if(uncertain||pending)return;
        if(Date.now()>=until){refresh(true);return}
        try{
          if(!open(entry.url))throw Error();
          status.textContent=title+' · подтвердите установку в Safari.';
        }catch{status.textContent='Не удалось открыть Safari. Обновите ссылки и повторите.'}
      };
      if(direct){
        launch.href='#appReview';launch.rel='noopener noreferrer';launch.target='_blank';
        launch.onclick=event=>{
          if(uncertain||pending){event.preventDefault();return}
          if(Date.now()>=until){event.preventDefault();refresh(true);return}
          for(const old of host.querySelectorAll('.reviewHelp'))old.hidden=true;
          status.textContent='';
          help.hidden=false;
          if(comparing)status.textContent='Выбрана копия '+entry.variant+' · '+entry.exporter;
          launch.href=direct;
          setTimeout(()=>{launch.href='#appReview'},0);
        };
        help.append(make('span','','Подтвердите установку на iPhone. Если окно не появилось, попробуйте через Safari.'));
        if(backup)help.append(viaSafari);
      }else{
        launch.type='button';launch.disabled=!backup;launch.onclick=viaSafari.onclick;
      }
      row.append(icon,info,launch);fragment.append(row,help);
      if((comparing||happ||imazing)&&backup){
        const actions=make('div','reviewSend');
        const copy=make('button','','Скопировать ссылку');
        const share=make('button','','Поделиться');
        const label=entry.name+(entry.variant?' '+entry.variant+' · '+entry.exporter:'');
        const feedback=make('span','reviewDelivery');feedback.role='status';
        const ready=()=>{
          if(uncertain||pending)return false;
          if(Date.now()>=until){refresh(true);return false}
          return true;
        };
        share.type=copy.type='button';
        copy.setAttribute('aria-label','Скопировать ссылку · '+label);
        share.setAttribute('aria-label','Поделиться · '+label);
        copy.onclick=async()=>{
          if(!ready())return;
          feedback.replaceChildren();
          try{
            await navigator.clipboard.writeText(entry.url);
            feedback.textContent='Ссылка скопирована. Откройте в Safari на своём iPhone.';
          }catch{
            if(!actions.isConnected||!ready())return;
            const field=make('input','reviewManualCopy');
            field.readOnly=true;field.autocomplete='off';field.value=entry.url;
            field.setAttribute('aria-label','Временная ссылка · '+label);
            feedback.append('Выделите ссылку и нажмите «Скопировать».',field);
            field.focus();field.select();
            setTimeout(()=>{if(field.isConnected)feedback.replaceChildren()},Math.min(30000,Math.max(0,until-Date.now())));
          }
        };
        share.onclick=async()=>{
          if(!ready())return;
          feedback.replaceChildren();
          try{
            await navigator.share({title:label,url:entry.url});
          }catch(e){
            if(e?.name!=='AbortError')feedback.textContent='Здесь недоступно меню отправки. Нажмите «Скопировать ссылку».';
          }
        };
        const qr=make('button','reviewQr','QR-код');
        qr.type='button';qr.setAttribute('aria-label','QR-код · '+label);
        qr.onclick=()=>showQr(entry);
        if(entry.qr)actions.append(qr);
        if(typeof navigator.share==='function')actions.append(share);
        if(entry.qr)copy.textContent='Копировать';
        actions.append(copy,feedback);
        fragment.append(actions);
      }
    }
    if(!managing&&(comparing||happ||imazing)&&active.some(a=>isSafariPage(a.url))){
      const time=new Date(until).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
      fragment.append(make('p','reviewNote','Передавайте только на свой iPhone. До '+time+' файл доступен любому, у кого есть ссылка.'));
    }
    const renew=make('button','reviewRenew','Обновить ссылки');renew.type='button';
    renew.onclick=()=>refresh(true);
    const tools=make('div','reviewTools');
    tools.append(renew);
    if(active.every(item=>typeof item.paused==='boolean'&&Number.isSafeInteger(item.revision))){
      const manage=make('button','reviewManage',managing?'К установке':'Защита');
      manage.type='button';
      manage.disabled=uncertain;
      manage.onclick=()=>{
        if(pending||uncertain)return;
        managing=!managing;
        display(data,true);
        if(Date.now()>=until)refresh(true);
      };
      tools.append(manage);
    }
    fragment.append(status,tools);
    host.replaceChildren(fragment);onChange();
  }
  async function refresh(force=false,control=null,mode=selection){
    if(denied||pending||(!force&&(qrDialog||owner&&Date.now()<until)))return;
    pending=true;
    const status=host.querySelector('.reviewStatus');
    const actionButtons=host.querySelectorAll('.reviewToggle,.reviewManage');
    if(control){
      actionButtons.forEach(b=>b.disabled=true);
      host.setAttribute('aria-busy','true');
    }
    if(status)status.textContent=control?'Проверяем доступ…':'Проверяем ссылки…';
    try{
      const data=await load(owner,control,mode);
      if(!data){denied=true;if(owner)expire();return}
      const again=mode===selection&&force&&Date.now()>=until;
      selection=mode;
      owner=true;uncertain=false;display(data);
      const current=host.querySelector('.reviewStatus');
      if(data.stale)current.textContent='Настройки уже изменились. Показано текущее состояние.';
      else if(control){
        const item=active.find(x=>x.appId===control.appId);
        if(!item||item.paused!==control.paused||item.revision<=control.revision)throw Error();
        current.textContent=item.name+(item.paused?' · выдача остановлена. Старые ссылки закрыты.':' · выдача возобновлена. Старые ссылки остаются закрыты.');
      }else if(again)current.textContent=managing?'Состояние обновлено.':'Ссылки обновлены. Нажмите «Скачать».';
      return true;
    }catch{
      const current=host.querySelector('.reviewStatus');
      if(control){
        uncertain=true;
        host.querySelectorAll('.reviewToggle,.reviewManage').forEach(b=>b.disabled=true);
        host.querySelectorAll('.reviewSize').forEach(s=>s.textContent='Проверка не завершена');
      }
      if(current)current.textContent=uncertain?'Состояние неизвестно. Нажмите «Обновить ссылки».':'Не удалось обновить ссылки. Проверьте соединение и повторите.';
    }finally{pending=false;host.removeAttribute('aria-busy')}
  }
  return {refresh,includes:id=>active.some(entry=>entry.appId===id)};
}

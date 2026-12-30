import {installationLink,isSafariPage} from './install-link.js?v=3012pair1';
// Keep signed links out of persistent storage. Give the active anchor its
// temporary href only within the original tap, without an async round trip.
export function privatePanel({host,banner,load,open,onChange}){
  let pending=false,denied=false,owner=false,until=0;
  let managing=false,uncertain=false,comparing=false;
  let active=[];
  const make=(tag,cls,label)=>{
    const el=document.createElement(tag);el.className=cls;
    if(label!=null)el.textContent=label;
    return el;
  };
  function expire(){
    active=[];until=0;
    host.replaceChildren(make('p','reviewNote','Время проверки истекло. Закройте мини-приложение и откройте IRON RuStore заново из бота.'));
    onChange();
  }
  function display(data){
    active=data.items;
    until=Date.now()+Math.max(1,data.ttl-15)*1000;
    host.hidden=false;banner.hidden=true;
    const head=make('div','reviewHead');
    head.append(make('strong','','Проверка запуска'),make('span','','Только вам'));
    const note=make('p','reviewNote',comparing?
      'Один аккаунт, одна сборка. Сравните, заполнен ли адрес при первом запуске. Нажмите «Отмена», пароль не вводите. Не заменяйте рабочее приложение.':
      'Открывайте по одному. Если iPhone запросит вход, проверьте адрес и нажмите «Отмена». Пароль и код не вводите.');
    const status=make('p','reviewStatus');status.role='status';
    const fragment=document.createDocumentFragment();
    const explanation=make('p','reviewNote','Пауза закрывает все ранее выданные ссылки профиля. При возобновлении вы получите новые. Уже скачанные файлы останутся на устройствах.');
    fragment.append(head);
    if(data.canCompare&&!managing){
      const modes=make('div','reviewModes');
      for(const [mode,label] of [[false,'Три приложения'],[true,'Сравнить IPA']]){
        const pick=make('button','',label);pick.type='button';
        pick.setAttribute('aria-pressed',String(mode===comparing));
        pick.onclick=()=>{if(mode!==comparing&&!pending&&!uncertain)refresh(true,null,mode)};
        modes.append(pick);
      }
      fragment.append(modes);
    }
    if(comparing){
      const a=active[0];
      fragment.append(make('strong','reviewPairTitle',a.name+' '+a.version+' · сборка '+a.build));
      if(managing)explanation.textContent='У обеих копий один личный профиль. Пауза закроет ссылки A и B. Старые ссылки после возобновления останутся закрытыми.';
    }
    fragment.append(managing?explanation:note);
    for(const entry of (comparing&&managing?active.slice(0,1):active)){
      const row=make('div','reviewRow');
      const icon=comparing?make('span','reviewPairIcon',managing?'AB':entry.variant):make('img','');
      if(!comparing){
        icon.alt='';icon.width=44;icon.height=44;
        if(Number.isSafeInteger(entry.appId))icon.src='/assets/mini/'+entry.appId+(entry.appId===650377962?'.png':'.jpg');
      }
      const info=make('div','reviewInfo');
      const title=comparing?(managing?'Обе копии':entry.exporter):entry.name;
      info.append(make('strong','',title),make('span','reviewSource',entry.profile),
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
        const previous=until;
        display(data);
        until=previous;
        if(Date.now()>=until)refresh(true);
      };
      tools.append(manage);
    }
    fragment.append(status,tools);
    host.replaceChildren(fragment);onChange();
  }
  async function refresh(force=false,control=null,mode=comparing){
    if(denied||pending||(!force&&owner&&Date.now()<until))return;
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
      const again=mode===comparing&&force&&Date.now()>=until;
      comparing=mode;
      owner=true;uncertain=false;display(data);
      const current=host.querySelector('.reviewStatus');
      if(data.stale)current.textContent='Настройки уже изменились. Показано текущее состояние.';
      else if(control){
        const item=active.find(x=>x.appId===control.appId);
        if(!item||item.paused!==control.paused||item.revision<=control.revision)throw Error();
        current.textContent=item.name+(item.paused?' · выдача остановлена. Старые ссылки закрыты.':' · выдача возобновлена. Старые ссылки остаются закрыты.');
      }else if(again)current.textContent=managing?'Состояние обновлено.':'Ссылки обновлены. Нажмите «Скачать».';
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

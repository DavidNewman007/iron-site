import {installationLink,isSafariPage} from './install-link.js?v=2912direct1';
// Keep signed links out of persistent storage. Give the active anchor its
// temporary href only within the original tap, without an async round trip.
export function privatePanel({host,banner,load,open,onChange}){
  let pending=false,denied=false,owner=false,until=0;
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
    const note=make('p','reviewNote','Открывайте по одному. Если iPhone запросит вход, проверьте адрес и нажмите «Отмена». Пароль и код не вводите.');
    const status=make('p','reviewStatus');status.role='status';
    const fragment=document.createDocumentFragment();
    fragment.append(head,note);
    for(const entry of active){
      const row=make('div','reviewRow');
      const icon=make('img','');icon.alt='';icon.width=44;icon.height=44;
      if(Number.isSafeInteger(entry.appId))icon.src='/assets/mini/'+entry.appId+(entry.appId===650377962?'.png':'.jpg');
      const info=make('div','reviewInfo');
      info.append(make('strong','',entry.name),make('span','reviewSource',entry.profile),
        make('span','reviewSize','iOS '+entry.minIos+'+ · '+Math.round(entry.bytes/1000000)+' МБ'));
      const direct=installationLink(entry.manifestUrl);
      const backup=isSafariPage(entry.url);
      const launch=make(direct?'a':'button','reviewGo',direct?'Скачать':backup?'В Safari':'Недоступно');
      launch.setAttribute('aria-label',launch.textContent+' · '+entry.name);
      const help=make('div','reviewHelp');help.hidden=true;
      const viaSafari=make('button','reviewSafari','Открыть в Safari');viaSafari.type='button';
      viaSafari.onclick=()=>{
        if(Date.now()>=until){refresh(true);return}
        try{
          if(!open(entry.url))throw Error();
          status.textContent=entry.name+' · подтвердите установку в Safari.';
        }catch{status.textContent='Не удалось открыть Safari. Обновите ссылки и повторите.'}
      };
      if(direct){
        launch.href='#appReview';launch.rel='noopener noreferrer';launch.target='_blank';
        launch.onclick=event=>{
          if(Date.now()>=until){event.preventDefault();refresh(true);return}
          for(const old of host.querySelectorAll('.reviewHelp'))old.hidden=true;
          status.textContent='';
          help.hidden=false;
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
    fragment.append(status,renew);
    host.replaceChildren(fragment);onChange();
  }
  async function refresh(force=false){
    if(denied||pending||(!force&&owner&&Date.now()<until))return;
    pending=true;
    const status=host.querySelector('.reviewStatus');
    if(status)status.textContent='Проверяем ссылки…';
    try{
      const data=await load(owner);
      if(!data){denied=true;if(owner)expire();return}
      const again=force&&Date.now()>=until;
      owner=true;display(data);
      if(again)host.querySelector('.reviewStatus').textContent='Ссылки обновлены. Нажмите «Скачать».';
    }catch{
      if(status)status.textContent='Не удалось обновить ссылки. Проверьте соединение и повторите.';
    }finally{pending=false}
  }
  return {refresh,includes:id=>active.some(entry=>entry.appId===id)};
}

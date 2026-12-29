import {fetchPart} from './catalog.js?v=2912resume1';
// In the Pages build this small script runs as soon as the head arrives.
// Never send launch data to the catalog, or prefetch it for other tabs.
(() => {
  const hash=new URLSearchParams(location.hash.slice(1)),query=new URLSearchParams(location.search);
  const payload=k=>hash.get(k)||query.get(k);
  const start=new URLSearchParams(payload('WebAppData')||payload('tgWebAppData')||'').get('start_param');
  if((start||query.get('tab')||'shop')!=='shop')return;
  window.ironRetailStart=[fetchPart(false),fetchPart(true)];
})();

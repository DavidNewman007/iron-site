// Inputs are private, short-lived, authenticated URLs. A manifest and the
// optional Safari page use different grants. A URL to the IPA is never accepted.
const base='https://order-bot.4489530.workers.dev/apps-pilot/owner-check/';
function matches(url,step){
  const prefix=base+step+'?ticket=';
  if(typeof url!=='string'||!url.startsWith(prefix)||url.length>prefix.length+1500)return false;
  const token=url.slice(prefix.length);
  return /^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/.test(token)&&!/[\r\n]/.test(token);
}
export function installationLink(url){
  if(!matches(url,'manifest'))return null;
  return 'itms-services://?action=download-manifest&url='+encodeURIComponent(url);
}
export const isSafariPage=url=>matches(url,'install');

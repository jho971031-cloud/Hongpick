/* Shared transport: static snapshots first, single-flight requests, daily bars reused. */
window.HongData=(()=>{
 const base=new URL('./',location.href),staticMode=location.hostname.endsWith('github.io')||new URLSearchParams(location.search).get('mode')==='static';
 const snapshotBase=staticMode?base:new URL('https://jho971031-cloud.github.io/Hongpick/');
 const apiBase=staticMode?'https://hongpick.onrender.com':location.origin;
 const entries=new Map(),pending=new Map();let revision=null;
 let fallback=true;try{fallback=localStorage.getItem('hongpick.apiFallback')!=='off'}catch{}
 const normalize=q=>String(q||'').toLowerCase().replace(/[\s.,&\-]/g,'');
 function setFallback(value){fallback=!!value;try{localStorage.setItem('hongpick.apiFallback',fallback?'on':'off')}catch{}clear()}
 function clear(){entries.clear();revision=null}
 async function json(url,ttl=300000,timeout=90000){
  const key=String(url),old=entries.get(key);if(old&&old.expires>Date.now())return old.data;
  if(pending.has(key))return pending.get(key);
  const job=(async()=>{const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
   try{const response=await fetch(url,{signal:controller.signal,cache:'no-cache'});if(!response.headers.get('content-type')?.includes('application/json'))throw Error('데이터 파일을 불러오지 못했습니다.');const data=await response.json();if(!response.ok||data.error&&!data.results)throw Error(data.error||'데이터 없음');entries.set(key,{expires:Date.now()+ttl,data});return data}
   catch(error){if(error.name==='AbortError')throw Error('제공원 응답이 늦어지고 있습니다. 잠시 후 새로고침해 주세요.');throw error}
   finally{clearTimeout(timer)}
  })();pending.set(key,job);try{return await job}finally{pending.delete(key)}
 }
 async function manifest(){const d=await json(new URL('data-manifest.json',snapshotBase),300000,6000);revision=d.generatedAt;return d}
 async function file(name){const url=new URL(name,snapshotBase);if(revision)url.searchParams.set('v',revision);return json(url,300000,8000)}
 async function resource(key){const m=await manifest();if(!m.resources[key])throw Error('데이터 없음');return file(m.resources[key])}
 async function search(q){
  q=q.trim();if(!q)return {results:[]};
  let aliases={};try{aliases=await resource('aliases')}catch{}
  const alias=aliases[q.toLowerCase()],query=normalize(alias||q.split(':').at(-1)),nq=normalize(q),prefix=q.includes(':')?q.split(':')[0].toUpperCase():null;
  const markets=alias?[/^\d+$/.test(alias)?'kr':'us']:/[가-힣]/.test(q)||/^\d+$/.test(q)?['kr']:['us','kr'];
  const results=[],errors=[];
  const add=(x,score)=>{if(x?.tv&&x.type!=='crypto'&&(!prefix||x.tv.startsWith(prefix+':')))results.push({score,x})};
  await Promise.all(markets.map(async market=>{try{const d=await resource('directory-'+market);for(const x of d.rows||[]){const ticker=normalize(x.ticker),name=normalize(x.name);let score;if(query===ticker)score=0;else if(nq===name)score=1;else if(ticker.startsWith(query))score=2;else if(name.includes(nq))score=3;else if(ticker.includes(query))score=4;else continue;add(x,score)}}catch{errors.push(market)}}));
  // Exact directory matches remain usable if the additional provider is unavailable.
  if(fallback&&!results.some(v=>v.score<=0)){try{const d=await json(new URL('/api/search?q='+encodeURIComponent(q),apiBase),3600000);for(const x of d.results||[])add(x,normalize(x.ticker)===query?0:3)}catch(error){if(!results.length)throw error}}
  results.sort((a,b)=>a.score-b.score||a.x.name.length-b.x.name.length||a.x.tv.localeCompare(b.x.tv));
  return {results:[...new Map(results.map(v=>[v.x.tv,v.x])).values()].slice(0,20),source:'TradingView / Yahoo Finance · 주식 검색',error:errors.length?'일부 종목 목록 데이터 없음':null};
 }
 async function coinSearch(q){
  const query=normalize(q.split(':').at(-1)).replace(/\//g,'');if(!query)return {results:[]};
  const d=await api('/api/coins?kind=directory'),found=[];
  for(const x of d.rows||[]){const labels=[x.ticker,x.baseAsset,x.name,x.englishName].map(normalize),score=labels.includes(query)?0:labels.some(v=>v.startsWith(query))?1:labels.some(v=>v.includes(query))?2:null;if(score!==null)found.push({x,score})}
  found.sort((a,b)=>a.score-b.score||a.x.ticker.length-b.x.ticker.length||a.x.ticker.localeCompare(b.x.ticker));return {results:found.slice(0,30).map(v=>v.x),source:d.source};
 }
 async function binanceBars(tv,frame='D'){
  const symbol=tv.split(':').at(-1),interval={D:'1d',W:'1w',M:'1M','1m':'1m','5m':'5m','15m':'15m','1h':'1h','4h':'4h'}[frame];if(!/^[A-Z0-9]{1,30}USDT$/.test(symbol)||!interval)throw Error('지원하지 않는 바이낸스 심볼');
  const raw=await json(new URL('https://data-api.binance.vision/api/v3/klines?symbol='+symbol+'&interval='+interval+'&limit=1000'),10000);
  const candles=raw.map(x=>({time:/^(?:1m|5m|15m|1h|4h)$/.test(frame)?Math.floor(x[0]/1000):new Date(x[0]).toISOString().slice(0,10),open:Number(x[1]),high:Number(x[2]),low:Number(x[3]),close:Number(x[4]),volume:Number(x[5])})).filter(x=>[x.open,x.high,x.low,x.close,x.volume].every(Number.isFinite)&&x.low>0);
  if(candles.length<2)throw Error('바이낸스 캔들 데이터 부족');return {candles,interval:frame,source:'Binance Spot '+interval+' OHLCV',updated:new Date().toISOString(),lastBar:candles.at(-1).time,formingTime:raw.at(-1)[6]>=Date.now()?candles.at(-1).time:null,nativeBinance:true,exchangeTimezone:'UTC',delivery:'REST 수신 · 스트리밍 연결 전'};
 }
 function aggregate(data,interval){
  if(interval==='D')return data;if(!['W','M'].includes(interval))throw Error('지원하지 않는 주기');const groups=new Map();
  for(const c of data.candles){const date=new Date(c.time+'T00:00:00Z');if(interval==='W')date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7);const key=interval==='M'?c.time.slice(0,7):date.toISOString().slice(0,10),old=groups.get(key);if(!old)groups.set(key,{...c});else{old.high=Math.max(old.high,c.high);old.low=Math.min(old.low,c.low);old.close=c.close;old.volume+=c.volume}}
  return {...data,candles:[...groups.values()],interval};
 }
 // Store at most 20 recent real histories. Dates/source remain unchanged when reused.
 function db(){return new Promise(resolve=>{if(!window.indexedDB){resolve(null);return}const request=indexedDB.open('hongpick.history.v1',1);request.onupgradeneeded=()=>request.result.createObjectStore('histories',{keyPath:'tv'});request.onsuccess=()=>resolve(request.result);request.onerror=()=>resolve(null)})}
 async function saved(tv,data){try{const database=await db();if(!database)return null;return await new Promise(resolve=>{const tx=database.transaction('histories',data?'readwrite':'readonly'),store=tx.objectStore('histories');if(data){store.put({tv,data,used:Date.now()});const all=store.getAll();all.onsuccess=()=>all.result.sort((a,b)=>b.used-a.used).slice(20).forEach(x=>store.delete(x.tv));tx.oncomplete=()=>{database.close();resolve(data)}}else{const get=store.get(tv);get.onsuccess=()=>resolve(get.result?.data||null);tx.oncomplete=()=>database.close()}tx.onerror=()=>{database.close();resolve(null)}})}catch{return null}}
 const dailyLast=d=>d?.interval==='D'&&d.candles?.length>=2?d.candles.at(-1).time:'';
 function dailyApi(tv){return json(new URL('/api/history?symbol='+encodeURIComponent(tv)+'&interval=D',apiBase),900000,18000).then(d=>{if(!dailyLast(d))throw Error('일봉 데이터 없음');return d})}
 async function daily(tv){
  if(tv?.startsWith('BINANCE:')){try{return await binanceBars(tv)}catch(error){if(staticMode&&!fallback)throw error;return dailyApi(tv)}}
  let snapshot=null,error;
  try{
   const m=await manifest(),record=m.histories?.[tv];
   if(record){
    snapshot=await file(record.file);
    const age=Date.now()-Date.parse(dailyLast(snapshot)+'T00:00:00Z');
    if(!snapshot.stale&&age>=0&&age<=4*86400000)return snapshot;
   }
  }catch(e){error=e}
  if(!staticMode||fallback){
   try{
    const d=await dailyApi(tv);
    if(dailyLast(d)>=dailyLast(snapshot)){void saved(tv,d);return d}
   }catch(e){error=e}
  }
  const prior=await saved(tv),best=dailyLast(prior)>dailyLast(snapshot)?prior:snapshot;
  if(dailyLast(best))return {...best,stale:true,notice:'마지막 수집 일봉 · 최신 봉 확인 불가'};
  throw error||Error('아직 수집하지 않은 종목입니다. 미수집 종목 API 보완을 켜거나 다음 수집을 기다려 주세요.');
 }
 async function longHistory(tv,interval){
  const path='/api/history?symbol='+encodeURIComponent(tv)+'&interval=D&range=max';
  const valid=d=>d?.fullHistory===true&&d.interval==='D'&&d.candles?.length>=2;
  const calls=[];
  if(!staticMode||fallback)calls.push(json(new URL(path,apiBase),1800000).then(d=>{if(!valid(d))throw Error('전체 일봉 없음');return d}));
  calls.push(manifest().then(m=>{
   const r=m.fullHistories?.[tv];if(!r)throw Error('수집된 전체 일봉 없음');
   return file(r.file);
  }).then(d=>{if(!valid(d))throw Error('전체 일봉 없음');return d}));
  const full=await Promise.any(calls),recent=await daily(tv).catch(()=>null);
  const rows=full.candles,end=rows.at(-1),last=recent?.candles?.at(-1);
  if(last&&last.time>end.time){
   const same=recent.candles.find(x=>x.time===end.time);
   if(!same||recent.source!==full.source||Math.abs(same.close/end.close-1)>.001)throw Error('전체 이력과 최신 봉을 연결하지 못했습니다.');
   return aggregate({...full,candles:[...rows,...recent.candles.filter(x=>x.time>end.time)],lastBar:last.time,updated:recent.updated,stale:!!recent.stale},interval);
  }
  return aggregate(full,interval);
 }
 async function api(path){
  const url=new URL(path,location.origin),route=url.pathname.slice(5),q=url.searchParams;
  if(route==='coins'&&q.get('kind')==='search')return coinSearch(q.get('q')||'');
  if(route==='history'&&['1m','5m','15m','1h','4h'].includes(q.get('interval'))){
   const symbol=q.get('symbol'),interval=q.get('interval');
   if(symbol?.startsWith('BINANCE:')){try{return await binanceBars(symbol,interval)}catch(error){if(staticMode&&!fallback)throw error}}
   if(staticMode&&!fallback)throw Error('이 시간봉은 API 보완을 켜야 볼 수 있습니다.');
   return json(new URL('/api/intraday?symbol='+encodeURIComponent(symbol)+'&interval='+interval,apiBase),10000);
  }
  if(route==='history'){
   const symbol=q.get('symbol'),frame=q.get('interval')||'D';
   if(symbol?.startsWith('BINANCE:')&&['W','M'].includes(frame)){
    try{return await binanceBars(symbol,frame)}catch(error){if(staticMode&&!fallback)throw error;return json(new URL(path,apiBase),90000,18000)}
   }
   return aggregate(await daily(symbol),frame);
  }
  if(route==='stock'){
   try{const d=await resource('quotes'),quote=d.quotes?.[q.get('symbol')];if(quote?.price>0)return quote}catch(error){if(staticMode&&!fallback)throw error}
   if(!staticMode||fallback)return json(new URL(path,apiBase),90000,12000);
   throw Error('해당 종목의 수집 시세가 없습니다.');
  }
  if(!staticMode)return json(new URL(path,apiBase),route==='gurus'?300000:route==='trump'?3600000:90000);
  if(route==='search')return search(q.get('q')||'');
  if(route==='coins'){const key=q.get('kind')==='directory'?'binance-directory':'binance-turnover';try{return await resource(key)}catch(e){if(fallback)return json(new URL(path,apiBase),120000);throw e}}
  if(route==='disclosure-performance'){const d=await daily(q.get('symbol')),rows=d.candles.filter(x=>x.time>=q.get('date'));if(rows.length<2)throw Error('공개 이후 가격 데이터 없음');return {change:(rows.at(-1).close/rows[0].close-1)*100,baselineDate:rows[0].time,baseline:rows[0].close,latestDate:rows.at(-1).time,latest:rows.at(-1).close,source:d.source}}
  const key=route==='turnover'?'turnover-'+q.get('market'):route==='fng'?'fng-'+(q.get('kind')||'stock'):route;
  return resource(key);
 }
 function asset(name){return new URL(name,base).href}
 return {api,clear,aggregate,asset,staticMode,setFallback,get fallback(){return fallback},manifest,binanceBars,longHistory};
})();



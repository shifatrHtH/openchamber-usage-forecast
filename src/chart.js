import { HOUR, SAMPLE, providers, forecast, meterKey } from '../service/forecast.js';

const svgNS = 'http://www.w3.org/2000/svg';
const ink = 'var(--oc-info-text)';
const list = new Map();
const ordinals = new Intl.PluralRules('en', { type: 'ordinal' });
const suffixes = { one: 'st', two: 'nd', few: 'rd', other: 'th' };

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}

function plot(m, f, focus) {
  const box = el('div','plot');
  box.setAttribute('aria-hidden','true');
  if (focus) {
    const scale = el('small','scale');
    scale.append(el('span','','100%'),el('span','','0%'));
    box.append(scale);
  }
  const archived = f.state === 'past';
  const w = focus ? 236 : 94, height = focus ? 86 : archived ? 31 : 40;
  const right = w - 5, bottom = height - 5;
  const x = time => right - (m.reset - time) * (w - 10) / m.duration;
  const y = used => 5 + used * (height - 10) / 100;
  const here = x(m.at), level = y(m.used);
  const end = f.state === 'early' ? x(f.hit) : right;
  const svg = document.createElementNS(svgNS,'svg');
  svg.setAttribute('height',height);
  svg.setAttribute('viewBox',`0 0 ${w} ${height}`);
  svg.setAttribute('preserveAspectRatio','none');
  function draw(tag, attrs, text) {
    const part = document.createElementNS(svgNS,tag);
    for (const [key,value] of Object.entries(attrs)) part.setAttribute(key,value);
    if (text) part.textContent = text;
    svg.append(part);
  }
  const line = (d, stroke, width=1, dash='none', opacity=1) =>
    draw('path',{d,fill:'none',stroke,'stroke-width':width,'stroke-dasharray':dash,opacity,'stroke-linejoin':'round'});
  const warn = 'var(--oc-warning-text)', safe = 'var(--oc-success-text)';
  if (f.state === 'early') draw('rect',{x:end,y:5,width:right-end,height:height-10,fill:warn,opacity:0.08});
  line(`M5 ${bottom}H${right}V5`,'currentColor',1,'none',0.44);
  if (focus) {
    line(`M5 5H${right}`,'currentColor',1,'none',0.42);
    line(`M5 ${height/2}H${right}`,'currentColor',1,'2 4',0.4);
    line(`M5 5L${right} ${bottom}`,'currentColor',1.4,'2 4');
  }
  if (!archived) line(`M${here} 5V${bottom}`,'currentColor',1,'none',0.7);
  let previous = 0, segment = [];
  function trace() {
    if (!segment.length) return;
    if (segment.length === 1) draw('circle',{cx:segment[0][0],cy:segment[0][1],r:1.5,fill:ink});
    else {
      const d = `M${segment.join(' L')}`;
      draw('path',{d:`${d}V${bottom}H${segment[0][0]}Z`,fill:ink,opacity:0.12});
      line(d,ink,1.9);
    }
    segment = [];
  }
  for (const [at, used] of m.points) {
    if (at - previous > 2 * SAMPLE) trace();
    const px = x(at);
    if (segment.length > 1 && Math.floor(px) === Math.floor(segment.at(-1)[0])) segment.pop();
    segment.push([px.toFixed(2),y(used).toFixed(2)]);
    previous = at;
  }
  trace();
  if (f.state === 'early') {
    line(`M${here} ${level}L${end} ${bottom}`,warn,2,'4 3');
    line(`M${end} ${bottom}H${right}`,warn,2);
    draw('path',{d:`M${end} ${bottom-4}l4 4 -4 4 -4 -4Z`,fill:warn});
    if (focus && end - here > 52) {
      line(`M${end} 41V${bottom}`,warn,1,'2 3');
      draw('text',{x:Math.min(end+11,right),y:35,fill:warn,'text-anchor':'end'},'Limit');
    }
  } else if (f.state === 'safe') {
    const target = y(100-f.left);
    line(`M${here} ${level}L${right} ${target}`,safe,2,'4 3');
    draw('circle',{cx:right,cy:target,r:2.6,fill:'var(--oc-bg)',stroke:safe,'stroke-width':1.7});
  }
  draw('circle',{cx:here,cy:level,r:focus?3.8:archived?2.5:3,fill:ink,stroke:'var(--oc-bg)','stroke-width':1.5});
  if (focus && here < right - 32) draw('text',{x:here+4,y:level>height/2?15:bottom-3,fill:'var(--oc-fg)'},'Now');
  box.append(svg);
  return box;
}

function renderMeter(m, f, focus, now, locale) {
  const key = meterKey(m);
  const section = list.get(key) ?? el('div');
  list.set(key, section);
  section.className = focus ? 'meter' : 'meter compact';
  section.tabIndex = 0;
  section.setAttribute('role','img');
  const weekly = m.duration > 5 * HOUR;
  const clock = new Intl.DateTimeFormat(locale,{hour:'numeric',minute:'2-digit'});
  const fmt = (timestamp, showDay) => {
    const time = clock.format(timestamp);
    if (!showDay) return time;
    const day = new Date(timestamp).getDate();
    return `${day}${suffixes[ordinals.select(day)]}, ${time}`;
  };
  const windowName = weekly ? 'Weekly' : '5-hour';
  const current = `${Math.round(100-m.used)}% left`;
  const resetTime = fmt(m.reset, weekly || new Date(m.reset).toDateString() !== new Date(now).toDateString());
  const reset = `Reset ${resetTime}`;
  const name = el('div',focus?'head':'name', m.model || windowName);
  name.append(el(focus?'span':'small','',current));
  let main, sub;
  if (f.state === 'early') {
    const hit = Math.round(f.hit/60000)*60000;
    main = fmt(hit,true);
    const minutes = Math.max(1, Math.round((hit-now)/60000));
    if (weekly) sub = `${minutes >= 60 ? Math.floor(minutes/60)+'h ' : ''}${minutes%60}m left`;
  } else if (f.state === 'safe') {
    main = `≈${Math.round(f.left)}% left`;
  } else main = {spent:'Limit reached',learning:'Estimating pace',stale:'Refresh needed'}[f.state];
  const result = el('div','result '+f.state,main);
  if (f.state === 'safe') result.append(el('small','',resetTime));
  if (sub) result.append(el('small','',sub));
  const details = [providers[m.id],m.model,windowName,current, f.state==='early'?`Estimated cutoff ${main}`:main,sub,reset,`Updated ${fmt(m.at,false)}`].filter(Boolean).join(' · ');
  section.setAttribute('aria-label',details);
  section.title = details;
  const tail = el('div','tail');
  if (focus) {
    if (f.state !== 'safe') tail.append(el('small','',reset));
    tail.append(result);
  }
  section.replaceChildren(name,plot(m,f,focus),focus?tail:result);
  if (m.past.length) {
    const strip = el('div','history');
    const readings = [];
    for (const cycle of m.past) {
      const [at,used] = cycle.points.at(-1);
      const label = fmt(cycle.reset,true);
      const description = `Reset ${label} · Last reading: ${Math.round(100-used)}% left at ${fmt(at,true)}`;
      const item = el('div','cycle');
      item.title = description;
      item.append(plot({...cycle,duration:m.duration,at,used},{state:'past'},false),el('small','',label));
      strip.append(item);
      readings.push(description);
    }
    section.append(strip);
    section.setAttribute('aria-label',`${details}. Previous cycles: ${readings.join('; ')}`);
  }
  return section;
}

export function render(root, snapshot, locale, now=Date.now()) {
  const active = document.activeElement;
  const rows = snapshot.meters.map(m=>({m,f:forecast(m,now)}));
  const focus = rows.filter(r=>r.f.hit).sort((a,b)=>a.f.hit-b.f.hit)[0] ?? rows.find(r=>r.f.state!=='stale') ?? rows[0];
  const content = document.createDocumentFragment();
  if (focus) {
    const legend = el('div','legend');
    for (const text of ['Actual','Forecast','Even pace']) legend.append(el('span','',text));
    content.append(legend);
    if (rows.some(r=>r.m.past.length)) content.append(el('p','history-note','Earlier cycles below each graph · oldest first'));
  }
  const keys = new Set(rows.map(row=>meterKey(row.m)));
  for (const key of list.keys()) if (!keys.has(key)) list.delete(key);
  for (const [id, name] of Object.entries(providers)) {
    const items = rows.filter(row=>row.m.id===id);
    if (!items.length && !snapshot.errors.includes(id)) continue;
    content.append(el('h2','',name));
    for (const row of items) content.append(renderMeter(row.m,row.f,row===focus,now,locale));
    if (snapshot.errors.includes(id) && !items.length) content.append(el('p','','No reading. Check Settings → Usage.'));
  }
  if (snapshot.notice) content.append(el('p','',snapshot.notice));
  if (!content.childNodes.length) content.append(el('p','','Connect a supported provider in Settings → Providers.'));
  root.replaceChildren(content);
  if (root.contains(active)) active.focus({preventScroll:true});
}

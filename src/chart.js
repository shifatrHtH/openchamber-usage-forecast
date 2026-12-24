import { HOUR, SAMPLE, providers, forecast, meterKey } from '../service/forecast.js';

const svgNS = 'http://www.w3.org/2000/svg';
const ink = 'var(--oc-info-text)';
const list = new Map();
const pastPlots = new WeakMap();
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
  // Scale only the time series. Points and text stay round and legible at any width.
  const series = document.createElementNS(svgNS,'svg');
  series.setAttribute('viewBox',`0 0 ${w} ${height}`);
  series.setAttribute('preserveAspectRatio','none');
  svg.append(series);
  const position = px => `${100*px/w}%`;
  function draw(tag, attrs, text, parent=series) {
    const part = document.createElementNS(svgNS,tag);
    for (const [key,value] of Object.entries(attrs)) part.setAttribute(key,value);
    if (text) part.textContent = text;
    parent.append(part);
    return part;
  }
  const dot = (cx,cy,r,fill,stroke='none') =>
    draw('circle',{cx:position(cx),cy,r,fill,stroke,'stroke-width':1.5},null,svg);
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
    if (segment.length === 1) dot(segment[0][0],segment[0][1],1.5,ink);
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
    const marker = draw('svg',{x:position(end),y:bottom,width:1,height:1,overflow:'visible'},null,svg);
    draw('path',{d:'M0 -4l4 4 -4 4 -4 -4Z',fill:warn},null,marker);
    if (focus && end - here > 52) {
      line(`M${end} 41V${bottom}`,warn,1,'2 3');
      draw('text',{x:position(Math.min(end+11,right)),y:35,fill:warn,'text-anchor':'end'},'Limit',svg);
    }
  } else if (f.state === 'safe') {
    const target = y(100-f.left);
    line(`M${here} ${level}L${right} ${target}`,safe,2,'4 3');
    dot(right,target,2.6,'var(--oc-bg)',safe);
  }
  dot(here,level,focus?3.8:archived?2.5:3,ink,'var(--oc-bg)');
  if (focus && f.state !== 'stale' && here < right - 44) {
    draw('text',{x:position(here),dx:5,y:level>height/2?16:bottom-4,fill:'var(--oc-fg)'},'Now',svg);
  }
  box.append(svg);
  return box;
}

function renderMeter(m, f, focus, now, clock, countdowns) {
  const key = meterKey(m);
  const section = list.get(key) ?? el('div');
  list.set(key, section);
  section.className = focus ? 'meter' : 'meter compact';
  section.classList.toggle('long-name',m.model.length > 8);
  section.tabIndex = 0;
  section.setAttribute('role','img');
  const weekly = m.duration > 5 * HOUR;
  const fmt = (timestamp, showDay) => {
    const time = clock.format(timestamp);
    if (!showDay) return time;
    const day = new Date(timestamp).getDate();
    return `${day}${suffixes[ordinals.select(day)]}, ${time}`;
  };
  const windowName = weekly ? 'Weekly' : '5-hour';
  const current = `${Math.round(100-m.used)}% left`;
  const resetTime = fmt(m.reset, weekly || new Date(m.reset).toDateString() !== new Date(now).toDateString());
  const reset = m.reset > now ? `Resets ${resetTime}` : '';
  const name = el('div',focus?'head':'name', m.model || windowName);
  name.append(el(focus?'span':'small','',current));
  let main, hit;
  if (f.state === 'early') {
    hit = Math.round(f.hit/60000)*60000;
    main = fmt(hit,true);
  } else if (f.state === 'safe') {
    main = `≈${Math.round(f.left)}% left`;
  } else main = {spent:'Limit reached',learning:'Estimating pace',stale:'Refresh needed'}[f.state];
  const result = el('div','result '+f.state,main);
  const countdown = weekly && f.state === 'early' ? el('small','countdown') : null;
  if (countdown) result.append(countdown);
  const separateReset = focus && f.state === 'early';
  if (reset && !separateReset) result.append(el('small','reset',reset));
  const tail = el('div','tail');
  if (focus) {
    if (separateReset) tail.append(el('small','reset',reset));
    tail.append(result);
  }
  section.replaceChildren(name,plot(m,f,focus),focus?tail:result);
  const readings = [];
  if (m.past.length) {
    const strip = el('div','history');
    for (const cycle of m.past) {
      const [at,used] = cycle.points.at(-1);
      const label = fmt(cycle.reset,true);
      const description = `Reset ${label} · Last reading: ${Math.round(100-used)}% left at ${fmt(at,true)}`;
      const item = el('div','cycle');
      item.title = description;
      if (!pastPlots.has(cycle)) pastPlots.set(cycle,plot({...cycle,duration:m.duration,at,used},{state:'past'},false));
      if (m.past.length === 1) item.append(el('small','previous','Previous'));
      item.append(pastPlots.get(cycle),el('small','',label));
      strip.append(item);
      readings.push(description);
    }
    section.append(strip);
  }
  const balance = f.state === 'stale' ? `Last reading: ${current}` : `Current balance: ${current}`;
  const estimate = f.state === 'safe' ? `Projected balance at reset: ${Math.round(f.left)}% left`
    : f.state === 'early' ? `Estimated cutoff ${main}` : main;
  const updated = `Updated ${fmt(m.at,false)}`;
  const history = readings.length ? `. Previous cycles: ${readings.join('; ')}` : '';
  function update(time) {
    let remaining;
    if (countdown) {
      const minutes = Math.max(1, Math.round((hit-time)/60000));
      const hours = Math.floor(minutes/60), rest = minutes % 60;
      const short = [hours && `${hours}h`,rest && `${rest}m`,'left'].filter(Boolean).join(' ');
      if (countdown.textContent === short) return;
      countdown.textContent = short;
      remaining = [hours && `${hours} hour${hours===1?'':'s'}`,rest && `${rest} minute${rest===1?'':'s'}`,'until cutoff'].filter(Boolean).join(' ');
    }
    const details = [providers[m.id],m.model,windowName,balance,estimate,remaining,reset,updated].filter(Boolean).join(' · ');
    section.title = details;
    section.setAttribute('aria-label',details+history);
  }
  update(now);
  if (countdown) countdowns.push(update);
  return section;
}

export function render(root, snapshot, locale, now=Date.now()) {
  const active = document.activeElement;
  const clock = new Intl.DateTimeFormat(locale,{hour:'numeric',minute:'2-digit'});
  const rows = snapshot.meters.map(m=>({m,f:forecast(m,now)}));
  const focus = rows.filter(r=>r.f.hit).sort((a,b)=>a.f.hit-b.f.hit)[0] ?? rows.find(r=>r.f.state!=='stale') ?? rows[0];
  const countdowns = [];
  // Keep each focused meter in the document when a fresh reading updates its plot.
  let index = 0;
  function place(node) {
    const previous = root.children[index++];
    if (!previous) root.append(node);
    else if (previous !== node) previous.replaceWith(node);
  }
  if (focus) {
    const legend = el('div','legend');
    for (const text of ['Actual','Forecast','Even pace']) legend.append(el('span','',text));
    place(legend);
    if (rows.some(r=>r.m.past.length>1)) place(el('p','history-note','Earlier cycles below, oldest first'));
  }
  const keys = new Set(rows.map(row=>meterKey(row.m)));
  for (const key of list.keys()) if (!keys.has(key)) list.delete(key);
  for (const [id, name] of Object.entries(providers)) {
    const items = rows.filter(row=>row.m.id===id);
    if (!items.length && !snapshot.errors.includes(id)) continue;
    place(el('h2','',name));
    for (const row of items) place(renderMeter(row.m,row.f,row===focus,now,clock,countdowns));
    if (snapshot.errors.includes(id) && !items.length) place(el('p','','No reading. Check Settings → Usage.'));
  }
  if (snapshot.notice || !index) {
    const notice = el('p','notice',snapshot.notice || 'Connect a supported provider in Settings → Providers.');
    notice.setAttribute('role','status');
    notice.tabIndex = -1;
    place(notice);
  }
  while (root.children.length > index) root.lastElementChild.remove();
  if (document.activeElement !== active && root.contains(active)) active.focus({preventScroll:true});

  // A clock tick changes only the weekly countdown until a date, reset or forecast state changes.
  const date = new Date(now);
  return time => {
    const next = new Date(time);
    if (date.toDateString() !== next.toDateString() || date.getTimezoneOffset() !== next.getTimezoneOffset()) return false;
    if (rows.some(({m,f}) => (now < m.reset) !== (time < m.reset) || forecast(m,time).state !== f.state)) return false;
    for (const update of countdowns) update(time);
    return true;
  };
}

'use strict';
const english = document.documentElement.lang === 'en';
const t = value => english ? (window.borderflowTranslations[value] ?? value) : value;
const checkpointChinese = {'Airport':'機場','China Ferry Terminal':'中國客運碼頭',
    'Express Rail Link West Kowloon':'高鐵西九龍站','Harbour Control':'港口管制','Hung Hom':'紅磡',
    'Kai Tak Cruise Terminal':'啟德郵輪碼頭','Macao Ferry Terminal':'港澳客輪碼頭',
    'Tuen Mun Ferry Terminal':'屯門客運碼頭'};
const pointName = point => english ? point.name : (point.chinese || checkpointChinese[point.name] || point.name);
const detailCode = document.body.dataset.detail;
const el = id => document.getElementById(id);
const operator = document.body.dataset.session === '1' && document.body.dataset.operator === '1';
const csrf = document.querySelector('meta[name="csrf-token"]').content;
const number = value => value == null ? '—' : Number(value).toLocaleString(english ? 'en-HK' : 'zh-HK');
let selected = 'LWS';
let points = [];
let feedRequest = 0;
let historyRequest = 0;

function node(tag, value, className) {
    const element = document.createElement(tag);
    element.textContent = value ?? '';
    if (className) element.className = className;
    return element;
}
async function api(path, data) {
    const options = {headers:{Accept:'application/json'}};
    if (data !== undefined) {
        options.method = 'POST';
        options.headers['Content-Type'] = 'application/json';
        options.headers['X-CSRF-TOKEN'] = csrf;
        options.body = JSON.stringify(data);
    }
    const response = await fetch('/api/' + path, options);
    if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(response.status >= 500 ? t('服務暫時無法回應') : t(error.message || '操作失敗'));
    }
    return response.json();
}
function act(task) {
    return async (...args) => {
        el('error').hidden = true;
        try { await task(...args); } catch (error) {
            el('error').textContent = error.message;
            el('error').hidden = false;
        }
    };
}
function checkpointLink(point) {
    const link = node('a',pointName(point),'detail-link');
    link.href = '/operations/checkpoints/' + encodeURIComponent(point.code);
    return link;
}
function bind(id, task) {
    el(id)?.addEventListener('submit', act(async event => {
        event.preventDefault();
        const button = event.target.querySelector('button');
        button.disabled = true;
        try { await task(Object.fromEntries(new FormData(event.target))); }
        finally { button.disabled = false; }
    }));
}
function action(label, task) {
    const button = node('button',label,'muted');
    button.type = 'button';
    button.addEventListener('click', act(task));
    return button;
}
function table(target, columns, rows) {
    const wrapper = node('div','','table');
    const result = node('table');
    const header = result.createTHead().insertRow();
    columns.forEach(label => header.append(node('th',label)));
    const body = result.createTBody();
    for (const values of rows) {
        const row = body.insertRow();
        for (const value of values) {
            const cell = row.insertCell();
            if (value instanceof Node) cell.append(value);
            else cell.textContent = value ?? '—';
        }
    }
    wrapper.append(result);
    el(target).replaceChildren(rows.length ? wrapper : node('p',t('暫無資料。')));
}
function chart(series, colors, options) {
    const ns = 'http://www.w3.org/2000/svg';
    const width = 1000, height = 260, padLeft = 70, padRight = 26, padTop = 26, padBottom = 42;
    const plotWidth = width - padLeft - padRight, plotHeight = height - padTop - padBottom;
    const labels = (options && options.labels) || [];
    const svg = document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox',`0 0 ${width} ${height}`);
    svg.setAttribute('role','img');
    svg.setAttribute('aria-label',t('數值趨勢'));
    const values = series.flat().filter(value => value != null).map(Number);
    if (!values.length) return svg;

    const zeroBased = (options && options.zero) || Math.min(...values) <= 0;
    const low = Math.min(...values);
    let high = Math.max(...values);
    if (high === low) high = low + 1;
    const niceStep = (range, target) => {
        const raw = range / Math.max(target, 1);
        const magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
        const normal = raw / magnitude;
        const step = normal <= 1 ? 1 : normal <= 2 ? 2 : normal <= 2.5 ? 2.5 : normal <= 5 ? 5 : 10;
        return step * magnitude;
    };
    const step = zeroBased ? niceStep(high, 4) : niceStep(high - low, 3);
    let axisBottom = zeroBased ? 0 : Math.floor(low / step) * step;
    let axisTop = Math.ceil(high / step) * step;
    if (axisTop - axisBottom < step * 2) axisTop = axisBottom + step * 2;
    const ticks = [];
    for (let value = axisBottom; value <= axisTop + step / 1000; value += step) ticks.push(value);
    const pointY = value => padTop + plotHeight * (1 - (value - axisBottom) / (axisTop - axisBottom));
    const pointX = (index, count) => padLeft + (count < 2 ? plotWidth / 2 : index * plotWidth / (count - 1));
    const count = Math.max(...series.map(row => row.length));
    const compact = value => {
        const size = Math.abs(value);
        if (size >= 1e6) return (value / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
        if (size >= 1e4) return Math.round(value / 1e3) + 'k';
        if (size >= 1e3) return (value / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
        return Number.isInteger(value) ? String(value) : value.toFixed(1);
    };

    ticks.forEach((value, index) => {
        const lineY = pointY(value);
        const grid = document.createElementNS(ns,'line');
        grid.setAttribute('x1',padLeft);
        grid.setAttribute('x2',width - padRight);
        grid.setAttribute('y1',lineY);
        grid.setAttribute('y2',lineY);
        grid.setAttribute('stroke',index === 0 ? '#c6d6da' : '#dbe7ea');
        grid.setAttribute('stroke-width','1');
        grid.setAttribute('vector-effect','non-scaling-stroke');
        if (index > 0 && index < ticks.length - 1) grid.setAttribute('stroke-dasharray','4 6');
        svg.append(grid);
        const tick = document.createElementNS(ns,'text');
        tick.setAttribute('x',padLeft - 12);
        tick.setAttribute('y',lineY + 4);
        tick.setAttribute('text-anchor','end');
        tick.setAttribute('font-size','11');
        tick.setAttribute('fill','#7a8d93');
        tick.textContent = compact(value);
        svg.append(tick);
    });

    if (labels.length) {
        const wanted = count >= 20 ? 4 : Math.min(3, count);
        const ticks = [...new Set(Array.from({length:wanted},(_,k) => Math.round(k * (count - 1) / Math.max(wanted - 1,1))))];
        for (const index of ticks) {
            if (!labels[index]) continue;
            const label = document.createElementNS(ns,'text');
            label.setAttribute('x',pointX(index,count));
            label.setAttribute('y',height - padBottom + 24);
            label.setAttribute('text-anchor','middle');
            label.setAttribute('font-size','11');
            label.setAttribute('fill','#7a8d93');
            label.textContent = labels[index];
            svg.append(label);
        }
    }

    const gradientId = 'borderflow-chart-' + ((chart.sequence = (chart.sequence || 0) + 1)) + '-';
    const hover = [];
    series.forEach((row,index) => {
        const color = colors[index % colors.length];
        const id = gradientId + index;
        const defs = document.createElementNS(ns,'defs');
        const gradient = document.createElementNS(ns,'linearGradient');
        gradient.setAttribute('id',id);
        gradient.setAttribute('x1','0');
        gradient.setAttribute('y1','0');
        gradient.setAttribute('x2','0');
        gradient.setAttribute('y2','1');
        const strong = document.createElementNS(ns,'stop');
        strong.setAttribute('offset','0%');
        strong.setAttribute('stop-color',color);
        strong.setAttribute('stop-opacity',series.length > 1 ? '0.07' : '0.22');
        const clear = document.createElementNS(ns,'stop');
        clear.setAttribute('offset','100%');
        clear.setAttribute('stop-color',color);
        clear.setAttribute('stop-opacity','0');
        gradient.append(strong,clear);
        defs.append(gradient);
        svg.append(defs);

        let segment = [];
        const flush = () => {
            if (!segment.length) { return; }
            if (segment.length === 1) {
                // A lone reported value between two missing days has no line to
                // draw, so it needs its own marker or the number disappears.
                const dot = document.createElementNS(ns,'circle');
                dot.setAttribute('cx',segment[0][0]);
                dot.setAttribute('cy',segment[0][1]);
                dot.setAttribute('r','3.4');
                dot.setAttribute('fill',color);
                dot.setAttribute('stroke','#ffffff');
                dot.setAttribute('stroke-width','1.4');
                svg.append(dot);
                segment = [];
                return;
            }
            if (segment.length > 2) {
                const baseline = pointY(axisBottom);
                const area = document.createElementNS(ns,'path');
                area.setAttribute('d',`M${segment[0][0]},${baseline} `
                    + segment.map(point => `L${point[0]},${point[1]}`).join(' ')
                    + ` L${segment[segment.length - 1][0]},${baseline} Z`);
                area.setAttribute('fill',`url(#${id})`);
                svg.append(area);
            }
            const line = document.createElementNS(ns,'polyline');
            line.setAttribute('points',segment.map(point => point.join(',')).join(' '));
            line.setAttribute('fill','none');
            line.setAttribute('stroke',color);
            line.setAttribute('stroke-width','2.4');
            line.setAttribute('stroke-linecap','round');
            line.setAttribute('stroke-linejoin','round');
            line.setAttribute('vector-effect','non-scaling-stroke');
            svg.append(line);
            segment = [];
        };
        const points = [];
        row.forEach((value,i) => {
            if (value == null) { flush(); return; }
            const point = [pointX(i,row.length),pointY(Number(value))];
            segment.push(point);
            points.push({i,x:point[0],y:point[1]});
            if (labels[i] && row.length <= 40) hover.push({x:point[0],y:point[1],text:`${labels[i]} · ${number(Number(value))}`});
        });
        flush();
        if (!points.length) return;

        const last = points[points.length - 1];
        const ring = document.createElementNS(ns,'circle');
        ring.setAttribute('cx',last.x);
        ring.setAttribute('cy',last.y);
        ring.setAttribute('r','4');
        ring.setAttribute('fill','#ffffff');
        ring.setAttribute('stroke',color);
        ring.setAttribute('stroke-width','2.5');
        svg.append(ring);

        if (series.length === 1) {
            const peak = points.reduce((best,point) => point.y < best.y ? point : best, points[0]);
            const dot = document.createElementNS(ns,'circle');
            dot.setAttribute('cx',peak.x);
            dot.setAttribute('cy',peak.y);
            dot.setAttribute('r','3.5');
            dot.setAttribute('fill',color);
            svg.append(dot);
            const label = document.createElementNS(ns,'text');
            label.setAttribute('x',peak.x);
            label.setAttribute('y',Math.max(16,peak.y - 12));
            label.setAttribute('text-anchor','middle');
            label.setAttribute('font-size','11.5');
            label.setAttribute('font-weight','700');
            label.setAttribute('fill',color);
            label.textContent = number(Number(row[peak.i]));
            svg.append(label);
        }
    });

    for (const item of hover) {
        const target = document.createElementNS(ns,'circle');
        target.setAttribute('cx',item.x);
        target.setAttribute('cy',item.y);
        target.setAttribute('r','9');
        target.setAttribute('fill','transparent');
        const title = document.createElementNS(ns,'title');
        title.textContent = item.text;
        target.append(title);
        svg.append(target);
    }
    return svg;
}
function filters() { return new URLSearchParams(new FormData(el('filters'))); }
async function history() {
    const request = ++historyRequest;
    const rows = await api('history?' + new URLSearchParams({code:selected,direction:filters().get('direction')}));
    if (request !== historyRequest) return;
    el('history-title').textContent = (pointName(points.find(point => point.code === selected) || {}) || '') + t(' · 歷史客流');
    table('history',[t('日期'),t('人次'),t('來源')],rows.slice(-7).reverse().map(row => [row.day,number(row.total),row.source === 'daily' ? t('每日客流') : t('節日客流')]));
    if (rows.length > 1) el('history').prepend(chart([rows.map(row => Number(row.total))],['#00796e'],
        {labels: rows.map(row => String(row.day).slice(5))}));
}
function renderPoints(audience) {
    const status = {0:audience === 'R' ? t('正常 · 通常少於 15 分鐘') : t('正常 · 通常少於 30 分鐘'),
        1:audience === 'R' ? t('繁忙 · 通常少於 30 分鐘') : t('繁忙 · 通常少於 45 分鐘'),
        2:audience === 'R' ? t('非常繁忙 · 通常 30 分鐘或以上') : t('非常繁忙 · 通常 45 分鐘或以上'),
        4:t('系統維護'),99:t('非服務時間')};
    const cards = points.map(point => {
        const button = action('', async () => {
            selected = point.code;
            renderPoints(audience);
            await history();
        });
        button.className = 'card';
        button.setAttribute('aria-pressed', String(point.code === selected));
        const detail = node('span',status[point.status] || t('等候資料未提供'),'status');
        detail.dataset.code = point.status;
        button.append(node('strong',pointName(point)),detail,node('small',t(point.transport)));
        return button;
    });
    el('points').replaceChildren(...cards);
    const ranked = points.filter(point => [0,1,2].includes(point.status)).sort((a,b) => a.status - b.status);
    const best = ranked.filter(point => point.status === ranked[0].status);
    el('comparison').textContent = best.length ? t('較低等候級別 · ') + best.map(point => pointName(point)).join('、') : '';
}
async function refresh() {
    const request = ++feedRequest;
    const params = filters();
    const result = await api('checkpoints?' + params);
    if (request !== feedRequest) return;
    points = result.points;
    el('feed').textContent = result.retrieved ?
        t('入境處等候狀態 · 擷取時間 ') + new Date(result.retrieved).toLocaleTimeString(english ? 'en-HK' : 'zh-HK',{timeZone:'Asia/Hong_Kong'}) + t(' 香港時間') :
        t('官方等候資料暫時無法取得。');
    renderPoints(params.get('audience'));
    const selector = el('simulate')?.elements.code;
    if (selector && !selector.options.length) {
        selector.replaceChildren(...points.map(point => new Option(pointName(point),point.code)));
        selector.value = selected;
    }
    await history();
}
async function travellers(q = '') {
    const rows = await api('ops/travellers?' + new URLSearchParams({q}));
    table('travellers',[t('姓名'),t('演示證件'),t('詳情')],rows.map(row => [
        t(row.display_name),row.demo_document,action(t('查看'),async () => {
            const detail = await api('ops/travellers/' + row.id);
            table('profile',[t('口岸'),t('日期時間'),t('方向')],detail.crossings.map(c => [pointName(c),c.occurred_at,c.direction === 'Arrival' ? t('入境') : t('離境')]));
            el('profile').prepend(node('h3',t(detail.profile.display_name) + t(' · 累計 ') + detail.count + t(' 次過關')),
                node('p',t(detail.profile.fixture_note || '示範檔案無覆核備註')));
        })
    ]));
}
function showSimulation(result) {
    const last = result.scenario.at(-1);
    const slider = node('input');
    slider.type = 'range';
    slider.min = '1';
    slider.max = '60';
    slider.value = '60';
    const cursor = node('output');
    const label = node('label',t('回放分鐘'));
    label.append(slider,cursor);
    const showMinute = () => {
        const row = result.scenario[Number(slider.value)-1];
        cursor.textContent = t('第 ') + row.minute + t(' 分鐘 · 隊列 ') + row.queue + t(' 人 · 預計等候 ') + row.wait + t(' 分鐘');
    };
    slider.addEventListener('input',showMinute);
    showMinute();
    table('simulation',[t('分鐘'),t('到達'),t('完成'),t('排隊'),t('情景等候'),t('基準等候')],result.scenario.filter(row => row.minute % 10 === 0).map(row => [
        row.minute,row.arrivals,row.served,number(row.queue),row.wait + t(' 分'),result.baseline[row.minute - 1].wait + t(' 分')
    ]));
    el('simulation').prepend(node('h3',t('第 60 分鐘 · 情景預計等候 ') + last.wait + t(' 分鐘')),
        label,node('p',t('橙色：增加人流情景。綠色：基準情景。')),chart([
            result.scenario.map(row => row.wait),result.baseline.map(row => row.wait)
        ],['#c75d26','#00796e'],{labels: result.scenario.map(row => String(row.minute)),zero:true}));
}
async function runs() {
    const rows = await api('ops/simulations');
    el('runs').replaceChildren(...rows.map(row => action('#' + row.id + ' ' + row.checkpoint_code,() => showSimulation(JSON.parse(row.results)))));
}
function bookingStatusLabel(status) {
    const labels = {booked:'已預約',cancelled:'已取消',used:'已核銷',no_show:'未到場'};
    return t(labels[status] ?? status);
}
function bookingActionAllowed(status, row, now) {
    const start = Date.parse(row.day + 'T' + row.opens + '+08:00');
    const end = start + 60 * 60 * 1000;
    if (status === 'cancelled') {
        const deadline = Date.parse(row.day + 'T12:00:00+08:00') - 24 * 60 * 60 * 1000;
        return now < deadline;
    }
    if (status === 'used') return now >= start && now <= end;
    return status === 'no_show' && now > end;
}
let bookingStatusButtons = [];
function refreshBookingActions() {
    const now = Date.now();
    for (const {button, status, row} of bookingStatusButtons) {
        button.disabled = !bookingActionAllowed(status, row, now);
    }
}
async function bookings() {
    const [slots, rows] = await Promise.all([api('ops/slots'),api('ops/bookings')]);
    const selector = el('book').elements.slot;
    const current = selector.value;
    selector.replaceChildren(...slots.map(slot => {
        const option = new Option(slot.day + ' ' + slot.opens.slice(0,5) + t(' · 餘 ') + slot.remaining,slot.id);
        option.disabled = Number(slot.remaining) === 0;
        return option;
    }));
    if (Array.from(selector.options).some(option => option.value === current && !option.disabled)) selector.value = current;
    bookingStatusButtons = [];
    table('bookings',[t('車輛'),t('日期'),t('狀態'),t('操作')],rows.map(row => {
        const tools = node('div');
        tools.append(action(t('稽核'),async () => {
            const entries = await api('ops/bookings/' + row.id + '/audit');
            table('audit',[t('狀態'),t('時間')],entries.map(entry => [bookingStatusLabel(entry.status),entry.changed_at]));
        }));
        if (row.status === 'booked') {
            for (const [status,label] of [['cancelled',t('取消')],['used',t('已使用')],['no_show',t('未到')]]) {
                const button = action(label,async () => {
                    await api('ops/bookings/' + row.id + '/status',{status});
                    await bookings();
                });
                bookingStatusButtons.push({button, status, row});
                tools.append(button);
            }
        }
        return [row.vehicle,row.day + ' ' + row.opens.slice(0,5),bookingStatusLabel(row.status),tools];
    }));
    refreshBookingActions();
}
bind('login',async data => { await api('login',data); location.reload(); });
el('logout')?.addEventListener('click',act(async () => { await api('logout',{}); location.reload(); }));
if (el('filters')) {
    el('filters').addEventListener('change',act(refresh));
    act(refresh)();
    setInterval(act(refresh),60000);
}
if (operator && !detailCode) {
    bind('search',data => travellers(data.q));
    bind('simulate',async data => { showSimulation(await api('ops/simulations',data)); await runs(); });
    bind('book',async data => { await api('ops/bookings',data); await bookings(); });
    [travellers,runs,bookings].forEach(task => act(task)());
    setInterval(refreshBookingActions, 1000);
    act(async () => {
        const result = await api('ops/statistics');
        table('statistics',[result.day || t('口岸'),t('入境人次'),t('離境人次')],result.rows.map(row => [checkpointLink(row),number(row.arrivals),number(row.departures)]));
    })();
}

async function crossingRows(input = {}) {
    const params = new URLSearchParams(Object.entries(input).filter(([,value]) => value));
    const rows = await api('ops/crossings?' + params);
    table('crossing-table',[t('旅客'),t('口岸'),t('時間'),t('方向')],rows.map(row => [
        t(row.display_name),pointName(row),row.occurred_at,row.direction === 'Arrival' ? t('入境') : t('離境')
    ]));
}
if (operator && !detailCode) {
    bind('crossing-filter',crossingRows);
    act(crossingRows)();
    act(loadLiveCheckpoints)();
    el('explain').addEventListener('click',act(async () => {
        const result = await api('ops/database-lab');
        el('plans').replaceChildren(...(result.day ? [
            node('p',t('查詢日期 ') + result.day),
            ...result.plans.flatMap(plan => [node('h3',t(plan.label)),node('pre',plan.sql+'\n'+plan.plan)])
        ] : [node('p',t('請先匯入官方客流。'))]));
    }));
}

async function loadLiveCheckpoints() {
    const selector = el('live-checkpoint');
    const checkpoints = await api('ops/checkpoints');
    selector.replaceChildren(...checkpoints.map(point => new Option(pointName(point),point.code)));
    if (checkpoints.some(point => point.code === 'LWS')) selector.value = 'LWS';
    let request = 0;
    const update = act(async () => {
        const pending = ++request;
        const data = await api('ops/checkpoints/' + encodeURIComponent(selector.value) + '/minute');
        if (pending !== request) return;
        table('live-flow',[t('時間'),t('入境人次'),t('離境人次')],[
            [data.minute + t(' 香港時間'),number(data.arrivals),number(data.departures)]
        ]);
    });
    selector.addEventListener('change',update);
    await update();
    setInterval(update,10000);
}

async function checkpointDetails() {
    const details = await api('ops/checkpoints/' + encodeURIComponent(detailCode) + '/details');
    el('checkpoint-title').textContent = pointName(details.point);
    const columns = [t('日期'),t('入境人次'),t('離境人次')];
    const cells = row => [row.day,number(row.arrivals),number(row.departures)];
    if (details.today) {
        table('checkpoint-today',columns,[cells(details.today)]);
    } else {
        el('checkpoint-today').textContent = details.date + ' · ' + t('今日官方數據尚未發佈。');
    }
    table('checkpoint-week',columns,details.lastSeven.map(cells));
    el('checkpoint-week').prepend(chart([
        details.lastSeven.map(row => row.arrivals),details.lastSeven.map(row => row.departures)
    ],['#00796e','#c75d26'],{labels: details.lastSeven.map(row => String(row.day).slice(5))}));
    table('checkpoint-history',columns,details.history.map(cells));
    const rows = await api('ops/crossings?' + new URLSearchParams({code:detailCode,day:details.date}));
    table('checkpoint-crossings',[t('旅客'),t('演示證件'),t('時間'),t('方向')],rows.map(row => [
        t(row.display_name),row.demo_document,row.occurred_at,row.direction === 'Arrival' ? t('入境') : t('離境')
    ]));
}

if (operator && detailCode) {
    const button = el('toggle-crossings');
    const panel = el('checkpoint-crossing-panel');
    button.addEventListener('click', () => {
        panel.hidden = !panel.hidden;
        button.setAttribute('aria-expanded',String(!panel.hidden));
    });
    act(checkpointDetails)();
}

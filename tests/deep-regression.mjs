import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';

const base = process.env.BORDERFLOW_URL || 'http://127.0.0.1:8000';
const password = process.env.OPERATOR_PASSWORD;
assert.ok(password);
const fixture = JSON.parse(execFileSync('docker', ['compose','exec','-T','-e','BORDERFLOW_DISPOSABLE_TEST=1','app','php','tests/deep-regression.php','fixtures'], {encoding:'utf8'}));
const cookies = new Map();
let csrf;
async function request(path, data, status = 200) {
    const headers = {Accept:'application/json', Cookie:[...cookies.values()].join('; ')};
    if (data !== undefined) Object.assign(headers, {'Content-Type':'application/json','X-CSRF-TOKEN':csrf});
    const response = await fetch(base+path, {headers,method:data === undefined ? 'GET':'POST',body:data === undefined ? undefined:JSON.stringify(data),redirect:'manual'});
    for (const cookie of response.headers.getSetCookie()) {
        const pair = cookie.split(';')[0];
        cookies.set(pair.split('=')[0],pair);
    }
    const text = await response.text();
    assert.equal(response.status,status,text);
    return /^[\[{]/.test(text) ? JSON.parse(text):text;
}
const page = await request('/operations');
csrf = page.match(/name="csrf-token" content="([^"]+)"/)[1];
csrf = (await request('/api/login',{username:process.env.OPERATOR_USERNAME || 'operator',password})).csrf;

const statistics = await request('/api/ops/statistics');
assert.equal(statistics.day,fixture.day);
const lws = statistics.rows.find(row => row.code === 'LWS');
assert.equal(Number(lws.arrivals),17);
assert.equal(lws.departures,null,'Missing departure report must not be displayed as zero');
console.log('PASS: missing direction remains null');

const slots = await request('/api/ops/slots');
assert.ok(!slots.some(row => row.id === fixture.closedSlot),'Existing Tuesday slot must be hidden');
await request('/api/ops/bookings',{slot:fixture.closedSlot,vehicle:'DEMO-CLOSED'},409);
const tag = randomBytes(3).toString('hex').toUpperCase();
const vehicle = 'DEMO-'+tag;
const booking = await request('/api/ops/bookings',{slot:fixture.slot,vehicle},201);
await request('/api/ops/bookings',{slot:fixture.slot,vehicle},409);
await request('/api/ops/bookings/'+booking.id+'/status',{status:'used'},409);
await request('/api/ops/bookings/'+booking.id+'/status',{status:'no_show'},409);
await request('/api/ops/bookings/'+booking.id+'/status',{status:'cancelled'});
await request('/api/ops/bookings/'+booking.id+'/status',{status:'cancelled'},409);

// Fill the slot while the day still has spare capacity. A failed slot update must roll back the day update.
const accepted = [];
for (let i=0;i<5;i++) accepted.push(await request('/api/ops/bookings',{slot:fixture.slot,vehicle:vehicle+i},201));
await request('/api/ops/bookings',{slot:fixture.slot,vehicle:vehicle+'FULL'},409);
for (const row of accepted) await request('/api/ops/bookings/'+row.id+'/status',{status:'cancelled'});
for (const slot of [fixture.slot,fixture.closedSlot]) {
    const result = execFileSync('docker',['compose','exec','-T','-e','BORDERFLOW_DISPOSABLE_TEST=1','app','php','tests/deep-regression.php','verify',String(slot)],{encoding:'utf8'});
    console.log(result.trim());
}
console.log('PASS: existing policy slot, duplicate booking, full slot rollback, early status rejection and repeated cancellation');

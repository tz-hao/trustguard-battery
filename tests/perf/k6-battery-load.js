import http from 'k6/http';
import { check } from 'k6';

// One dossier fans out into multiple reads. Keep this local scenario below the
// single-actor read budget. Use the Node smoke check when k6 is unavailable.
export const options = {
  vus: 3,
  iterations: 9,
  thresholds: {
    checks: ['rate==1'],
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<1500'],
  },
};

const BASE = (__ENV.TRUSTGUARD_WEB_URL || 'http://127.0.0.1:3100').replace(/\/$/, '');
if (!/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(BASE)) throw new Error('Local test site required');
const actorName = 'pack-operator';
const headers = { 'Content-Type': 'application/json', Origin: BASE };

function read(response, label, valid) {
  let data;
  try { data = JSON.parse(response.body); } catch { data = null; }
  return check(response, { [label]: res => res.status === 200 && !!data && valid(data) }) ? data : null;
}

export default function () {
  const login = http.post(BASE+'/api/bff/session', JSON.stringify({intent:'login', actorName}), {headers, redirects:0});
  try {
    if (!read(login, 'operator session', data => data.actor && data.actor.name === actorName)) return;
    const catalog = read(http.get(BASE+'/api/bff/assets', {redirects:0}), 'pack catalog',
      data => Array.isArray(data.assets) && data.assets.some(a => a.type === 'PACK' && a.code));
    if (!catalog) return;
    const code = __ENV.SAMPLE_CODE || catalog.assets.find(a => a.type === 'PACK' && a.code).code;
    read(http.get(BASE+'/api/bff/battery?code='+encodeURIComponent(code), {redirects:0, tags:{name:'battery dossier'}}),
      'registered dossier', data => data.registered && data.battery && data.battery.code === code &&
        Array.isArray(data.history) && !Object.values(data.evidenceReadErrors || {}).some(Boolean));
    read(http.get(BASE+'/api/bff/transfers', {redirects:0}), 'transfer list',
      data => Array.isArray(data.transfers) && Array.isArray(data.packs));
  } finally {
    const logout = http.post(BASE+'/api/bff/session', JSON.stringify({logout:true}), {headers, redirects:0});
    check(logout, {'session closed': res => res.status === 200});
  }
}

// Read-only: print sensor list + last datapoint for given devIDs. No secrets printed.
import { login } from '../node_modules/iosense-sdk/dist/connectors/login_manager.js';
import { DeviceAccess } from '../node_modules/iosense-sdk/dist/connectors/DeviceAccess.js';
const e = process.env;
try {
  const r = await login({ username: e.IOSENSE_USERNAME, password: e.IOSENSE_PASSWORD, dataUrl: e.IOSENSE_DATA_URL, organisation: e.IOSENSE_ORIGIN, origin: e.IOSENSE_ORIGIN });
  if (!r?.success) { console.log('login failed'); process.exit(1); }
  const da = new DeviceAccess(e.IOSENSE_DATA_URL, r.authorization, false);
  for (const devID of process.argv.slice(2)) {
    const d = await da.getDeviceByDevID({ devID });
    const dev = d?.data ?? d;
    console.log('==', devID, '|', dev?.devName, '|', dev?.devTypeID);
    console.log(' keys:', Object.keys(dev ?? {}).join(','));
    for (const s of dev?.sensors ?? []) console.log('  sensor', s.sensorId, '|', s.sensorName, '|', s.sensorUnit ?? '');
    try {
      const lp = await da.getLastDP({ devID, sensors: (dev?.sensors ?? []).slice(0, 25).map(s => s.sensorId) });
      console.log(' lastDP:', JSON.stringify(lp?.data ?? lp).slice(0, 600));
    } catch (er) { console.log(' lastDP error:', er?.response?.status ?? '', er?.message); }
  }
} catch (er) { console.log('error:', er?.response?.status ?? '', er?.message); process.exit(1); }

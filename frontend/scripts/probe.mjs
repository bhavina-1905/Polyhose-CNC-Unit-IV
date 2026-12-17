// Read-only probe: login + search devices. Never prints credentials/tokens.
import { login } from './../node_modules/iosense-sdk/dist/connectors/login_manager.js';
import { DeviceAccess } from './../node_modules/iosense-sdk/dist/connectors/DeviceAccess.js';

const { IOSENSE_USERNAME, IOSENSE_PASSWORD, IOSENSE_DATA_URL, IOSENSE_ORIGIN } = process.env;
const terms = process.argv.slice(2);

try {
  const res = await login({
    username: IOSENSE_USERNAME,
    password: IOSENSE_PASSWORD,
    dataUrl: IOSENSE_DATA_URL,
    organisation: IOSENSE_ORIGIN,
    origin: IOSENSE_ORIGIN,
  });
  if (!res?.success) {
    console.log('login failed:', JSON.stringify(res?.errors ?? 'no response'));
    process.exit(1);
  }
  console.log('login ok | org:', res.user?.organisation?.orgName);
  const da = new DeviceAccess(IOSENSE_DATA_URL, res.authorization, false);
  const out = await da.getAllDevicesPaginated({
    skip: 1, limit: Number(process.env.PROBE_LIMIT || 50),
    ...(terms.length ? { search: { all: terms } } : {}),
  });
  const d = out?.data;
  console.log('totalCount:', d?.totalCount);
  for (const x of d?.data ?? []) console.log(x.devID, '|', x.devName, '|', x.devTypeID);
} catch (e) {
  // never dump e.config (contains request body/headers)
  console.log('error:', e?.response?.status ?? '', e?.message);
  process.exit(1);
}

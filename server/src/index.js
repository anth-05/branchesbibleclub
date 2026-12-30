import { createApp } from './app.js';
import { createAuth, createAuthLoader } from './auth.js';
import { createStore } from './db.js';

const { MONGODB_URI, MONGODB_DB = 'bbc', PORT = 3000,
  AUTH_URL = 'https://branchesbibleclub.nl/portal/auth.json',
  ALLOWED_ORIGINS = 'https://branchesbibleclub.nl,https://www.branchesbibleclub.nl' } = process.env;

const store = MONGODB_URI ? createStore(MONGODB_URI, MONGODB_DB) : null;
if (!store) console.warn('MONGODB_URI is not set: registrations are off until you add it.');
else store.ping().then(() => console.log('MongoDB connected'), (e) => console.error('MongoDB not reachable yet:', e.message));

const app = createApp({ store, auth: store && createAuth(store, createAuthLoader(AUTH_URL)), origins: ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean) });
const server = app.listen(PORT, '0.0.0.0', () => console.log('Listening on ' + PORT));
process.on('SIGTERM', () => server.close(async () => { await store?.close(); process.exit(0); }));

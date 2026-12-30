import { createApp } from './app.js';
import { createAuth, createAuthLoader, createGitHubCheck } from './auth.js';
import { readMongoUri } from './config.js';
import { createStore } from './db.js';

const { MONGODB_DB = 'bbc', PORT = 3000,
  GITHUB_REPO = 'anth-05/branchesbibleclub',
  AUTH_URL = 'https://branchesbibleclub.nl/portal/auth.json',
  ALLOWED_ORIGINS = 'https://branchesbibleclub.nl,https://www.branchesbibleclub.nl' } = process.env;

const { uri, problem } = readMongoUri(process.env.MONGODB_URI);
const store = uri ? createStore(uri, MONGODB_DB) : null;
if (!store) console.error('Registrations are off. ' + problem);
else store.ping().then(() => console.log('MongoDB connected'), (e) => console.error('MongoDB not reachable yet:', e.message));

const app = createApp({ store, auth: store && createAuth(store, createAuthLoader(AUTH_URL), createGitHubCheck(GITHUB_REPO)), origins: ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean) });
const server = app.listen(PORT, '0.0.0.0', () => console.log('Listening on ' + PORT));
process.on('SIGTERM', () => server.close(async () => { await store?.close(); process.exit(0); }));

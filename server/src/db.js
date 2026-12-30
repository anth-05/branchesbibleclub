/* All database code lives here. To use another database, write the same functions for it. */
import { MongoClient, ObjectId } from 'mongodb';

export const MAX_REGISTRATIONS = 2000;

export function createStore(uri, dbName = 'bbc') {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000, maxPoolSize: 5 });
  const regs = client.db(dbName).collection('registrations'), sessions = client.db(dbName).collection('sessions');
  let ready = null;
  /** creates the indexes once; tries again on the next request if the database was unreachable */
  const init = () => (ready ??= Promise.all([
    regs.createIndex({ email: 1 }, { unique: true }),
    sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    sessions.createIndex({ tokenHash: 1 }, { unique: true }),
  ]).catch((e) => { ready = null; throw e; }));

  return {
    async ping() { await init(); await client.db(dbName).command({ ping: 1 }); },
    /** 'added', 'exists' or 'full' */
    async addRegistration({ name, email, lang }) {
      await init();
      if (await regs.countDocuments({}, { limit: MAX_REGISTRATIONS }) >= MAX_REGISTRATIONS) return 'full';
      try { await regs.insertOne({ name, email, lang, createdAt: new Date() }); return 'added'; }
      catch (e) { if (e.code === 11000) return 'exists'; throw e; }
    },
    async listRegistrations() {
      await init();
      const rows = await regs.find().sort({ createdAt: -1 }).toArray();
      return rows.map((r) => ({ id: String(r._id), date: r.createdAt.toISOString(), name: r.name, email: r.email, lang: r.lang }));
    },
    async removeRegistration(id) {
      await init();
      return ObjectId.isValid(id) && (await regs.deleteOne({ _id: new ObjectId(id) })).deletedCount === 1;
    },
    async addSession(s) { await init(); await sessions.insertOne(s); },
    async findSession(tokenHash) { await init(); return sessions.findOne({ tokenHash, expiresAt: { $gt: new Date() } }); },
    async removeSession(tokenHash) { await init(); await sessions.deleteOne({ tokenHash }); },
    close: () => client.close(),
  };
}

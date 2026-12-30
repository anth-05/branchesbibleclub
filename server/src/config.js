/** Reads the MongoDB connection string from what was pasted in MONGODB_URI: quotes, spaces, "MONGODB_URI=" or a
    whole mongosh command around it don't matter. The problem text is safe to log: it never contains the value. */
export function readMongoUri(raw) {
  const v = (raw || '').trim();
  if (!v) return { uri: null, problem: 'MONGODB_URI is empty. Add the connection string in Render > Environment.' };
  const uri = v.match(/mongodb(?:\+srv)?:\/\/[^\s"'`“”‘’]+/)?.[0];
  if (!uri) {
    const looks = /^https?:/i.test(v) ? 'a web address' : /mongodb\.net/i.test(v) ? 'only a part of it: the beginning is missing' : /^(\$|\{)/.test(v) ? 'the name of another variable' : 'something else, for example only a password or user name';
    return { uri: null, problem: `MONGODB_URI (${v.length} characters) has no mongodb+srv:// in it. It looks like ${looks}. Copy the whole string in Atlas: Connect > Drivers.` };
  }
  if (/<[^>]*>/.test(uri)) return { uri: null, problem: 'MONGODB_URI still has a placeholder like <db_password>. Replace it, brackets included, with the real password.' };
  return { uri, problem: null };
}

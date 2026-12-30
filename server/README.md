# Registrations API

Stores everyone who fills in "Join us" on the website, and gives the list to the portal. Node, Express and MongoDB.

| Request | Who | What |
|---|---|---|
| `POST /api/registrations` | everyone | `name`, `email`, `lang` |
| `POST /api/login` | portal | `publishKey` (the GitHub token of someone already logged in), or `email` + `password` → `token` (30 days) |
| `GET /api/registrations` | with token | the list, newest first |
| `DELETE /api/registrations/:id` | with token | removes one person |
| `POST /api/logout` | with token | ends the session |
| `GET /health` | everyone | says if the database works |

## Setup (once)

**1. MongoDB Atlas** (cloud.mongodb.com)

1. Create a **Free** cluster in **Frankfurt**, so the data stays in the EU.
2. **Database Access**: add a user with a long generated password and the role *Read and write to any database*.
3. **Network Access**: add `0.0.0.0/0`. The server's address on Render isn't fixed, so the password is what protects the database. (Stricter: add only the outbound addresses that Render shows for the service.)
4. **Connect → Drivers**: copy the connection string and put the user's password in it.

**2. Render**

1. Push this repo, then **New → Blueprint** and choose it. Render reads `render.yaml`.
2. Paste the connection string at `MONGODB_URI`.
3. When it's live, open `https://<service>.onrender.com/health`. It should say `"database":"ok"`.

**3. Website**

Put the server address in two places: `api` in `portal/auth.json`, and `FORM_ENDPOINT` (address + `/api/registrations`) in `src/site.html`. Run `python3 build.py`, push, and sign up once yourself as a test.

**Never put the connection string in the code, in `auth.json` or in a chat.** If it leaks: change the database user's password in Atlas and update `MONGODB_URI` in Render.

## Good to know

- Render's free server sleeps after 15 minutes without visitors and needs about a minute to wake up. The site wakes it when the form comes into view, and the form keeps trying. A paid plan doesn't sleep.
- Atlas pauses a free cluster after 30 days without activity and emails you 7 days before. Resume it in Atlas.
- The site's address changed? Set `ALLOWED_ORIGINS` and `AUTH_URL` in Render (see `.env.example`).
- Another database later? Only `src/db.js` has to change.

## Working on it

```sh
cp .env.example .env   # fill in MONGODB_URI
npm install
npm run dev
TEST_MONGODB_URI=mongodb://127.0.0.1:27017 npm test
```

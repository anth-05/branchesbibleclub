#!/usr/bin/env python3
"""Set (or reset) the portal login.

    python3 tools/set_password.py rae@biblestudy.com
    (you are asked for the new password; it is never stored, only a salted hash)

Writes portal/auth.json. Commit and push it. Resetting removes the connected GitHub
token (it was locked with the old password), so connect GitHub again in
Portal → Settings after logging in.
Use a long random password: auth.json is public on GitHub Pages.
"""
import base64, getpass, hashlib, json, os, sys
from pathlib import Path

ITER = 310000
email = sys.argv[1] if len(sys.argv) > 1 else input("Email: ").strip()
pw = os.environ.get("BBC_PASSWORD") or getpass.getpass("New password (min. 12 characters): ")
if len(pw) < 12:
    sys.exit("Password too short: use at least 12 characters.")
salt = os.urandom(16)
h = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt, ITER, 32)
out = Path(__file__).resolve().parent.parent / "portal" / "auth.json"
api = json.loads(out.read_text()).get("api") if out.exists() else None  # address of the registrations server
out.write_text(json.dumps({
    "email": email,
    "salt": base64.b64encode(salt).decode(),
    "iter": ITER,
    "hash": base64.b64encode(h).decode(),
    "token": None,
    **({"api": api} if api else {}),
}, indent=2) + "\n")
print("wrote", out.relative_to(Path.cwd()) if out.is_relative_to(Path.cwd()) else out)

DUCK CITY WHITELIST — Render + Supabase + Roblox

1) SUPABASE
- Create a Supabase project.
- Open SQL Editor and run schema.sql.
- Copy Project URL and service_role key from Project Settings > API.
- Never put the service_role key in public/index.html or share it.

2) GITHUB / RENDER
- Upload this folder to a GitHub repository.
- Render > New > Web Service > connect repository.
- Runtime: Node
- Build Command: npm install
- Start Command: npm start
- Add environment variables:
  SUPABASE_URL
  SUPABASE_SERVICE_ROLE_KEY
  ROBLOX_INGEST_KEY
- Deploy. Test https://YOUR-SERVICE.onrender.com/api/health

3) UPTIMEROBOT
- Create HTTP(s) monitor.
- URL: https://YOUR-SERVICE.onrender.com/api/health
- Choose 5-minute interval if available on your plan.

4) ROBLOX
- Put roblox/WhitelistGate.server.lua in ServerScriptService.
- Replace API_URL with your Render service URL.
- Replace API_KEY with the exact ROBLOX_INGEST_KEY value.
- Publish the game and enable Game Settings > Security > Allow HTTP Requests.
- Do not put this key in a LocalScript or ReplicatedStorage.

API
GET  /api/health
GET  /api/roblox/avatar/:userId
POST /api/register
POST /api/whitelist/check  (requires x-api-key header)

Registration fields: fullName, age, robloxUserId
New registrations are approved immediately by default.
To require manual approval, change status default/insert logic and add an admin approval workflow.

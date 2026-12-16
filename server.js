
import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { createClient } from "@supabase/supabase-js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

//==================================================
// CONFIG
//==================================================

const requiredEnv = [
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "ROBLOX_INGEST_KEY"
];

for (const key of requiredEnv) {
  if (!process.env[key]) {
    console.error(`[CONFIG] Missing environment variable: ${key}`);
    process.exit(1);
  }
}

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  }
);

const app = express();
const PORT = process.env.PORT || 10000;
const ROBLOX_INGEST_KEY = process.env.ROBLOX_INGEST_KEY;

app.disable("x-powered-by");

//==================================================
// MIDDLEWARE
//==================================================

app.use(express.json({ limit: "32kb" }));

app.use("/api", (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
});

//==================================================
// HELPERS
//==================================================

function validUsername(username) {
  return (
    typeof username === "string" &&
    /^[A-Za-z0-9_]{3,20}$/.test(username.trim())
  );
}

function validRobloxId(id) {
  return /^[0-9]{1,20}$/.test(String(id || ""));
}

function cryptoSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") {
    return false;
  }

  if (a.length !== b.length) return false;

  let result = 0;

  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }

  return result === 0;
}

function requireApiKey(req, res, next) {
  const key = String(req.headers["x-api-key"] || "");

  if (!cryptoSafeEqual(key, ROBLOX_INGEST_KEY)) {
    return res.status(401).json({
      ok: false,
      message: "Unauthorized"
    });
  }

  next();
}

async function robloxFetch(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    signal: AbortSignal.timeout(12000)
  });

  if (!response.ok) {
    const error = new Error(`Roblox API returned ${response.status}`);
    error.status = response.status;
    throw error;
  }

  return response.json();
}

//==================================================
// ROBLOX USER
//==================================================

async function getRobloxUser(userId) {
  if (!validRobloxId(userId)) return null;

  try {
    const data = await robloxFetch(
      `https://users.roblox.com/v1/users/${userId}`
    );

    return data && data.id ? data : null;

  } catch (error) {
    console.error("[ROBLOX USER]", error.message);
    throw error;
  }
}

async function getRobloxUserByUsername(username) {
  if (!validUsername(username)) return null;

  const data = await robloxFetch(
    "https://users.roblox.com/v1/usernames/users",
    {
      method: "POST",
      body: JSON.stringify({
        usernames: [username.trim()],
        excludeBannedUsers: false
      })
    }
  );

  const found = data?.data?.[0];

  if (!found?.id) return null;

  return getRobloxUser(found.id);
}

// Roblox HeadShot thumbnail: รูปศีรษะ/ใบหน้าจากด้านหน้า
async function getRobloxAvatar(userId) {
  try {
    const data = await robloxFetch(
      "https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=" +
      encodeURIComponent(userId) +
      "&size=420x420&format=Png&isCircular=false"
    );

    return data?.data?.[0]?.imageUrl || null;

  } catch (error) {
    console.error("[ROBLOX AVATAR]", error.message);
    return null;
  }
}

function userResponse(user, avatar) {
  return {
    userId: String(user.id),
    username: user.name,
    displayName: user.displayName || user.name,
    avatar
  };
}

//==================================================
// HEALTH CHECK
//==================================================

app.get("/api/health", (req, res) => {
  return res.status(200).json({
    ok: true,
    service: "DUCK CITY WHITELIST",
    status: "online"
  });
});

//==================================================
// ROBLOX USERNAME LOOKUP
//==================================================

app.post("/api/roblox/lookup", async (req, res) => {
  try {
    const username = String(req.body?.username || "").trim();

    if (!validUsername(username)) {
      return res.status(400).json({
        ok: false,
        message: "กรุณากรอก Roblox Username ให้ถูกต้อง"
      });
    }

    const user = await getRobloxUserByUsername(username);

    if (!user) {
      return res.status(404).json({
        ok: false,
        message: "ไม่พบ Roblox Username นี้"
      });
    }

    const avatar = await getRobloxAvatar(user.id);

    return res.status(200).json({
      ok: true,
      user: userResponse(user, avatar)
    });

  } catch (error) {
    console.error("[USERNAME LOOKUP]", error);

    return res.status(502).json({
      ok: false,
      message: "ไม่สามารถตรวจสอบ Roblox ได้ในขณะนี้ กรุณาลองใหม่"
    });
  }
});

//==================================================
// OLD AVATAR API
//==================================================

app.get("/api/roblox/avatar/:userId", async (req, res) => {
  try {
    const user = await getRobloxUser(req.params.userId);

    if (!user) {
      return res.status(404).json({
        ok: false,
        message: "ไม่พบ Roblox User"
      });
    }

    const avatar = await getRobloxAvatar(user.id);

    return res.status(200).json({
      ok: true,
      ...userResponse(user, avatar)
    });

  } catch (error) {
    console.error("[AVATAR API]", error);

    return res.status(502).json({
      ok: false,
      message: "Roblox API unavailable"
    });
  }
});

//==================================================
// REGISTER
//==================================================

app.post("/api/register", async (req, res) => {
  try {
    const fullName = String(req.body?.fullName || "").trim();
    const age = Number(req.body?.age);
    const robloxUsername = String(
      req.body?.robloxUsername || ""
    ).trim();

    const gender = String(
      req.body?.gender || "ไม่ระบุ"
    ).trim();

    const allowedGenders = [
      "ชาย",
      "หญิง",
      "LGBTQ",
      "ไม่ระบุ"
    ];

    if (fullName.length < 2 || fullName.length > 100) {
      return res.status(400).json({
        ok: false,
        message: "กรุณากรอกชื่อ-นามสกุลให้ถูกต้อง"
      });
    }

    if (!Number.isInteger(age) || age < 13 || age > 99) {
      return res.status(400).json({
        ok: false,
        message: "กรุณากรอกอายุให้ถูกต้อง"
      });
    }

    if (!allowedGenders.includes(gender)) {
      return res.status(400).json({
        ok: false,
        message: "กรุณาเลือกเพศให้ถูกต้อง"
      });
    }

    if (!validUsername(robloxUsername)) {
      return res.status(400).json({
        ok: false,
        message: "กรุณากรอก Roblox Username ให้ถูกต้อง"
      });
    }

    // ตรวจสอบ Username จาก Roblox API อีกครั้ง
    const user = await getRobloxUserByUsername(robloxUsername);

    if (!user) {
      return res.status(404).json({
        ok: false,
        message: "ไม่พบ Roblox Username นี้ กรุณาตรวจสอบอีกครั้ง"
      });
    }

    const avatar = await getRobloxAvatar(user.id);

    // ตรวจสอบการลงทะเบียนซ้ำ
    const { data: existing, error: checkError } = await supabase
      .from("registrations")
      .select("id, status")
      .eq("roblox_user_id", String(user.id))
      .maybeSingle();

    if (checkError) {
      console.error("[SUPABASE CHECK]", checkError);

      return res.status(500).json({
        ok: false,
        message: "ไม่สามารถตรวจสอบข้อมูลการลงทะเบียนได้"
      });
    }

    if (existing) {
      return res.status(409).json({
        ok: false,
        message: "บัญชี Roblox นี้ลงทะเบียนไว้แล้ว"
      });
    }

    // บันทึกข้อมูลลง Supabase
    const registration = {
      full_name: fullName,
      age,
      gender,
      roblox_user_id: String(user.id),
      roblox_username: user.name,
      roblox_display_name: user.displayName || user.name,
      avatar_url: avatar,
      status: "approved"
    };

    const { data, error } = await supabase
      .from("registrations")
      .insert(registration)
      .select()
      .single();

    if (error) {
      console.error("[SUPABASE INSERT]", error);

      if (error.code === "23505") {
        return res.status(409).json({
          ok: false,
          message: "บัญชี Roblox นี้ลงทะเบียนไว้แล้ว"
        });
      }

      return res.status(500).json({
        ok: false,
        message: "บันทึกข้อมูลไม่สำเร็จ กรุณาลองใหม่"
      });
    }

    console.log(
      `[REGISTER] ${user.name} (${user.id}) registered | Gender: ${gender}`
    );

    return res.status(201).json({
      ok: true,
      message: "ลงทะเบียนสำเร็จ",
      registration: {
        id: data.id,
        fullName: data.full_name,
        age: data.age,
        gender: data.gender,
        userId: String(user.id),
        username: user.name,
        displayName: user.displayName || user.name,
        avatar: data.avatar_url
      }
    });

  } catch (error) {
    console.error("[REGISTER ERROR]", error);

    return res.status(502).json({
      ok: false,
      message: "ระบบตรวจสอบ Roblox ขัดข้อง กรุณาลองใหม่"
    });
  }
});

//==================================================
// IDENTITY API - ROBLOX SERVER
// GET /api/identity/:userId
//==================================================

app.get(
  "/api/identity/:userId",
  requireApiKey,
  async (req, res) => {
    try {
      const userId = String(req.params.userId || "");

      if (!validRobloxId(userId)) {
        return res.status(400).json({
          ok: false,
          message: "Invalid UserId"
        });
      }

      const { data, error } = await supabase
        .from("registrations")
        .select(
          "full_name, age, gender, roblox_user_id, roblox_username, status"
        )
        .eq("roblox_user_id", userId)
        .eq("status", "approved")
        .maybeSingle();

      if (error) {
        console.error("[IDENTITY API]", error);

        return res.status(500).json({
          ok: false,
          message: "Database error"
        });
      }

      if (!data) {
        return res.status(404).json({
          ok: false,
          message: "ไม่พบข้อมูลผู้ลงทะเบียน"
        });
      }

      return res.status(200).json({
        ok: true,
        identity: {
          userId: String(data.roblox_user_id),
          username: data.roblox_username,
          fullName: data.full_name,
          age: data.age,
          gender: data.gender || "ไม่ระบุ"
        }
      });

    } catch (error) {
      console.error("[IDENTITY ERROR]", error);

      return res.status(500).json({
        ok: false,
        message: "Internal server error"
      });
    }
  }
);

//==================================================
// WHITELIST CHECK - ROBLOX GAME
//==================================================

app.post(
  "/api/whitelist/check",
  requireApiKey,
  async (req, res) => {
    try {
      const userId = String(req.body?.userId || "");

      if (!validRobloxId(userId)) {
        return res.status(400).json({
          ok: false,
          message: "Invalid UserId"
        });
      }

      const { data, error } = await supabase
        .from("registrations")
        .select("id, status")
        .eq("roblox_user_id", userId)
        .eq("status", "approved")
        .maybeSingle();

      if (error) {
        console.error("[WHITELIST CHECK]", error);

        return res.status(500).json({
          ok: false,
          message: "Database error"
        });
      }

      return res.status(200).json({
        ok: true,
        whitelisted: Boolean(data)
      });

    } catch (error) {
      console.error("[WHITELIST ERROR]", error);

      return res.status(500).json({
        ok: false,
        message: "Internal server error"
      });
    }
  }
);

//==================================================
// API 404 - BEFORE FRONTEND
//==================================================

app.use("/api", (req, res) => {
  return res.status(404).json({
    ok: false,
    message: "API endpoint not found",
    path: req.originalUrl
  });
});

//==================================================
// INVALID JSON HANDLER
//==================================================

app.use((err, req, res, next) => {
  if (req.originalUrl.startsWith("/api")) {
    console.error("[API ERROR]", err.message);

    return res.status(err.status || 400).json({
      ok: false,
      message: "ข้อมูลที่ส่งมาไม่ถูกต้อง"
    });
  }

  next(err);
});

//==================================================
// FRONTEND
//==================================================

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

//==================================================
// STATIC FILES
//==================================================

app.use(express.static(__dirname));

//==================================================
// PAGE 404
//==================================================

app.use((req, res) => {
  if (req.accepts("html")) {
    return res.status(404).send("Page not found");
  }

  return res.status(404).json({
    ok: false,
    message: "Not found"
  });
});

//==================================================
// GLOBAL ERROR HANDLER
//==================================================

app.use((err, req, res, next) => {
  console.error("[SERVER ERROR]", err);

  if (res.headersSent) {
    return next(err);
  }

  return res.status(500).json({
    ok: false,
    message: "Internal server error"
  });
});

//==================================================
// START SERVER
//==================================================

app.listen(PORT, "0.0.0.0", () => {
  console.log("----------------------------------");
  console.log(" DUCK CITY WHITELIST");
  console.log(` Server running on port ${PORT}`);
  console.log(" Username registration enabled");
  console.log(" Gender registration enabled");
  console.log(" Roblox identity API enabled");
  console.log(" API JSON protection enabled");
  console.log("----------------------------------");
});

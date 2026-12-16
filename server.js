
import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { createClient } from "@supabase/supabase-js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;

const API_KEY = process.env.ROBLOX_INGEST_KEY || "";
const supabaseUrl = process.env.SUPABASE_URL || "";
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

//==================================================
// ENVIRONMENT CHECK
//==================================================

if (!supabaseUrl || !supabaseKey) {
  console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}

if (!API_KEY) {
  console.error("Missing ROBLOX_INGEST_KEY");
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: {
    persistSession: false,
    autoRefreshToken: false
  }
});

//==================================================
// MIDDLEWARE
//==================================================

app.disable("x-powered-by");
app.use(express.json({ limit: "32kb" }));

// ใช้ index.html จากโฟลเดอร์หลัก
app.use(express.static(__dirname));

//==================================================
// ERROR LOGGER
//==================================================

function logError(label, error) {
  console.error(`[${label}]`, {
    message: error?.message || String(error),
    code: error?.code || null,
    details: error?.details || null,
    hint: error?.hint || null,
    status: error?.status || null,
    stack: error?.stack || null
  });
}

//==================================================
// VALIDATION
//==================================================

function validRobloxId(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0;
}

function cryptoSafeEqual(a, b) {
  if (a.length !== b.length) return false;

  let diff = 0;

  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }

  return diff === 0;
}

function requireApiKey(req, res, next) {
  const supplied = req.get("x-api-key") || "";

  if (!cryptoSafeEqual(supplied, API_KEY)) {
    return res.status(401).json({
      ok: false,
      message: "Unauthorized"
    });
  }

  next();
}

//==================================================
// ROBLOX API
//==================================================

async function getRobloxUser(userId) {
  const response = await fetch(
    "https://users.roblox.com/v1/users/" +
    encodeURIComponent(userId)
  );

  if (!response.ok) {
    console.error("Roblox user API failed:", response.status);
    return null;
  }

  const user = await response.json();

  return user && user.id ? user : null;
}

async function getRobloxAvatar(userId) {
  const url =
    "https://thumbnails.roblox.com/v1/users/avatar?userIds=" +
    encodeURIComponent(userId) +
    "&size=420x420&format=Png&isCircular=false";

  const response = await fetch(url);

  if (!response.ok) {
    console.error("Roblox avatar API failed:", response.status);
    return "";
  }

  const data = await response.json();

  return data?.data?.[0]?.imageUrl || "";
}

//==================================================
// HEALTH CHECK
//==================================================

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "duck-city-whitelist",
    timestamp: new Date().toISOString()
  });
});

//==================================================
// ROBLOX AVATAR
//==================================================

app.get("/api/roblox/avatar/:userId", async (req, res) => {
  try {
    if (!validRobloxId(req.params.userId)) {
      return res.status(400).json({
        ok: false,
        message: "Roblox User ID ไม่ถูกต้อง"
      });
    }

    const user = await getRobloxUser(req.params.userId);

    if (!user) {
      return res.status(404).json({
        ok: false,
        message: "ไม่พบบัญชี Roblox นี้"
      });
    }

    const avatar = await getRobloxAvatar(user.id);

    res.json({
      ok: true,
      userId: user.id,
      username: user.name,
      displayName: user.displayName,
      avatar
    });

  } catch (error) {
    logError("AVATAR LOOKUP", error);

    res.status(502).json({
      ok: false,
      message: "ตรวจสอบ Roblox ไม่สำเร็จ กรุณาลองใหม่"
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
    const userId = Number(req.body?.robloxUserId);

    // ตรวจสอบชื่อ
    if (fullName.length < 2 || fullName.length > 80) {
      return res.status(400).json({
        ok: false,
        message: "กรุณากรอกชื่อ-นามสกุลให้ถูกต้อง"
      });
    }

    // ตรวจสอบอายุ
    if (!Number.isInteger(age) || age < 13 || age > 99) {
      return res.status(400).json({
        ok: false,
        message: "อายุต้องอยู่ระหว่าง 13–99 ปี"
      });
    }

    // ตรวจสอบ Roblox ID
    if (!validRobloxId(userId)) {
      return res.status(400).json({
        ok: false,
        message: "Roblox User ID ไม่ถูกต้อง"
      });
    }

    // ตรวจสอบบัญชี Roblox
    const user = await getRobloxUser(userId);

    if (!user) {
      return res.status(404).json({
        ok: false,
        message: "ไม่พบบัญชี Roblox นี้"
      });
    }

    const avatar = await getRobloxAvatar(userId);

    // ตรวจสอบข้อมูลซ้ำ
    const { data: existing, error: findError } = await supabase
      .from("registrations")
      .select("id")
      .eq("roblox_user_id", userId)
      .maybeSingle();

    if (findError) {
      logError("SUPABASE FIND REGISTRATION", findError);
      throw findError;
    }

    if (existing) {
      return res.status(409).json({
        ok: false,
        message: "บัญชี Roblox นี้ลงทะเบียนแล้ว"
      });
    }

    // บันทึกข้อมูล
    const { data: inserted, error: insertError } = await supabase
      .from("registrations")
      .insert({
        full_name: fullName,
        age,
        roblox_user_id: userId,
        roblox_username: user.name,
        roblox_display_name: user.displayName,
        avatar_url: avatar,
        status: "approved"
      })
      .select("id")
      .single();

    if (insertError) {
      logError("SUPABASE INSERT REGISTRATION", insertError);

      if (insertError.code === "23505") {
        return res.status(409).json({
          ok: false,
          message: "บัญชี Roblox นี้ลงทะเบียนแล้ว"
        });
      }

      throw insertError;
    }

    console.log("Registration successful:", {
      registrationId: inserted?.id,
      robloxUserId: userId,
      username: user.name
    });

    return res.status(201).json({
      ok: true,
      message: "ลงทะเบียนสำเร็จ",
      registration: {
        fullName,
        age,
        robloxUserId: userId,
        username: user.name,
        avatar
      }
    });

  } catch (error) {
    logError("REGISTRATION ERROR", error);

    res.status(500).json({
      ok: false,
      message: "บันทึกข้อมูลไม่สำเร็จ กรุณาลองใหม่"
    });
  }
});

//==================================================
// WHITELIST CHECK
// Roblox Server เท่านั้นที่เรียก API นี้
//==================================================

app.post("/api/whitelist/check", requireApiKey, async (req, res) => {
  try {
    const userId = Number(req.body?.userId);

    if (!validRobloxId(userId)) {
      return res.status(400).json({
        ok: false,
        whitelisted: false,
        message: "Invalid userId"
      });
    }

    const { data, error } = await supabase
      .from("registrations")
      .select("roblox_user_id,status")
      .eq("roblox_user_id", userId)
      .eq("status", "approved")
      .maybeSingle();

    if (error) {
      logError("SUPABASE WHITELIST CHECK", error);
      throw error;
    }

    res.json({
      ok: true,
      whitelisted: Boolean(data)
    });

  } catch (error) {
    logError("WHITELIST CHECK ERROR", error);

    res.status(500).json({
      ok: false,
      whitelisted: false,
      message: "Database error"
    });
  }
});

//==================================================
// WEBSITE
//==================================================

app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"), (error) => {
    if (error) {
      logError("WEBSITE FILE ERROR", error);

      if (!res.headersSent) {
        res.status(404).send("index.html not found");
      }
    }
  });
});

//==================================================
// START SERVER
//==================================================

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Duck CITY Whitelist listening on ${PORT}`);
  console.log("Website directory:", __dirname);
  console.log("Registration API ready");
});

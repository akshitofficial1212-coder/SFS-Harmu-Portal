// server.ts
import express from "express";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { DatabaseSync } from "node:sqlite";
import "dotenv/config";
import { Jimp } from "jimp";
import { createWorker } from "tesseract.js";
process.on("uncaughtException", (err) => {
  console.error("[Server] Uncaught exception caught safely:", err);
});
process.on("unhandledRejection", (reason) => {
  console.warn("[Server] Unhandled rejection caught safely:", reason);
});
var DATA_DIR = path.join(process.cwd(), "data");
var UPLOADS_DIR = path.join(DATA_DIR, "uploads");
var QUARANTINE_DIR = path.join(UPLOADS_DIR, "quarantine");
var CATEGORIES = ["dancers", "singers", "general_performers"];
try {
  for (const dir of [DATA_DIR, UPLOADS_DIR, QUARANTINE_DIR, ...CATEGORIES.map((c) => path.join(UPLOADS_DIR, c))]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
} catch (err) {
  console.warn("[Server] Directory creation notice:", err);
}
var DB_PATH = path.join(DATA_DIR, "sfsharmu2026.db");
var db;
try {
  db = new DatabaseSync(DB_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA cache_size = -64000;
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS registrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT NOT NULL DEFAULT 'cultural-fest-2026',
      admission_raw TEXT NOT NULL,
      admission_norm TEXT NOT NULL,
      category TEXT NOT NULL CHECK(category IN ('dancers', 'singers', 'general_performers')),
      role_label TEXT NOT NULL,
      pass_code TEXT NOT NULL,
      id_card_name TEXT,
      file_path TEXT,
      image_hash TEXT,
      status TEXT NOT NULL CHECK(status IN ('storage_pending', 'submitted', 'under_review', 'approved', 'rejected')) DEFAULT 'storage_pending',
      review_notes TEXT,
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS uq_active_student_per_event 
      ON registrations(event_id, admission_norm) 
      WHERE status IN ('storage_pending', 'submitted', 'under_review', 'approved');

    CREATE TABLE IF NOT EXISTS retry_attempts (
      admission_norm TEXT PRIMARY KEY,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_attempt TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_reg_category ON registrations(category);
    CREATE INDEX IF NOT EXISTS idx_reg_hash ON registrations(image_hash);
    CREATE INDEX IF NOT EXISTS idx_reg_status ON registrations(status);
  `);
  console.log(`[Server] Persistent SQLite database initialized at ${DB_PATH} with WAL mode.`);
} catch (err) {
  console.error("[Server] Critical: Failed to initialize SQLite database:", err);
  throw err;
}
var ConcurrencyWriteQueue = class {
  active = 0;
  maxConcurrent = 15;
  waitingQueue = [];
  async run(task) {
    if (this.active >= this.maxConcurrent) {
      await new Promise((resolve) => this.waitingQueue.push(resolve));
    }
    this.active++;
    try {
      return await task();
    } finally {
      this.active--;
      if (this.waitingQueue.length > 0) {
        const next = this.waitingQueue.shift();
        if (next) next();
      }
    }
  }
  get stats() {
    return {
      activeWrites: this.active,
      queuedWrites: this.waitingQueue.length,
      maxConcurrent: this.maxConcurrent
    };
  }
};
var writeQueue = new ConcurrencyWriteQueue();
function sanitizeString(input, maxLength = 100) {
  if (typeof input !== "string") return "";
  return input.replace(/[<>]/g, "").replace(/[\u0000-\u001F\u007F-\u009F]/g, "").trim().slice(0, maxLength);
}
function normalizeAdmissionNumber(input) {
  if (typeof input !== "string") return { raw: "", norm: "", valid: false };
  const raw = input.normalize("NFKC").trim().slice(0, 50);
  const norm = raw.toUpperCase().replace(/[\s\-_./]/g, "");
  const valid = norm.length >= 3 && /^[A-Z0-9]+$/.test(norm);
  return { raw, norm, valid };
}
function getCategoryAndRole(roleInput) {
  const norm = (roleInput || "").toLowerCase().trim();
  if (norm.includes("dance")) {
    return { category: "dancers", roleLabel: "Dancer" };
  }
  if (norm.includes("sing")) {
    return { category: "singers", roleLabel: "Singer" };
  }
  return { category: "general_performers", roleLabel: "General Performer" };
}
function isValidImageMagicBytes(buf) {
  if (!buf || buf.length < 12) return { valid: false, ext: "jpg" };
  if (buf[0] === 255 && buf[1] === 216 && buf[2] === 255) {
    return { valid: true, ext: "jpg" };
  }
  if (buf[0] === 137 && buf[1] === 80 && buf[2] === 78 && buf[3] === 71) {
    return { valid: true, ext: "png" };
  }
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return { valid: true, ext: "webp" };
  }
  return { valid: false, ext: "jpg" };
}
function isAllowedOrigin(origin, reqHost) {
  if (!origin) return false;
  try {
    const url = new URL(origin);
    if (reqHost && (url.host === reqHost || origin === `https://${reqHost}` || origin === `http://${reqHost}`)) {
      return true;
    }
    const host = url.hostname;
    if (host === "localhost" || host === "127.0.0.1") return true;
    if (host === "aistudio.google.com") return true;
    if (host.endsWith(".run.app") && (host.startsWith("ais-dev-") || host.startsWith("ais-pre-"))) {
      return true;
    }
    if (host.endsWith(".google.com")) return true;
    return false;
  } catch {
    return false;
  }
}
function computeChecksum(data) {
  return crypto.createHash("sha256").update(data).digest("hex");
}
var retryTrackerMap = /* @__PURE__ */ new Map();
function getFailedAttempts(admissionNorm) {
  if (!admissionNorm) return 0;
  try {
    const row = db.prepare(`SELECT attempts FROM retry_attempts WHERE admission_norm = ?`).get(admissionNorm);
    if (row) return Number(row.attempts) || 0;
  } catch (e) {
  }
  return retryTrackerMap.get(admissionNorm) || 0;
}
function incrementFailedAttempts(admissionNorm) {
  if (!admissionNorm) return 1;
  const current = getFailedAttempts(admissionNorm);
  const next = current + 1;
  retryTrackerMap.set(admissionNorm, next);
  try {
    db.prepare(`
      INSERT INTO retry_attempts (admission_norm, attempts, last_attempt)
      VALUES (?, ?, ?)
      ON CONFLICT(admission_norm) DO UPDATE SET attempts = ?, last_attempt = ?
    `).run(admissionNorm, next, (/* @__PURE__ */ new Date()).toISOString(), next, (/* @__PURE__ */ new Date()).toISOString());
  } catch (e) {
  }
  return next;
}
function clearFailedAttempts(admissionNorm) {
  if (!admissionNorm) return;
  retryTrackerMap.delete(admissionNorm);
  try {
    db.prepare(`DELETE FROM retry_attempts WHERE admission_norm = ?`).run(admissionNorm);
  } catch (e) {
  }
}
async function verifyIdCardLocally(buffer) {
  try {
    const img = await Jimp.read(buffer);
    const width = img.bitmap.width;
    const height = img.bitmap.height;
    let maxTransitions = 0;
    for (let y = Math.floor(height * 0.35); y < height - 10; y += 8) {
      let transitions = 0;
      let lastLum = -1;
      for (let x = 10; x < width - 10; x += 2) {
        const idx = (y * width + x) * 4;
        const r = img.bitmap.data[idx];
        const g = img.bitmap.data[idx + 1];
        const b = img.bitmap.data[idx + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b > 120 ? 1 : 0;
        if (lastLum !== -1 && lum !== lastLum) {
          transitions++;
        }
        lastLum = lum;
      }
      if (transitions > maxTransitions) {
        maxTransitions = transitions;
      }
    }
    const hasBarcode = maxTransitions >= 24;
    let ocrImg = img;
    if (width > 1200 || height > 1200) {
      ocrImg = img.clone().resize({ w: Math.min(width, 1e3) });
    }
    const worker = await createWorker("eng");
    const buf0 = await ocrImg.getBuffer("image/jpeg");
    const res0 = await worker.recognize(buf0);
    let fullText = (res0.data?.text || "").toUpperCase();
    let hasSessionYear = /2026\s*[-–/]\s*27|2026\s*[-–/]\s*2027|SESSION\s*:\s*2026/i.test(fullText);
    if (!hasSessionYear) {
      const img270 = ocrImg.clone().rotate(270);
      const buf270 = await img270.getBuffer("image/jpeg");
      const res270 = await worker.recognize(buf270);
      const text270 = (res270.data?.text || "").toUpperCase();
      fullText += " " + text270;
      hasSessionYear = /2026\s*[-–/]\s*27|2026\s*[-–/]\s*2027|SESSION\s*:\s*2026/i.test(fullText);
    }
    await worker.terminate();
    if (!hasBarcode && !hasSessionYear) {
      return {
        valid: false,
        hasBarcode: false,
        hasSessionYear: false,
        reason: "Neither a barcode pattern nor Session Year 2026-27 was detected on this image."
      };
    }
    if (!hasBarcode) {
      return {
        valid: false,
        hasBarcode: false,
        hasSessionYear,
        reason: "Barcode pattern not detected on the card image. Please ensure the barcode on the lower left is clearly visible."
      };
    }
    if (!hasSessionYear) {
      return {
        valid: false,
        hasBarcode,
        hasSessionYear: false,
        reason: 'Session year "2026-27" not detected on card image. Only official 2026-27 session ID cards are accepted.'
      };
    }
    return {
      valid: true,
      hasBarcode: true,
      hasSessionYear: true
    };
  } catch (err) {
    console.warn("[Server] Local ID verification error:", err);
    return {
      valid: false,
      hasBarcode: false,
      hasSessionYear: false,
      reason: "Could not process ID card image format. Please capture a clear, bright photo of your 2026-27 School ID card."
    };
  }
}
function cleanupStaleQuarantineFiles() {
  try {
    if (fs.existsSync(QUARANTINE_DIR)) {
      const files = fs.readdirSync(QUARANTINE_DIR);
      const twoHoursAgo = Date.now() - 2 * 60 * 60 * 1e3;
      for (const file of files) {
        const full = path.join(QUARANTINE_DIR, file);
        try {
          const stats = fs.statSync(full);
          if (stats.mtimeMs < twoHoursAgo) {
            fs.unlinkSync(full);
          }
        } catch {
        }
      }
    }
  } catch (err) {
    console.warn("[Server] Quarantine cleanup notice:", err);
  }
}
cleanupStaleQuarantineFiles();
async function startServer() {
  const app = express();
  const portArgIdx = process.argv.indexOf("--port");
  const portFromArg = portArgIdx !== -1 && process.argv[portArgIdx + 1] ? parseInt(process.argv[portArgIdx + 1], 10) : NaN;
  const PORT = !isNaN(portFromArg) ? portFromArg : Number(process.env.PORT) || 3e3;
  const isDev = process.env.NODE_ENV !== "production";
  app.disable("x-powered-by");
  if (!isDev) {
    app.use((req, res, next) => {
      const proto = req.headers["x-forwarded-proto"];
      if (proto && proto !== "https") {
        return res.redirect(301, `https://${req.headers.host}${req.url}`);
      }
      next();
    });
  }
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && isAllowedOrigin(origin, req.headers.host)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, apikey, x-client-info");
    }
    res.setHeader("Vary", "Origin");
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    const cspDirectives = [
      "default-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data: https:",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data: https://aistudio.google.com https://*.google.com https://fonts.googleapis.com",
      "worker-src 'self' blob: data: https://aistudio.google.com https://*.google.com",
      "child-src 'self' blob: data: https://aistudio.google.com https://*.google.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' blob: data: https:",
      "connect-src 'self' blob: data: https: wss:",
      "frame-ancestors 'self' https://aistudio.google.com https://*.google.com https://*.run.app",
      "upgrade-insecure-requests"
    ].join("; ");
    res.setHeader("Content-Security-Policy", cspDirectives);
    if (req.method === "OPTIONS") {
      return res.sendStatus(204);
    }
    next();
  });
  app.use(express.json({ limit: "10mb" }));
  app.use(express.urlencoded({ extended: true, limit: "10mb" }));
  const REGISTRATION_DEADLINE_MS = new Date(2026, 10, 7, 0, 0, 0, 0).getTime();
  app.post("/api/register", async (req, res) => {
    let quarantineTempPath = null;
    let insertedRecordId = null;
    try {
      if (Date.now() >= REGISTRATION_DEADLINE_MS) {
        return res.status(403).json({
          success: false,
          error: "Registration is officially closed. Submissions after November 6th, 2026 are not accepted."
        });
      }
      const rawRole = sanitizeString(req.body?.role, 30);
      const { category: targetCategory, roleLabel } = getCategoryAndRole(rawRole);
      const { raw: rawAdmission, norm: normAdmission, valid: validAdmission } = normalizeAdmissionNumber(req.body?.admission_number);
      if (!validAdmission) {
        return res.status(400).json({
          success: false,
          error: "A valid School Admission Number is required (minimum 3 alphanumeric characters)."
        });
      }
      const existingStudent = db.prepare(`
        SELECT id, category, status FROM registrations 
        WHERE event_id = 'cultural-fest-2026' AND admission_norm = ? 
          AND status IN ('storage_pending', 'submitted', 'under_review', 'approved')
        LIMIT 1
      `).get(normAdmission);
      if (existingStudent) {
        return res.status(409).json({
          success: false,
          isConflict: true,
          error: "This admission number is already registered for an event program. Each student may register for only one program."
        });
      }
      const rawImage = typeof req.body?.image === "string" ? req.body.image.trim() : typeof req.body?.imageBase64 === "string" ? req.body.imageBase64.trim() : "";
      if (!rawImage || rawImage.length < 50) {
        return res.status(400).json({
          success: false,
          error: "Student ID photo is required. Empty uploads are not permitted."
        });
      }
      let buffer = null;
      let detectedExt = "jpg";
      const matches = rawImage.match(/^data:([A-Za-z0-9-+.\/]+);base64,(.+)$/);
      if (matches) {
        buffer = Buffer.from(matches[2], "base64");
      } else if (!rawImage.includes(" ")) {
        buffer = Buffer.from(rawImage, "base64");
      }
      if (!buffer || buffer.length === 0) {
        return res.status(400).json({
          success: false,
          error: "Invalid image data provided."
        });
      }
      if (buffer.length < 10 * 1024) {
        buffer = null;
        return res.status(400).json({
          success: false,
          error: "The uploaded file is too small to be a legible student ID card. Please upload a clear photo (min 10KB)."
        });
      }
      if (buffer.length > 10 * 1024 * 1024) {
        buffer = null;
        return res.status(400).json({
          success: false,
          error: "Image file size exceeds the 10MB limit. Please provide a smaller photo."
        });
      }
      const { valid: isValidImage, ext: verifiedExt } = isValidImageMagicBytes(buffer);
      if (!isValidImage) {
        buffer = null;
        return res.status(400).json({
          success: false,
          error: "Invalid image format. Only authentic JPEG, PNG, or WebP student ID photos are accepted."
        });
      }
      detectedExt = verifiedExt;
      const imageHash = computeChecksum(buffer);
      const existingImage = db.prepare(`
        SELECT id FROM registrations 
        WHERE image_hash = ? AND status IN ('storage_pending', 'submitted', 'under_review', 'approved')
        LIMIT 1
      `).get(imageHash);
      if (existingImage) {
        buffer = null;
        return res.status(409).json({
          success: false,
          isConflict: true,
          error: "This ID photo has already been submitted for a registration."
        });
      }
      const currentFailedAttempts = getFailedAttempts(normAdmission);
      if (currentFailedAttempts >= 5) {
        buffer = null;
        return res.status(429).json({
          success: false,
          isLocked: true,
          attempts: 5,
          maxAttempts: 5,
          attemptsRemaining: 0,
          error: `Maximum retry limit (5/5) reached for Admission Number ${rawAdmission}. Registration for this admission number is locked. Please contact school event organizers.`
        });
      }
      const verification = await verifyIdCardLocally(buffer);
      if (!verification.valid) {
        buffer = null;
        const attempts = incrementFailedAttempts(normAdmission);
        const remaining = Math.max(0, 5 - attempts);
        if (attempts >= 5) {
          return res.status(429).json({
            success: false,
            isLocked: true,
            attempts: 5,
            maxAttempts: 5,
            attemptsRemaining: 0,
            hasBarcode: verification.hasBarcode,
            hasSessionYear: verification.hasSessionYear,
            error: `Verification Failed (Attempt 5 of 5): ${verification.reason} Maximum retry limit (5/5) reached for Admission Number ${rawAdmission}. Registration is now locked.`
          });
        }
        return res.status(400).json({
          success: false,
          isVerificationFailed: true,
          attempts,
          maxAttempts: 5,
          attemptsRemaining: remaining,
          hasBarcode: verification.hasBarcode,
          hasSessionYear: verification.hasSessionYear,
          error: `Verification Failed (Attempt ${attempts} of 5): ${verification.reason} (${remaining} attempt${remaining === 1 ? "" : "s"} remaining)`
        });
      }
      clearFailedAttempts(normAdmission);
      const clientFileName = req.body?.id_card_name ? path.basename(sanitizeString(req.body.id_card_name, 60)) : "";
      const fileName = clientFileName || `${targetCategory}_id.${detectedExt}`;
      const clientPassCode = req.body?.pass_code ? sanitizeString(req.body.pass_code, 35).replace(/[^a-zA-Z0-9_-]/g, "") : "";
      const passCode = clientPassCode || `CC26-${targetCategory.slice(0, 3).toUpperCase()}-${Math.floor(1e4 + Math.random() * 9e4)}`;
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      const registrationResult = await writeQueue.run(async () => {
        const randomHex = crypto.randomBytes(8).toString("hex");
        const quarantineFileName = `temp_${Date.now()}_${randomHex}.${detectedExt}`;
        quarantineTempPath = path.join(QUARANTINE_DIR, quarantineFileName);
        await fs.promises.writeFile(quarantineTempPath, buffer);
        const insertStmt = db.prepare(`
          INSERT INTO registrations (
            event_id, admission_raw, admission_norm, category, role_label, 
            pass_code, id_card_name, file_path, image_hash, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'storage_pending', ?, ?)
        `);
        let insertInfo;
        try {
          insertInfo = insertStmt.run(
            "cultural-fest-2026",
            rawAdmission,
            normAdmission,
            targetCategory,
            roleLabel,
            passCode,
            fileName,
            "",
            imageHash,
            nowIso,
            nowIso
          );
        } catch (dbErr) {
          if (quarantineTempPath && fs.existsSync(quarantineTempPath)) {
            try {
              await fs.promises.unlink(quarantineTempPath);
            } catch {
            }
            quarantineTempPath = null;
          }
          if (dbErr?.message?.includes("UNIQUE constraint failed") || dbErr?.code === "SQLITE_CONSTRAINT_UNIQUE") {
            const err = new Error("This admission number is already registered for an event program. Each student may register for only one program.");
            err.statusCode = 409;
            throw err;
          }
          throw dbErr;
        }
        insertedRecordId = Number(insertInfo.lastInsertRowid);
        const finalFileName = `${insertedRecordId}_${randomHex}.${detectedExt}`;
        const finalDiskPath = path.join(UPLOADS_DIR, targetCategory, finalFileName);
        await fs.promises.rename(quarantineTempPath, finalDiskPath);
        quarantineTempPath = null;
        const storedRelativePath = `/uploads/${targetCategory}/${finalFileName}`;
        db.prepare(`
          UPDATE registrations 
          SET file_path = ?, status = 'submitted', updated_at = ? 
          WHERE id = ?
        `).run(storedRelativePath, (/* @__PURE__ */ new Date()).toISOString(), insertedRecordId);
        return {
          id: insertedRecordId,
          relativePath: storedRelativePath
        };
      });
      buffer = null;
      return res.json({
        success: true,
        countingNo: registrationResult.id,
        category: targetCategory,
        table: targetCategory,
        role: roleLabel,
        admission_number: rawAdmission,
        pass_code: passCode,
        status: "submitted",
        savedToDb: true,
        persistent: true,
        message: "Registration submitted successfully (pending organizer verification)."
      });
    } catch (err) {
      if (quarantineTempPath && fs.existsSync(quarantineTempPath)) {
        try {
          await fs.promises.unlink(quarantineTempPath);
        } catch {
        }
      }
      if (insertedRecordId) {
        try {
          db.prepare("DELETE FROM registrations WHERE id = ?").run(insertedRecordId);
        } catch {
        }
      }
      const statusCode = err?.statusCode || 500;
      if (statusCode >= 500 && isDev) {
        console.error("[Server] Registration error:", err);
      }
      return res.status(statusCode).json({
        success: false,
        error: err?.message || "An error occurred while processing registration."
      });
    }
  });
  const activeSessions = /* @__PURE__ */ new Map();
  const ALLOWED_ORGANIZER_PASSCODES = [
    "wm-12-12",
    "papersour#"
  ];
  const verifyOrganizerAuth = (req, res, next) => {
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.replace(/^Bearer\s+/i, "")?.trim();
    const queryToken = typeof req.query.token === "string" ? req.query.token.trim() : "";
    const token = bearerToken || queryToken;
    if (!token) {
      return res.status(401).json({ success: false, error: "Unauthorized: Session token required." });
    }
    const expiry = activeSessions.get(token);
    if (!expiry || expiry < Date.now()) {
      return res.status(401).json({ success: false, error: "Unauthorized: Session expired or invalid." });
    }
    activeSessions.set(token, Date.now() + 24 * 60 * 60 * 1e3);
    req.sessionToken = token;
    next();
  };
  app.post("/api/organizer/login", (req, res) => {
    const passcode = req.body?.passcode;
    const entered = typeof passcode === "string" ? sanitizeString(passcode, 50) : "";
    const isValid = ALLOWED_ORGANIZER_PASSCODES.some(
      (code) => code === entered || code.toLowerCase() === entered.toLowerCase()
    );
    if (!isValid) {
      return res.status(401).json({ success: false, error: "Invalid passcode. Access denied." });
    }
    const token = crypto.randomBytes(32).toString("hex");
    activeSessions.set(token, Date.now() + 24 * 60 * 60 * 1e3);
    return res.json({ success: true, token });
  });
  app.get("/api/organizer/verify-session", (req, res) => {
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.replace(/^Bearer\s+/i, "")?.trim();
    const queryToken = typeof req.query.token === "string" ? req.query.token.trim() : "";
    const token = bearerToken || queryToken;
    if (token && activeSessions.has(token) && (activeSessions.get(token) || 0) > Date.now()) {
      return res.json({ valid: true });
    }
    return res.status(401).json({ valid: false });
  });
  app.get("/api/organizer/image/:id", verifyOrganizerAuth, (req, res) => {
    const numericId = parseInt(req.params.id, 10);
    if (isNaN(numericId)) {
      return res.status(400).send("Invalid ID");
    }
    try {
      const record = db.prepare("SELECT file_path FROM registrations WHERE id = ?").get(numericId);
      if (!record || !record.file_path) {
        return res.status(404).send("Image record not found");
      }
      const relative = record.file_path.replace(/^\/+/, "");
      const absolutePath = path.resolve(DATA_DIR, relative.replace(/^uploads\//, "uploads/"));
      if (!fs.existsSync(absolutePath)) {
        return res.status(404).send("Image file not found on disk");
      }
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.sendFile(absolutePath);
    } catch (err) {
      if (isDev) console.error("Error serving organizer image:", err);
      return res.status(500).send("Error loading image");
    }
  });
  app.get("/api/organizer/image/:table/:id", verifyOrganizerAuth, (req, res) => {
    const numericId = parseInt(req.params.id, 10);
    if (isNaN(numericId)) {
      return res.status(400).send("Invalid ID");
    }
    try {
      const record = db.prepare("SELECT file_path FROM registrations WHERE id = ?").get(numericId);
      if (!record || !record.file_path) {
        return res.status(404).send("Image record not found");
      }
      const relative = record.file_path.replace(/^\/+/, "");
      const absolutePath = path.resolve(DATA_DIR, relative.replace(/^uploads\//, "uploads/"));
      if (!fs.existsSync(absolutePath)) {
        return res.status(404).send("Image file not found on disk");
      }
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.sendFile(absolutePath);
    } catch (err) {
      if (isDev) console.error("Error serving organizer image:", err);
      return res.status(500).send("Error loading image");
    }
  });
  app.get("/api/organizer/records", verifyOrganizerAuth, (req, res) => {
    try {
      const sessionToken = req.sessionToken || "";
      const rows = db.prepare(`
        SELECT id, category, role_label, admission_raw, pass_code, status, created_at, updated_at
        FROM registrations
        WHERE status != 'storage_pending'
        ORDER BY id ASC
      `).all();
      const records = rows.map((row) => ({
        id: row.id,
        raw_id: String(row.id),
        category: row.category,
        table: row.category,
        role: row.role_label,
        admission_number: row.admission_raw,
        status: row.status,
        pass_code: row.pass_code,
        created_at: row.created_at,
        updated_at: row.updated_at,
        image: "",
        // Keep JSON lightweight and fast
        file_path: "",
        // Mask internal filesystem path
        image_url: `/api/organizer/image/${row.id}?token=${encodeURIComponent(sessionToken)}`
      }));
      return res.json({
        success: true,
        records,
        count: records.length,
        persistent: true
      });
    } catch (err) {
      if (isDev) console.error("Error fetching organizer records:", err);
      return res.status(500).json({ success: false, error: "Error querying audit database" });
    }
  });
  app.get("/api/organizer/db-stats", verifyOrganizerAuth, (req, res) => {
    try {
      const memory = process.memoryUsage();
      const catRows = db.prepare(`
        SELECT category, COUNT(*) as count 
        FROM registrations 
        WHERE status != 'storage_pending' 
        GROUP BY category
      `).all();
      const counts = {
        dancers: 0,
        singers: 0,
        general_performers: 0
      };
      for (const row of catRows) {
        if (row.category in counts) {
          counts[row.category] = Number(row.count);
        }
      }
      const totalCountRow = db.prepare(`
        SELECT COUNT(*) as total 
        FROM registrations 
        WHERE status != 'storage_pending'
      `).get();
      return res.json({
        success: true,
        sqlite: {
          available: true,
          mode: "File-backed SQLite WAL (data/sfsharmu2026.db)",
          totalRecords: totalCountRow?.total || 0
        },
        queue: writeQueue.stats,
        recordCounts: counts,
        memory: {
          rssMb: Math.round(memory.rss / 1024 / 1024),
          heapUsedMb: Math.round(memory.heapUsed / 1024 / 1024),
          heapTotalMb: Math.round(memory.heapTotal / 1024 / 1024)
        }
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: "Failed to compute db stats" });
    }
  });
  const deleteRecordHandler = (req, res) => {
    const numericId = parseInt(req.params.id, 10);
    if (isNaN(numericId)) {
      return res.status(400).json({ success: false, error: "Invalid ID" });
    }
    try {
      const record = db.prepare("SELECT file_path, category FROM registrations WHERE id = ?").get(numericId);
      if (!record) {
        return res.status(404).json({ success: false, error: "Record not found" });
      }
      if (record.file_path) {
        const relative = record.file_path.replace(/^\/+/, "");
        const absPath = path.resolve(DATA_DIR, relative.replace(/^uploads\//, "uploads/"));
        if (fs.existsSync(absPath)) {
          try {
            fs.unlinkSync(absPath);
          } catch {
          }
        }
      }
      db.prepare("DELETE FROM registrations WHERE id = ?").run(numericId);
      return res.json({
        success: true,
        message: `Performer record #${numericId} was permanently deleted.`,
        id: numericId,
        category: record.category
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: "Failed to delete record" });
    }
  };
  app.delete("/api/organizer/record/:table/:id", verifyOrganizerAuth, deleteRecordHandler);
  app.delete("/api/organizer/record/:id", verifyOrganizerAuth, deleteRecordHandler);
  const deleteImageHandler = (req, res) => {
    const numericId = parseInt(req.params.id, 10);
    if (isNaN(numericId)) {
      return res.status(400).json({ success: false, error: "Invalid ID" });
    }
    try {
      const record = db.prepare("SELECT file_path FROM registrations WHERE id = ?").get(numericId);
      if (!record) {
        return res.status(404).json({ success: false, error: "Record not found" });
      }
      if (record.file_path) {
        const relative = record.file_path.replace(/^\/+/, "");
        const absPath = path.resolve(DATA_DIR, relative.replace(/^uploads\//, "uploads/"));
        if (fs.existsSync(absPath)) {
          try {
            fs.unlinkSync(absPath);
          } catch {
          }
        }
      }
      db.prepare(`
        UPDATE registrations 
        SET file_path = '', image_hash = '', updated_at = ? 
        WHERE id = ?
      `).run((/* @__PURE__ */ new Date()).toISOString(), numericId);
      return res.json({
        success: true,
        message: `ID photo for performer #${numericId} was removed from storage.`,
        id: numericId
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: "Failed to delete photo" });
    }
  };
  app.delete("/api/organizer/record/:table/:id/image", verifyOrganizerAuth, deleteImageHandler);
  app.delete("/api/organizer/record/:id/image", verifyOrganizerAuth, deleteImageHandler);
  app.post("/api/organizer/clear-all", verifyOrganizerAuth, async (req, res) => {
    try {
      const countRow = db.prepare("SELECT COUNT(*) as count FROM registrations").get();
      const count = countRow?.count || 0;
      db.prepare("DELETE FROM registrations").run();
      for (const cat of CATEGORIES) {
        const dir = path.join(UPLOADS_DIR, cat);
        if (fs.existsSync(dir)) {
          try {
            const files = fs.readdirSync(dir);
            for (const f of files) {
              try {
                fs.unlinkSync(path.join(dir, f));
              } catch {
              }
            }
          } catch {
          }
        }
      }
      return res.json({
        success: true,
        message: `All ${count} performer records and uploaded files were permanently cleared.`,
        deletedCount: count
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: "Failed to clear records" });
    }
  });
  app.get("/api/health", (req, res) => {
    res.json({
      status: "healthy",
      database: "sqlite-wal",
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
  });
  const publicAssetsDir = path.join(process.cwd(), "public/assets");
  if (fs.existsSync(publicAssetsDir)) {
    app.use("/assets", express.static(publicAssetsDir, {
      maxAge: "7d",
      immutable: true,
      fallthrough: true
    }));
  }
  if (isDev) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false
      },
      appType: "spa"
    });
    app.use(vite.middlewares);
    app.use("*", async (req, res, next) => {
      if (req.originalUrl.startsWith("/api/")) {
        return next();
      }
      try {
        const url = req.originalUrl;
        const indexPath = path.resolve(process.cwd(), "index.html");
        if (fs.existsSync(indexPath)) {
          let template = fs.readFileSync(indexPath, "utf-8");
          template = await vite.transformIndexHtml(url, template);
          res.status(200).set({ "Content-Type": "text/html" }).end(template);
          return;
        }
        next();
      } catch (e) {
        vite.ssrFixStacktrace(e);
        next(e);
      }
    });
  } else {
    const currentDir = typeof __dirname !== "undefined" ? __dirname : process.cwd();
    const distPath = fs.existsSync(path.join(currentDir, "dist")) ? path.join(currentDir, "dist") : fs.existsSync(path.join(currentDir, "index.html")) ? currentDir : path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }
  app.use((err, req, res, next) => {
    if (isDev) {
      console.error("[Secure Server Error Handler]", err);
    }
    const status = typeof err?.status === "number" ? err.status : 500;
    return res.status(status).json({
      success: false,
      error: isDev ? err?.message || "Internal Server Error" : "An error occurred while processing your request."
    });
  });
  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`[Server] sfsharmucultural2026 running on http://0.0.0.0:${PORT}`);
  });
  const gracefulShutdown = () => {
    console.log("[Server] Shutting down gracefully...");
    server.close(() => {
      try {
        if (db) {
          db.exec("PRAGMA optimize;");
          db.close();
        }
      } catch {
      }
      process.exit(0);
    });
  };
  process.on("SIGTERM", gracefulShutdown);
  process.on("SIGINT", gracefulShutdown);
}
startServer().catch((err) => {
  console.error("[Server] Fatal startup error:", err);
});
export {
  CATEGORIES,
  getCategoryAndRole,
  isAllowedOrigin,
  isValidImageMagicBytes,
  normalizeAdmissionNumber,
  sanitizeString
};

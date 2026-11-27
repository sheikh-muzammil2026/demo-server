/**
 * CORS Options & Preflight Configuration
 * Supports Vercel production frontend, previews, and local development.
 */

const STATIC_ALLOWED_ORIGINS = [
  "https://demo-kappa-liard.vercel.app",
  "https://demo-server-xi-amber.vercel.app",
  "https://aimhabiganj.vercel.app",
  "https://aimpurbachal.com",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:8000",
];

function isOriginAllowed(origin) {
  if (!origin) return true; // Server-to-server or non-browser tools
  const cleanOrigin = origin.trim().replace(/\/$/, "");

  if (STATIC_ALLOWED_ORIGINS.includes(cleanOrigin)) return true;
  if (process.env.CLIENT_URL && cleanOrigin === process.env.CLIENT_URL.trim().replace(/\/$/, "")) return true;
  if (process.env.FRONTEND_URL && cleanOrigin === process.env.FRONTEND_URL.trim().replace(/\/$/, "")) return true;
  if (process.env.CLIENT_BASE_URL && cleanOrigin === process.env.CLIENT_BASE_URL.trim().replace(/\/$/, "")) return true;

  // Dynamically allow all Vercel deployment preview and production URLs
  if (/^https:\/\/[\w-]+\.vercel\.app$/.test(cleanOrigin)) return true;

  return false;
}

const corsOptions = {
  origin: (origin, callback) => {
    if (isOriginAllowed(origin)) {
      callback(null, true);
    } else {
      console.warn(`[CORS] Blocked request from origin: ${origin}`);
      callback(new Error("Not allowed by CORS"));
    }
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "X-Requested-With",
    "Accept",
    "Origin",
    "x-user-email",
  ],
  optionsSuccessStatus: 204,
  maxAge: 86400,
};

/**
 * Middleware to intercept and handle preflight OPTIONS requests early
 * and attach matching CORS headers to all allowed origins.
 */
function handlePreflight(req, res, next) {
  const origin = req.headers.origin;
  if (origin && isOriginAllowed(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader(
      "Access-Control-Allow-Methods",
      "GET, POST, PUT, PATCH, DELETE, OPTIONS"
    );
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, X-Requested-With, Accept, Origin, x-user-email"
    );
    res.setHeader("Access-Control-Max-Age", "86400");
  }

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  next();
}

module.exports = {
  corsOptions,
  isOriginAllowed,
  handlePreflight,
};

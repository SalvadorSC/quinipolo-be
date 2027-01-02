// app.js
require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const app = express();
const authRoutes = require("./routes/auth.js");
const leaguesRoutes = require("./routes/leagues.js");
const usersRoutes = require("./routes/users.js");
const quinipolosRoutes = require("./routes/quinipolos.js");
const leagueStripeRoutes = require("./routes/leagueStripe.js");
const LeagueStripeController = require("./controllers/LeagueStripeController");
const teamsRoutes = require("./routes/teams.js");
const scraperRoutes = require("./routes/scraper.js");
const answerStatisticsRoutes = require("./routes/answerStatistics.js");
const graphicsRoutes = require("./routes/graphics.js");
const logoMapperRoutes = require("./routes/logoMapper.js");

const PORT = process.env.PORT || 3000;

app.disable("x-powered-by");
// Render sits behind a proxy. A numeric hop count lets the rate limiter see
// the client IP without trusting every forwarded header.
app.set("trust proxy", 1);

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    // The API is called from another origin (the web app and Capacitor).
    crossOriginResourcePolicy: { policy: "cross-origin" },
  })
);

const defaultOrigins = [
  "https://quinipolo.com",
  "https://www.quinipolo.com",
  "http://localhost:3000",
  "http://localhost:3001",
  "http://localhost",
  "https://localhost",
  "capacitor://localhost",
  "ionic://localhost",
];

function extraOrigins() {
  return String(process.env.CORS_EXTRA_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function isAllowedOrigin(origin) {
  if (!origin) return true;
  return [...defaultOrigins, ...extraOrigins()].includes(origin);
}

app.use(
  cors({
    origin(origin, callback) {
      // Native apps and the Stripe webhook send no Origin header.
      if (isAllowedOrigin(origin)) return callback(null, true);
      return callback(null, false);
    },
  })
);

app.use((req, res, next) => {
  console.log(`${req.method} ${req.url}`);
  next();
});

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: Number(process.env.API_RATE_LIMIT_PER_MINUTE || 300),
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skip: (req) => req.originalUrl.startsWith("/api/league-stripe/webhook"),
});
app.use("/api", apiLimiter);

// Stripe webhook must receive the raw body (place BEFORE express.json).
// Signature verification is the authentication for this route.
app.post(
  "/api/league-stripe/webhook",
  express.raw({ type: "application/json", limit: "1mb" }),
  LeagueStripeController.handleLeaguePaymentWebhook
);

app.use(express.json({ limit: "1mb" }));

app.use("/api/auth", authRoutes);
app.use("/api/leagues", leaguesRoutes);
app.use("/api/users", usersRoutes);
app.use("/api/quinipolos", quinipolosRoutes);
app.use("/api/answer-statistics", answerStatisticsRoutes);
app.use("/api/league-stripe", leagueStripeRoutes);
app.use("/api/teams", teamsRoutes);
app.use("/api/scraper", scraperRoutes);
app.use("/api/graphics", graphicsRoutes);
app.use("/api/logo-mapper", logoMapperRoutes);

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || err.statusCode;
  if (status && status >= 400 && status < 500) {
    return res.status(status).json({ error: "Bad request" });
  }
  console.error("Request failed");
  return res.status(500).json({ error: "Internal Server Error" });
});

if (require.main === module) {
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server is running on http://localhost:${PORT}`);
  });
}

module.exports = app;

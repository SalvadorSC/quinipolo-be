const { supabaseAuth } = require("../services/supabaseClient");

function readBearerToken(req) {
  const header = req.headers.authorization || req.headers.Authorization;
  if (!header || typeof header !== "string") return null;
  const [scheme, token] = header.split(" ");
  if (!token || scheme.toLowerCase() !== "bearer") return null;
  return token;
}

async function userFromToken(token) {
  const { data, error } = await supabaseAuth.auth.getUser(token);
  if (error || !data?.user) return null;
  return data.user;
}

// Missing or invalid credentials are 401 so clients can refresh the session.
// 403 is reserved for a signed-in user who is not allowed to do the action.
async function authenticateToken(req, res, next) {
  const token = readBearerToken(req);
  if (!token) return res.sendStatus(401);

  try {
    const user = await userFromToken(token);
    if (!user) return res.sendStatus(401);
    req.user = user;
    return next();
  } catch (error) {
    console.error("Token verification failed");
    return res.sendStatus(401);
  }
}

// Public reads attach the caller when a session exists and stay anonymous
// when it does not. A present but invalid token is still rejected.
async function optionalAuthenticate(req, res, next) {
  const token = readBearerToken(req);
  if (!token) return next();

  try {
    const user = await userFromToken(token);
    if (!user) return res.sendStatus(401);
    req.user = user;
    return next();
  } catch (error) {
    console.error("Token verification failed");
    return res.sendStatus(401);
  }
}

module.exports = {
  authenticateToken,
  optionalAuthenticate,
  readBearerToken,
};

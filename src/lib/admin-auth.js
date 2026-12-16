import crypto from "crypto";

function sign(value, secret) {
  return crypto.createHmac("sha256", secret).update(value).digest("base64url");
}
export function createAdminToken() {
  const secret=process.env.ADMIN_SESSION_SECRET;
  if(!secret) throw new Error("Admin session secret is missing");
  const payload=String(Date.now());
  return payload+"."+sign(payload,secret);
}
export function isAdminRequest(req) {
  const secret=process.env.ADMIN_SESSION_SECRET;
  if(!secret) return false;
  const cookie=String(req.headers.cookie||"").split(";").map(v=>v.trim()).find(v=>v.startsWith("mb_admin="));
  if(!cookie) return false;
  const token=cookie.slice("mb_admin=".length);
  const [payload,signature]=token.split(".");
  if(!payload||!signature) return false;
  const age=Date.now()-Number(payload);
  if(!Number.isFinite(age)||age<0||age>7*24*60*60*1000) return false;
  const expected=sign(payload,secret);
  const a=Buffer.from(signature),b=Buffer.from(expected);
  return a.length===b.length&&crypto.timingSafeEqual(a,b);
}
export function passwordMatches(value) {
  const expected=process.env.ADMIN_PASSWORD;
  if(!expected||typeof value!=="string") return false;
  const a=Buffer.from(value),b=Buffer.from(expected);
  return a.length===b.length&&crypto.timingSafeEqual(a,b);
}

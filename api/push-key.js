// GET /api/push-key — gives the app the PUBLIC notification key (safe to share). Set VAPID_PUBLIC_KEY in Vercel.
module.exports = function handler(req, res) {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  const key = process.env.VAPID_PUBLIC_KEY || '';
  if (!key) return res.status(200).json({ key: '', ready: false });
  return res.status(200).json({ key, ready: !!process.env.VAPID_PRIVATE_KEY });
};

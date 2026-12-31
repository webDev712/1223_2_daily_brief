console.log('STARTED');
const hardDeadline = setTimeout(() => {
  console.error('Notifications cron hard deadline exceeded');
  process.exit(124);
}, 130000);
hardDeadline.unref();

if (!process.env.CRON_SECRET) {
  throw new Error('CRON_SECRET is not configured');
}
const response = await fetch('http://127.0.0.1:3000/api/cron/notifications', {
  method: 'POST',
  headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
  signal: AbortSignal.timeout(120000),
});
const raw = await response.text();
let result = null;
try {
  result = raw ? JSON.parse(raw) : null;
} catch {
  result = null;
}
if (!response.ok || !result?.ok) {
  const snippet = raw.slice(0, 300).replace(/\s+/g, ' ').trim();
  throw new Error(`Notifications cron failed: HTTP ${response.status}${snippet ? ` (${snippet})` : ''}`);
}
console.log('Notifications cron completed', JSON.stringify(result));

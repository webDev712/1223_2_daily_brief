console.log('STARTED');
const response = await fetch('http://127.0.0.1:3000/api/cron/sync-ppoh', {
  method: 'POST',
  headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
  signal: AbortSignal.timeout(300000),
});
const result = await response.json();
if (!response.ok || !result.ok) {
  throw new Error(`PPOH sync failed: HTTP ${response.status}`);
}
console.log('PPOH sync completed');

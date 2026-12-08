// Public capability flag only; no credentials or job contents are exposed here.
export default async request => new Response(JSON.stringify({ enabled: process.env.AI_BACKGROUND_ENABLED === 'true' && process.env.AI_WORKOUT_ENABLED === 'true' }), {
  status: request.method === 'GET' ? 200 : 405,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

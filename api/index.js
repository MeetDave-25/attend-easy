// The API server as a Vercel function: same address as the website, no 15-minute sleep.
// vercel.json sends every /api/... request here; Express does the routing.
export { default } from '../server/src/index.js';

import { json, route } from '../../../lib/http.js';

export const dynamic = 'force-dynamic';

export const GET = route(async () => json({ status: 'ok' }));

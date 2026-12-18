// GRIT: "Describe a meal". The user types or says what they ate (and can add a photo); Claude breaks it into
// ingredients with typical portions and estimates calories and macros, which the user checks before logging.
//   POST {text, image?: {mediaType, data}}  (signed in)  ->  {name, items:[{name, amount, grams, kcal, p, c, f}], notes}
// Uses the same ANTHROPIC_API_KEY secret as import-plan. Deploy: Edge Functions → Deploy a new function → estimate-meal.
import Anthropic from 'npm:@anthropic-ai/sdk@1.23.0';
import { createClient } from 'npm:@supabase/supabase-js@2';

const MODEL = 'claude-opus-5-5';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const SYSTEM = `You estimate the nutrition of a meal for a food log in a fitness coaching app.
The user describes what they ate, often a restaurant or takeout meal with no nutrition label, and may add a photo.

Break the meal into its ingredients and estimate each one:
- Use the portion the user gives. When they don't give one, use a typical US restaurant portion for that dish
  (restaurants are generous with meat, cheese, sauces, dressings and oil). Say what you assumed in "amount".
- Count every macro of every ingredient from USDA-style values: veggies have carbs, nuts and avocado have
  protein and carbs as well as fat, bacon has protein as well as fat.
- Include the base (tortilla/wrap, bun, bread, rice, pasta, fries) and any sauce, dressing, cheese or cooking oil
  the dish normally comes with, even if the user didn't list it, and mark those with "assumed": true.
- Use well-known chain nutrition facts when the user names a chain menu item you know.
- kcal should roughly match 4*protein + 4*carbs + 9*fat.
- "name" is a short log name for the whole meal, e.g. "Turkey bacon avocado wrap (6 in)".
- "notes": one short sentence on the biggest uncertainty (e.g. sauce amount), or "".
If the input is not food, return an empty items list and put the reason in notes.`;

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'items', 'notes'],
  properties: {
    name: { type: 'string' },
    notes: { type: 'string' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'amount', 'grams', 'kcal', 'p', 'c', 'f', 'assumed'],
        properties: {
          name: { type: 'string' },
          amount: { type: 'string' },
          grams: { type: 'number' },
          kcal: { type: 'number' },
          p: { type: 'number' },
          c: { type: 'number' },
          f: { type: 'number' },
          assumed: { type: 'boolean' },
        },
      },
    },
  },
};

async function userFrom(req: Request) {
  const auth = req.headers.get('Authorization') || '';
  const anon = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
  const { data } = await anon.auth.getUser();
  return data && data.user;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'Bad request' }, 400); }
  if (!(await userFrom(req))) return json({ error: 'Sign in to use meal estimates' }, 401);
  if (!Deno.env.get('ANTHROPIC_API_KEY')) return json({ error: 'ANTHROPIC_API_KEY is not set in Supabase → Edge Functions → Secrets' }, 500);

  const text = String(body.text || '').trim().slice(0, 2000);
  const img = body.image && /^image\/(jpeg|png|webp|gif)$/.test(body.image.mediaType) && typeof body.image.data === 'string' ? body.image : null;
  if (!text && !img) return json({ error: 'Describe the meal or add a photo' }, 400);
  if (img && img.data.length > 5_000_000) return json({ error: 'Photo is too large' }, 400);

  const content: any[] = [];
  if (img) content.push({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.data } });
  content.push({ type: 'text', text: text || 'Estimate the meal in this photo.' });

  const client = new Anthropic();
  try {
    const msg: any = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 8000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content }],
    } as any);
    if (msg.stop_reason === 'refusal') return json({ error: 'The AI declined this request' }, 422);
    if (msg.stop_reason === 'max_tokens') return json({ error: 'That meal was too long to estimate. Try fewer items' }, 422);
    const out = msg.content.map((b: any) => (b.type === 'text' ? b.text : '')).join('');
    let res: any;
    try { res = JSON.parse(out); } catch { return json({ error: 'The AI answer could not be read. Try again' }, 502); }
    const r1 = (n: number) => Math.max(0, Math.round((Number(n) || 0) * 10) / 10);
    res.items = (res.items || []).map((x: any) => ({ name: String(x.name), amount: String(x.amount || ''), grams: Math.round(Number(x.grams) || 0), kcal: Math.round(Math.max(0, Number(x.kcal) || 0)), p: r1(x.p), c: r1(x.c), f: r1(x.f), assumed: !!x.assumed }));
    return json(res);
  } catch (e: any) {
    const status = e && e.status;
    console.error('estimate-meal', status, e && e.message);
    return json({ error: status === 429 || status === 529 ? 'The AI service is busy. Try again in a minute' : 'The AI service had an error. Try again' }, 502);
  }
});

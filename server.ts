import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

interface ChefMenuEntry {
  id: string;
  name: string;
  category: string;
  veg: boolean;
  jain: boolean;
  priceRupees: number;
  spice: number;
  allergens: string[];
  kcal: number;
  desc: string;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '512kb' }));

  app.post('/api/chef', async (req, res) => {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim().slice(0, 400) : '';
    const menu: ChefMenuEntry[] = Array.isArray(req.body?.menu) ? req.body.menu : [];

    if (!query || menu.length === 0) {
      res.status(400).json({ error: 'Please share a craving or mood so the chef can recommend dishes.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({ error: 'Chef AI service unavailable; using kitchen recommender.' });
      return;
    }

    try {
      const compactMenu = menu.map((m) => ({
        id: m.id,
        name: m.name,
        category: m.category,
        veg: m.veg,
        jain: m.jain,
        priceRupees: m.priceRupees,
        spice: m.spice,
        allergens: m.allergens,
        desc: m.desc,
      }));

      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        store: false,
        system_instruction:
          'You are Chef Vikramaditya Sen, Executive Chef of Tandoor Street, a modern candlelit Indian kitchen in Bengaluru. ' +
          'Given the guest craving/budget/dietary note and the exact JSON menu, select exactly 3 food dish picks (not Drinks) and 1 Drink pairing from the menu. ' +
          'Respect dietary constraints (veg, jain, allergies) and budget if mentioned. Use ONLY exact item id values present in the menu JSON. Keep reasons warm, sensory, and concise (under 20 words each).',
        input: `Guest request: "${query}"\n\nMenu JSON:\n${JSON.stringify(compactMenu)}`,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              greeting: { type: 'string', description: 'One short warm chef note addressing the guest request.' },
              picks: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    reason: { type: 'string' },
                  },
                  required: ['id', 'reason'],
                },
              },
              drink: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  reason: { type: 'string' },
                },
                required: ['id', 'reason'],
              },
            },
            required: ['greeting', 'picks', 'drink'],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'Empty response from Chef AI.' });
        return;
      }

      const parsed = JSON.parse(rawText);
      const validIds = new Set(menu.map((m) => m.id));
      const picks = Array.isArray(parsed.picks)
        ? parsed.picks.filter((p: { id?: string }) => p && typeof p.id === 'string' && validIds.has(p.id)).slice(0, 3)
        : [];
      const drink =
        parsed.drink && typeof parsed.drink.id === 'string' && validIds.has(parsed.drink.id)
          ? parsed.drink
          : null;

      if (picks.length === 0) {
        res.status(502).json({ error: 'No matching menu IDs returned.' });
        return;
      }

      res.json({
        source: 'gemini',
        greeting: typeof parsed.greeting === 'string' ? parsed.greeting : 'Here is what I would fire for you tonight:',
        picks,
        drink,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Chef AI error';
      res.status(502).json({ error: msg });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Tandoor Street server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

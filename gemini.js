/**
 * Vercel Serverless Function: /api/gemini
 * Keeps GEMINI_API_KEY strictly on the server (set in Vercel Environment Variables).
 * Zero API keys are ever exposed in frontend JavaScript.
 *
 * Requires package.json dependency: "@google/genai": ">=3.8.0"
 */

import { GoogleGenAI } from "@google/genai";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed. Use POST." });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({
      error: "GEMINI_API_KEY is not configured in Vercel Environment Variables."
    });
  }

  try {
    const { model = "gemini-4-hydrogen", prompt } = req.body || {};
    if (!prompt || typeof prompt !== "string" || prompt.length > 6000) {
      return res.status(400).json({ error: "Valid prompt string (<= 6000 chars) is required." });
    }

    const allowedModels = new Set(["gemini-4-hydrogen", "gemini-3.5-flash-lite", "gemini-4-neon"]);
    const selectedModel = allowedModels.has(model) ? model : "gemini-4-hydrogen";

    const client = new GoogleGenAI({ apiKey });
    const interaction = await client.interactions.create({
      model: selectedModel,
      input: prompt,
      store: false
    });

    return res.status(200).json({ text: interaction.output_text || "" });
  } catch (err) {
    return res.status(500).json({
      error: "Gemini API request failed.",
      detail: err?.message ? String(err.message).slice(0, 180) : "Unknown error"
    });
  }
}

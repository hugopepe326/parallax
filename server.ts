import express from "express";
import type { Request, Response } from "express";
import path from "path";
import fs from "fs";
import dotenv from "dotenv";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const isDev = process.env.NODE_ENV !== "production";

const ai = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    })
  : null;

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "8mb" }));

  app.post("/api/analyze-depth", async (req: Request, res: Response) => {
    try {
      const { imageBase64, mimeType } = req.body as {
        imageBase64?: string;
        mimeType?: string;
      };

      if (!imageBase64 || typeof imageBase64 !== "string") {
        res.status(400).json({ error: "Se requiere una imagen válida en base64." });
        return;
      }

      if (!ai) {
        res.status(503).json({
          error: "Servicio de análisis espacial IA no configurado.",
          fallback: true,
        });
        return;
      }

      const cleanMime =
        mimeType === "image/png" || mimeType === "image/webp"
          ? mimeType
          : "image/jpeg";

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: cleanMime,
                data: imageBase64,
              },
            },
            {
              text:
                "Analyze this photograph's 3D spatial depth layout for a 2.5D parallax depth map. " +
                "All coordinates are normalized 0..1 (x: 0 left to 1 right, y: 0 top to 1 bottom). " +
                "Depth values are 0.0 (farthest sky/horizon) to 1.0 (closest camera foreground). " +
                "Identify: sceneType, whether sky is visible (hasSky), horizonY (0..1), " +
                "groundDepthStrength (how strongly the lower floor/ground slopes toward camera, 0..1), " +
                "vanishingPoint (x, y, strength 0..1 for alleys/corridors/roads), and up to 6 key foreground/midground " +
                "elliptical regions (subjects like people, rocks, trees, pillars, vehicles, objects) with cx, cy, rx, ry, depth, and edgeFalloff (0.1..0.8).",
            },
          ],
        },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              sceneType: {
                type: Type.STRING,
                description: "landscape, portrait, architecture, street, interior, or macro",
              },
              hasSky: { type: Type.BOOLEAN },
              horizonY: { type: Type.NUMBER },
              groundDepthStrength: { type: Type.NUMBER },
              vanishingPoint: {
                type: Type.OBJECT,
                properties: {
                  x: { type: Type.NUMBER },
                  y: { type: Type.NUMBER },
                  strength: { type: Type.NUMBER },
                },
              },
              subjects: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    label: { type: Type.STRING },
                    cx: { type: Type.NUMBER },
                    cy: { type: Type.NUMBER },
                    rx: { type: Type.NUMBER },
                    ry: { type: Type.NUMBER },
                    depth: { type: Type.NUMBER },
                    edgeFalloff: { type: Type.NUMBER },
                  },
                },
              },
            },
          },
        },
      });

      const rawText = (response.text ?? "{}").trim();
      const parsed = JSON.parse(rawText);
      res.json({ hints: parsed });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Error analizando profundidad";
      console.error("Depth analysis error:", message);
      res.status(500).json({ error: message, fallback: true });
    }
  });

  if (isDev) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), "dist");
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get("/{*path}", (_req: Request, res: Response) => {
        res.sendFile(path.join(distPath, "index.html"));
      });
    }
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Relieve 3D server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();

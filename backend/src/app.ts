import type { Express, Request, Response } from "express";
import express from "express";

// Builds the Express app without starting a server, so tests can import it.
export const app: Express = express();

// Middleware to parse incoming JSON requests
app.use(express.json());

// Basic GET route
app.get("/", (req: Request, res: Response) => {
  res.send("Hello from Express + TypeScript!");
});

// Liveness check; returns only `{ ok: true }` (structure.md → API surface).
app.get("/api/health", (req: Request, res: Response) => {
  res.status(200).json({ ok: true });
});

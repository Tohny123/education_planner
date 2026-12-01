import type { Express, Request, Response } from 'express';
import express from 'express';

const app: Express = express();
const port: number | string = process.env.PORT || 3000;

// Middleware to parse incoming JSON requests
app.use(express.json());

// Basic GET route
app.get('/', (req: Request, res: Response) => {
  res.send('Hello from Express + TypeScript!');
});

// Example JSON API route
app.get('/api/health', (req: Request, res: Response) => {
  res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Start the server
app.listen(port, () => {
  console.log(`Server is running at http://localhost:${port}`);
});

import "dotenv/config";
import cors from "cors";
import express from "express";
import { env } from "./config/env.js";

const app = express();

const frontendOrigin = process.env.FRONTEND_URL;

app.use(cors({
    origin: frontendOrigin,
    credentials: true
}));

app.use(express.json());

console.log(`Ouechat backend is Oup and running on port ${env.port}`);

// HTTP health route. OueChat has no public REST chat routes; chat actions
// are handled by the Socket.IO event handlers in chat.socket.ts.
app.get("/health", (_req, res) => {
    res.status(200).json({
        service: "Ouechat is healthy",
        status: "ok"
    });
});

export default app;

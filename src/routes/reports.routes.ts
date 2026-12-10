import { Router } from "express";
import { createReport } from "@controllers/reports_controller";
import { authMiddleware } from "@middleware/auth.middleware";

const reportRouter = Router();

reportRouter.post('/', authMiddleware, createReport)

export default reportRouter
import { Router, type IRouter } from "express";
import healthRouter from "./health";
import jiraRouter from "./jira";
import revpilotRouter from "./revpilot";

const router: IRouter = Router();

router.use(healthRouter);
router.use("/integrations/jira", jiraRouter);
router.use(revpilotRouter);

export default router;

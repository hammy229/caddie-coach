// Vercel entry: the compiled Express app as a single function.
import { appFromEnv } from "../dist/src/index.js";

export default appFromEnv().app;

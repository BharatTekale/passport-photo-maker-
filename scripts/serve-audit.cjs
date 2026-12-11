/**
 * Serves the production build on a fixed port for Lighthouse audits.
 * Kept as a wrapper so the audit works on Windows and Linux without
 * shell-specific `PORT=4173` syntax.
 */
process.env.PORT = process.env.AUDIT_PORT || "4173";
process.env.NODE_ENV = "production";

require("../dist/server.cjs");

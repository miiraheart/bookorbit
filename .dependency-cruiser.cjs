/**
 * Import rules between the fork's features (scripts/fork/ratchet.mjs keeps today's breaches as a baseline).
 * A feature or module shares its parts through what it means to share; what stays inside it is listed here.
 * Client: another feature's HTTP layer (api/) and its routed pages (views/) stay inside that feature.
 * Server: another module's database access (*.repository.ts), its HTTP layer (*.controller.ts) and its test helpers
 * (testing/) stay inside that module; modules talk through their services (fork rule: database access stays in the
 * owning feature, modules never import another module's internals).
 * @type {import('dependency-cruiser').IConfiguration}
 */
module.exports = {
  forbidden: [
    {
      name: "client-feature-internals",
      comment: "A feature imports another feature's api/ or views/. Use that feature's composable or component instead.",
      severity: "error",
      from: { path: "^client/src/features/([^/]+)/", pathNot: "[.](spec|test)[.]ts$|/__tests__/" },
      to: { path: "^client/src/features/([^/]+)/(api|views)/", pathNot: "^client/src/features/$1/" },
    },
    {
      name: "server-module-internals",
      comment: "A module imports another module's repository, controller or test helpers. Go through its service.",
      severity: "error",
      from: { path: "^server/src/modules/([^/]+)/", pathNot: "[.](spec|test)[.]ts$" },
      to: {
        path: "^server/src/modules/([^/]+)/(.+[.](repository|controller)[.]ts$|testing/)",
        pathNot: "^server/src/modules/$1/",
      },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "^(client/public|server/vendor)/" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "client/tsconfig.app.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default"],
      extensions: [".ts", ".vue", ".js", ".mjs"],
    },
  },
};

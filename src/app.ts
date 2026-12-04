import express from "express";
import cors from "cors";
import swaggerUi from "swagger-ui-express";
import routes from "./routes";
import { openApiSpec } from "./docs/openapi";
import { errorHandler } from "./middleware/errorHandler";
import { getAllowedOrigins } from "./lib/cors";
import { cloudflareMiddleware } from "./middleware/cloudflare";
import {
  createApiRateLimiter,
  createAuthRateLimiter,
} from "./middleware/rateLimit";

export function createApp() {
  const app = express();

  // Trust the first proxy hop (e.g. Render/cloud reverse proxies).
  app.set("trust proxy", 1);

  // Allow configured frontend origins to call this API.
  app.use(
    cors({
      origin: getAllowedOrigins(),
      credentials: true,
    })
  );

  app.use(express.json()); // lets us read JSON request bodies as req.body
  app.use(cloudflareMiddleware);

  app.get("/", (req, res) => {
    res.status(200).json({
      service: "VoltOps Backend API",
      status: "running",
      health: "/api/health",
      docs: "/api/docs",
      openApiJson: "/api/docs.json",
    });
  });

  app.get("/api/docs.json", (req, res) => {
    res.json(openApiSpec);
  });
  const swaggerAutoAuthScript = `
    (function () {
      if (typeof window === "undefined" || typeof window.fetch !== "function" || window.__voltOpsSwaggerFetchWrapped) {
        return;
      }
      window.__voltOpsSwaggerFetchWrapped = true;
      var originalFetch = window.fetch.bind(window);
      window.fetch = function (input, init) {
        var url = typeof input === "string" ? input : (input && input.url) || "";
        var method = ((init && init.method) || (typeof input === "object" && input && input.method) || "GET").toUpperCase();
        return originalFetch(input, init).then(function (response) {
          if (method === "POST" && url.indexOf("/api/auth/login") !== -1 && response && response.status === 200) {
            response
              .clone()
              .json()
              .then(function (body) {
                var token = (body && body.token) || (body && body.data && body.data.token);
                if (token && window.ui && typeof window.ui.preauthorizeApiKey === "function") {
                  window.ui.preauthorizeApiKey("bearerAuth", token);
                }
              })
              .catch(function () {});
          }
          return response;
        });
      };
    })();
  `;
  app.get("/api/docs/auto-auth.js", (_req, res) => {
    res.type("application/javascript").send(swaggerAutoAuthScript);
  });
  app.use(
    "/api/docs",
    swaggerUi.serve,
    swaggerUi.setup(openApiSpec, {
      swaggerOptions: {
        persistAuthorization: true,
      },
      customJs: "/api/docs/auto-auth.js",
    })
  );

  app.use("/api/auth", createAuthRateLimiter());
  app.use("/api", createApiRateLimiter(), routes);

  // Catch requests to routes that don't exist.
  app.use((req, res) => {
    res.status(404).json({ error: `No route found for ${req.method} ${req.path}` });
  });

  // Must be registered LAST — Express only treats a middleware as an error
  // handler if it has exactly these 4 parameters.
  app.use(errorHandler);

  return app;
}

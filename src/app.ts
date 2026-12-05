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

      function extractId(body, nestedKeys) {
        if (!body) return null;
        if (Array.isArray(body) && body[0] && body[0].id) return String(body[0].id);
        if (typeof body !== "object") return null;
        if (body.id) return String(body.id);
        for (var i = 0; i < nestedKeys.length; i++) {
          var val = body[nestedKeys[i]];
          if (Array.isArray(val) && val[0] && val[0].id) return String(val[0].id);
          if (val && typeof val === "object" && val.id) return String(val.id);
        }
        return null;
      }

      function saveLastId(url, body) {
        try {
          if (url.indexOf("/api/customers/assets") !== -1) {
            var assetId = extractId(body, ["asset", "assets", "data"]);
            if (assetId) localStorage.setItem("lastAssetId", assetId);
          } else if (url.indexOf("/api/requests") !== -1 || url.indexOf("/api/dispatcher/requests") !== -1) {
            var reqId = extractId(body, ["serviceRequest", "request", "requests", "data"]);
            if (reqId) localStorage.setItem("lastRequestId", reqId);
          } else if (url.indexOf("/api/work-orders") !== -1 || url.indexOf("/api/dispatcher/work-orders") !== -1) {
            var woId = extractId(body, ["workOrder", "workOrders", "data"]);
            if (woId) localStorage.setItem("lastWorkOrderId", woId);
          } else if (url.indexOf("/api/invoices") !== -1) {
            var invId = extractId(body, ["invoice", "invoices", "data"]);
            if (invId) localStorage.setItem("lastInvoiceId", invId);
          }
        } catch (e) {}
      }

      var originalFetch = window.fetch.bind(window);
      window.fetch = function (input, init) {
        var url = typeof input === "string" ? input : (input && input.url) || "";
        var method = ((init && init.method) || (typeof input === "object" && input && input.method) || "GET").toUpperCase();
        return originalFetch(input, init).then(function (response) {
          if (response && response.ok && url.indexOf("/api/") !== -1) {
            response
              .clone()
              .json()
              .then(function (body) {
                if (method === "POST" && url.indexOf("/api/auth/login") !== -1) {
                  var token = (body && body.token) || (body && body.data && body.data.token);
                  if (token && window.ui && typeof window.ui.preauthorizeApiKey === "function") {
                    window.ui.preauthorizeApiKey("bearerAuth", token);
                  }
                }
                saveLastId(url, body);
              })
              .catch(function () {});
          }
          return response;
        });
      };

      function setReactInputValue(el, value) {
        var descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value");
        if (descriptor && descriptor.set) {
          descriptor.set.call(el, value);
        } else {
          el.value = value;
        }
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }

      function autoFillPathIds() {
        try {
          var opblocks = document.querySelectorAll(".opblock");
          opblocks.forEach(function (op) {
            var pathEl = op.querySelector(".opblock-summary-path");
            if (!pathEl) return;
            var pathText = pathEl.textContent || "";
            var storageKey = null;
            if (pathText.indexOf("/api/customers/assets/{id}") !== -1) {
              storageKey = "lastAssetId";
            } else if (pathText.indexOf("/api/requests/{id}") !== -1) {
              storageKey = "lastRequestId";
            } else if (pathText.indexOf("/api/work-orders/{id}") !== -1 || pathText.indexOf("/api/dispatch/match/{workOrderId}") !== -1) {
              storageKey = "lastWorkOrderId";
            } else if (pathText.indexOf("/api/invoices/{id}") !== -1) {
              storageKey = "lastInvoiceId";
            }
            if (!storageKey) return;
            var savedId = localStorage.getItem(storageKey);
            if (!savedId) return;

            var inputs = op.querySelectorAll('tr[data-param-name="id"] input, tr[data-param-name="workOrderId"] input');
            inputs.forEach(function (inp) {
              if (!inp.value && !inp.dataset.voltOpsFilled) {
                inp.dataset.voltOpsFilled = "1";
                setReactInputValue(inp, savedId);
              }
            });
          });
        } catch (e) {}
      }

      if (typeof MutationObserver === "function" && document.body) {
        var observer = new MutationObserver(function () {
          autoFillPathIds();
        });
        observer.observe(document.body, { childList: true, subtree: true });
      }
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

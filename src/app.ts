import express from "express";
import cors from "cors";
import swaggerUi from "swagger-ui-express";
import routes from "./routes";
import healthRoutes from "./routes/healthRoutes";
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

  app.use(express.json({ limit: "5mb" })); // lets us read JSON request bodies as req.body (up to 5mb for attachments)
  app.use(express.urlencoded({ extended: true, limit: "5mb" })); // parses application/x-www-form-urlencoded (SSLCommerz POST callbacks)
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
          } else if (url.indexOf("/api/admin/users") !== -1) {
            var usersList = Array.isArray(body) ? body : (body && (body.users || body.data));
            var nonAdminId = null;
            if (Array.isArray(usersList)) {
              for (var j = 0; j < usersList.length; j++) {
                if (usersList[j] && usersList[j].id && usersList[j].role !== "ADMIN") {
                  nonAdminId = String(usersList[j].id);
                  break;
                }
              }
            }
            var userId = nonAdminId || extractId(body, ["user", "users", "data"]);
            if (userId) localStorage.setItem("lastUserId", userId);
          } else if (url.indexOf("/api/admin/verifications") !== -1) {
            var verId = extractId(body, ["verification", "verifications", "data"]);
            if (verId) localStorage.setItem("lastVerificationId", verId);
          } else if (url.indexOf("/api/leave-requests") !== -1) {
            var leaveId = extractId(body, ["leaveRequest", "leaveRequests", "data"]);
            if (leaveId) localStorage.setItem("lastLeaveRequestId", leaveId);
          } else if (url.indexOf("/api/notifications") !== -1) {
            var notifId = extractId(body, ["notification", "notifications", "data"]);
            if (notifId) localStorage.setItem("lastNotificationId", notifId);
          } else if (url.indexOf("/api/payments") !== -1) {
            var payId = extractId(body, ["payment", "payments", "data"]);
            if (payId) localStorage.setItem("lastPaymentId", payId);
          } else if (url.indexOf("/api/technicians") !== -1) {
            var techId = extractId(body, ["technician", "technicians", "data"]);
            if (techId) localStorage.setItem("lastTechnicianId", techId);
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

      function setReactTextareaValue(el, value) {
        var descriptor = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value");
        if (descriptor && descriptor.set) {
          descriptor.set.call(el, value);
        } else {
          el.value = value;
        }
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }

      function autoFillRequestBodies() {
        try {
          var replacements = [
            { placeholder: "sr-example-id", key: "lastRequestId" },
            { placeholder: "tech-01", key: "lastTechnicianId" },
            { placeholder: "wo-example-id", key: "lastWorkOrderId" },
            { placeholder: "inv-example-id", key: "lastInvoiceId" },
          ];
          var textareas = document.querySelectorAll(".opblock textarea.body-param__text, .opblock textarea");
          textareas.forEach(function (ta) {
            var val = ta.value;
            if (!val) return;
            var nextVal = val;
            for (var i = 0; i < replacements.length; i++) {
              var item = replacements[i];
              var saved = localStorage.getItem(item.key);
              if (saved && nextVal.indexOf(item.placeholder) !== -1) {
                nextVal = nextVal.split(item.placeholder).join(saved);
              }
            }
            if (nextVal !== val) {
              setReactTextareaValue(ta, nextVal);
            }
          });
        } catch (e) {}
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
            } else if (pathText.indexOf("/api/admin/users/{id}/role") !== -1) {
              storageKey = "lastUserId";
            } else if (pathText.indexOf("/api/admin/verifications/{id}") !== -1) {
              storageKey = "lastVerificationId";
            } else if (pathText.indexOf("/api/leave-requests/{id}/review") !== -1) {
              storageKey = "lastLeaveRequestId";
            } else if (pathText.indexOf("/api/notifications/{id}/read") !== -1) {
              storageKey = "lastNotificationId";
            } else if (pathText.indexOf("/api/payments/{id}/refund") !== -1) {
              storageKey = "lastPaymentId";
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
          autoFillRequestBodies();
        } catch (e) {}
      }

      if (typeof MutationObserver === "function" && document.body) {
        var observer = new MutationObserver(function () {
          autoFillPathIds();
        });
        observer.observe(document.body, { childList: true, subtree: true });
      }

      var DEMO_ROLES = [
        { key: "CUSTOMER", label: "Customer", email: "customer@voltops.test", password: "password123" },
        { key: "DISPATCHER", label: "Dispatcher", email: "dispatcher@voltops.test", password: "password123" },
        { key: "TECHNICIAN", label: "Technician", email: "technician@voltops.test", password: "password123" },
        { key: "ADMIN", label: "Admin", email: "admin@voltops.test", password: "password123" },
      ];

      function mountRoleSwitcher() {
        if (!document.body || document.getElementById("voltops-swagger-role-bar")) return;

        var bar = document.createElement("div");
        bar.id = "voltops-swagger-role-bar";
        bar.style.cssText =
          "position:fixed;top:10px;right:14px;z-index:9999;display:flex;align-items:center;gap:6px;" +
          "padding:6px 10px;border-radius:10px;background:#0f172a;color:#f8fafc;" +
          "border:1px solid rgba(16,185,129,0.4);box-shadow:0 8px 24px rgba(0,0,0,0.28);" +
          "font-family:system-ui,-apple-system,sans-serif;font-size:12px;";

        var title = document.createElement("span");
        title.textContent = "Demo Role:";
        title.style.cssText = "font-weight:700;color:#94a3b8;margin-right:2px;font-size:11px;";
        bar.appendChild(title);

        var statusBadge = document.createElement("span");
        statusBadge.id = "voltops-swagger-role-status";
        statusBadge.style.cssText = "font-size:11px;color:#34d399;margin-left:4px;font-weight:600;";

        var buttons = {};
        function setActiveButton(activeKey) {
          Object.keys(buttons).forEach(function (k) {
            var btn = buttons[k];
            if (k === activeKey) {
              btn.style.background = "#10b981";
              btn.style.color = "#052e16";
              btn.style.borderColor = "#10b981";
            } else {
              btn.style.background = "#1e293b";
              btn.style.color = "#e2e8f0";
              btn.style.borderColor = "#334155";
            }
          });
        }

        DEMO_ROLES.forEach(function (role) {
          var btn = document.createElement("button");
          btn.type = "button";
          btn.textContent = role.label;
          btn.title = role.email;
          btn.style.cssText =
            "cursor:pointer;padding:4px 9px;border-radius:6px;border:1px solid #334155;" +
            "background:#1e293b;color:#e2e8f0;font-weight:600;font-size:11px;transition:all 0.15s;";
          btn.addEventListener("click", function () {
            statusBadge.textContent = "Signing in...";
            window
              .fetch("/api/auth/login", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: role.email, password: role.password }),
              })
              .then(function (res) {
                return res.json().then(function (data) {
                  return { ok: res.ok, data: data };
                });
              })
              .then(function (result) {
                var token = (result.data && result.data.token) || (result.data && result.data.data && result.data.data.token);
                if (!result.ok || !token) {
                  statusBadge.textContent = "Login failed";
                  return;
                }
                if (window.ui && typeof window.ui.preauthorizeApiKey === "function") {
                  window.ui.preauthorizeApiKey("bearerAuth", token);
                }
                try {
                  localStorage.setItem("voltOpsSwaggerRole", role.key);
                } catch (e) {}
                setActiveButton(role.key);
                statusBadge.textContent = role.label + " ✓";

                var authHeaders = { Authorization: "Bearer " + token };
                var prefetches = [
                  window.fetch("/api/work-orders", { headers: authHeaders }).catch(function () {}),
                  window.fetch("/api/requests", { headers: authHeaders }).catch(function () {}),
                  window.fetch("/api/notifications", { headers: authHeaders }).catch(function () {}),
                ];
                if (role.key === "DISPATCHER" || role.key === "ADMIN") {
                  prefetches.push(
                    window.fetch("/api/technicians", { headers: authHeaders }).catch(function () {}),
                    window.fetch("/api/invoices", { headers: authHeaders }).catch(function () {})
                  );
                }
                if (role.key === "CUSTOMER") {
                  prefetches.push(
                    window.fetch("/api/invoices", { headers: authHeaders }).catch(function () {})
                  );
                }
                if (role.key === "ADMIN") {
                  prefetches.push(
                    window.fetch("/api/admin/users", { headers: authHeaders }).catch(function () {}),
                    window.fetch("/api/admin/verifications", { headers: authHeaders }).catch(function () {}),
                    window.fetch("/api/leave-requests", { headers: authHeaders }).catch(function () {})
                  );
                }
                Promise.all(prefetches).then(function () {
                  setTimeout(autoFillPathIds, 150);
                });
              })
              .catch(function () {
                statusBadge.textContent = "Error";
              });
          });
          buttons[role.key] = btn;
          bar.appendChild(btn);
        });

        bar.appendChild(statusBadge);
        document.body.appendChild(bar);

        try {
          var savedRole = localStorage.getItem("voltOpsSwaggerRole");
          if (savedRole && buttons[savedRole]) {
            setActiveButton(savedRole);
          }
        } catch (e) {}
      }

      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", mountRoleSwitcher);
      } else {
        mountRoleSwitcher();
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

  app.use("/api/health", healthRoutes);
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

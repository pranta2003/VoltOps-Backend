export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "VoltOps Backend API",
    version: "1.0.0",
    description:
      "VoltOps — AI-Powered Electrical Workforce & Service Management Platform REST API",
  },
  servers: [
    { url: "/", description: "Current Server (Production / Local)" },
    { url: "https://voltops-backend.onrender.com", description: "Production (Render)" },
    { url: "http://localhost:5000", description: "Local Development" },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
      },
    },
    schemas: {
      ErrorResponse: {
        type: "object",
        properties: {
          error: { type: "string" },
        },
      },
      HealthResponse: {
        type: "object",
        properties: {
          status: { type: "string", enum: ["ok"] },
          uptime: { type: "number" },
          timestamp: { type: "string", format: "date-time" },
        },
      },
    },
  },
  tags: [
    { name: "Health", description: "Login: Public" },
    { name: "Auth", description: "Login: Public / Any Role" },
    {
      name: "Customers & Requests",
      description: "Login: Customer (Dispatcher/Admin for status)",
    },
    {
      name: "Work Orders, Dispatch & Notifications",
      description: "Login: Dispatcher / Admin (Technician for completion report)",
    },
    {
      name: "Billing & Payments",
      description: "Login: Admin / Dispatcher (Customer for payment)",
    },
    {
      name: "Dispatcher Dashboard",
      description: "Login: Dispatcher / Admin",
    },
    {
      name: "Technicians & Leave",
      description: "Login: Technician (Dispatcher/Admin for list & review)",
    },
    {
      name: "Admin Governance",
      description: "Login: Admin",
    },
  ],
  paths: {
    "/api/health": {
      get: {
        tags: ["Health"],
        summary: "[PUBLIC] Health check",
        description: "Fast, zero-dependency health check returning API uptime and timestamp.",
        responses: {
          "200": {
            description: "Service is healthy",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/HealthResponse" },
              },
            },
          },
        },
      },
    },
    "/api/auth/login": {
      post: {
        tags: ["Auth"],
        summary: "[PUBLIC] Log in with email and password",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["email", "password"],
                properties: {
                  email: {
                    type: "string",
                    format: "email",
                    default: "customer@voltops.test",
                    example: "customer@voltops.test",
                  },
                  password: {
                    type: "string",
                    default: "password123",
                    example: "password123",
                  },
                },
              },
              examples: {
                customer: {
                  summary: "Customer (customer@voltops.test)",
                  value: {
                    email: "customer@voltops.test",
                    password: "password123",
                  },
                },
                dispatcher: {
                  summary: "Dispatcher (dispatcher@voltops.test)",
                  value: {
                    email: "dispatcher@voltops.test",
                    password: "password123",
                  },
                },
                technician: {
                  summary: "Technician (technician@voltops.test)",
                  value: {
                    email: "technician@voltops.test",
                    password: "password123",
                  },
                },
                admin: {
                  summary: "Admin (admin@voltops.test)",
                  value: {
                    email: "admin@voltops.test",
                    password: "password123",
                  },
                },
              },
            },
          },
        },
        responses: {
          "200": { description: "JWT token and user details" },
          "401": { description: "Invalid credentials" },
        },
      },
    },
    "/api/auth/me": {
      get: {
        tags: ["Auth"],
        summary: "[ANY ROLE] Get current authenticated user",
        security: [{ bearerAuth: [] }],
        responses: {
          "200": { description: "Authenticated user profile" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/customers/subscription": {
      get: {
        tags: ["Customers & Requests"],
        summary: "[CUSTOMER] Get customer subscription & SLA tier",
        security: [{ bearerAuth: [] }],
        responses: {
          "200": { description: "Customer subscription details" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/pricing/catalog": {
      get: {
        tags: ["Customers & Requests"],
        summary: "[PUBLIC] Get Hybrid Pricing plans, Fair Billing Policy & price book summary",
        responses: {
          "200": { description: "Public Hybrid Pricing catalog (PLAN_A..PLAN_D) and Fair Billing Policy" },
        },
      },
    },
    "/api/pricing/price-book": {
      get: {
        tags: ["Customers & Requests"],
        summary: "[PUBLIC] Get Flat-Rate Task Price Book (filterable by trade or service group)",
        parameters: [
          {
            name: "trade",
            in: "query",
            required: false,
            schema: { type: "string", example: "Electrical and power systems" },
          },
          {
            name: "group",
            in: "query",
            required: false,
            schema: { type: "string", example: "Electrical" },
          },
        ],
        responses: {
          "200": { description: "Flat-rate tasks mapped to canonical trades with PLAN_B 10% AMC discount" },
        },
      },
    },
    "/api/customers/subscription/activate": {
      post: {
        tags: ["Customers & Requests"],
        summary: "[CUSTOMER] Activate or upgrade customer subscription (direct for PLAN_A ৳0/mo)",
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["plan"],
                properties: {
                  plan: {
                    type: "string",
                    example: "pay-as-you-go",
                    description:
                      "Plan code or slug (PLAN_A / pay-as-you-go, PLAN_B / office-care, PLAN_C / priority-sla, PLAN_D / enterprise-custom; legacy slugs supported)",
                  },
                  billingCycle: { type: "string", example: "monthly" },
                  paymentMethod: {
                    type: "string",
                    example: "NONE",
                    description: "Optional for PLAN_A. Supported: NONE, BKASH, NAGAD, SSLCOMMERZ, CARD",
                  },
                  transactionId: { type: "string", example: "TXN-12345" },
                  facilityName: { type: "string", example: "Acme Factory" },
                  address: { type: "string", example: "123 Industrial Rd, Dhaka" },
                },
              },
            },
          },
        },
        responses: {
          "200": { description: "Activated subscription details" },
          "400": { description: "Unsupported plan or invalid input" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/customers/subscription/sslcommerz/init": {
      post: {
        tags: ["Customers & Requests"],
        summary: "[CUSTOMER] Initiate SSLCommerz checkout (PLAN_B/C) or zero-fee direct activation (PLAN_A)",
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["plan"],
                properties: {
                  plan: {
                    type: "string",
                    example: "PLAN_B",
                    description: "PLAN_A activates directly (mode: zero_fee_direct); PLAN_B (৳3,675 incl. VAT) and PLAN_C (৳8,400 incl. VAT) initiate SSLCommerz; PLAN_D returns 400 (custom quote required).",
                  },
                  billingCycle: { type: "string", example: "monthly" },
                  facilityName: { type: "string", example: "Acme Factory" },
                  facilityAddress: { type: "string", example: "Plot 42, Dhaka EPZ" },
                  contactPhone: { type: "string", example: "01700000000" },
                },
              },
            },
          },
        },
        responses: {
          "200": { description: "SSLCommerz gateway URL or zero_fee_direct activation payload for PLAN_A" },
          "400": { description: "Unsupported plan or PLAN_D custom quote required" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/customers/assets": {
      get: {
        tags: ["Customers & Requests"],
        summary: "[CUSTOMER] List customer electrical assets",
        security: [{ bearerAuth: [] }],
        responses: {
          "200": { description: "Paginated list of customer assets" },
        },
      },
      post: {
        tags: ["Customers & Requests"],
        summary: "[CUSTOMER] Register a new customer electrical asset",
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["name", "tagNumber", "category", "location"],
                properties: {
                  name: { type: "string", example: "Standby Generator G-02" },
                  tagNumber: { type: "string", example: "GEN-2026-02" },
                  category: { type: "string", example: "Electrical and power systems" },
                  location: { type: "string", example: "Savar EPZ Block B" },
                  installedDate: { type: "string", format: "date-time", example: "2026-01-15T09:00:00.000Z" },
                },
              },
              example: {
                name: "Standby Generator G-02",
                tagNumber: "GEN-2026-02",
                category: "Electrical and power systems",
                location: "Savar EPZ Block B",
              },
            },
          },
        },
        responses: {
          "201": { description: "Asset created" },
          "400": { description: "Validation failed" },
        },
      },
    },
    "/api/customers/assets/{id}": {
      patch: {
        tags: ["Customers & Requests"],
        summary: "[CUSTOMER] Update a customer electrical asset",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  name: { type: "string", example: "Standby Generator G-02" },
                  category: { type: "string", example: "Electrical and power systems" },
                  location: { type: "string", example: "Savar EPZ Block B" },
                },
              },
              example: {
                name: "Standby Generator G-02",
                category: "Electrical and power systems",
                location: "Savar EPZ Block B",
              },
            },
          },
        },
        responses: {
          "200": { description: "Asset updated" },
          "404": { description: "Asset not found" },
        },
      },
    },
    "/api/requests": {
      get: {
        tags: ["Customers & Requests"],
        summary: "[ANY ROLE] List service requests",
        security: [{ bearerAuth: [] }],
        responses: {
          "200": { description: "List of service requests" },
        },
      },
      post: {
        tags: ["Customers & Requests"],
        summary: "[CUSTOMER] Create a service request",
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["category", "problemTitle", "problemDescription", "facilityAddress"],
                properties: {
                  category: { type: "string", example: "Electrical and power systems" },
                  problemTitle: { type: "string", minLength: 3, maxLength: 160, example: "Main Switchgear Voltage Fluctuation" },
                  problemDescription: {
                    type: "string",
                    minLength: 5,
                    maxLength: 2000,
                    example: "Voltage fluctuations detected on Main LT Panel feeder 2 during peak load.",
                  },
                  priority: {
                    type: "string",
                    enum: ["URGENT", "HIGH", "MEDIUM", "LOW"],
                    default: "HIGH",
                    example: "HIGH",
                  },
                  facilityAddress: {
                    type: "string",
                    minLength: 3,
                    maxLength: 300,
                    example: "Plot 14-18, Sector 3, Savar DEPZ, Dhaka",
                  },
                  zone: {
                    type: "string",
                    maxLength: 120,
                    example: "Mirpur 1",
                    description: "Optional service zone (e.g. Mirpur 1, Mirpur 2); auto-inferred from facilityAddress if omitted.",
                  },
                  contactPhone: { type: "string", example: "+880 1711-234567" },
                  assetId: { type: "string", description: "Optional CUID of an existing customer asset" },
                },
              },
              example: {
                category: "Electrical and power systems",
                problemTitle: "Main Switchgear Voltage Fluctuation",
                problemDescription: "Voltage fluctuations detected on Main LT Panel feeder 2 during peak load.",
                priority: "HIGH",
                facilityAddress: "Plot 14-18, Sector 3, Savar DEPZ, Dhaka",
                contactPhone: "+880 1711-234567",
              },
            },
          },
        },
        responses: {
          "201": { description: "Service request created with SLA deadline" },
        },
      },
    },
    "/api/requests/{id}": {
      get: {
        tags: ["Customers & Requests"],
        summary: "[ANY ROLE] Get a service request by ID",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
        ],
        responses: {
          "200": { description: "Service request details" },
          "404": { description: "Service request not found" },
        },
      },
    },
    "/api/requests/{id}/status": {
      patch: {
        tags: ["Customers & Requests"],
        summary: "[DISPATCHER / ADMIN] Update service request status",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["status"],
                properties: {
                  status: {
                    type: "string",
                    enum: ["REVIEWING", "CANCELLED"],
                    example: "REVIEWING",
                  },
                },
              },
              example: {
                status: "REVIEWING",
              },
            },
          },
        },
        responses: {
          "200": { description: "Service request status updated" },
        },
      },
    },
    "/api/work-orders/{id}/confirm": {
      post: {
        tags: ["Customers & Requests"],
        summary: "[CUSTOMER] Customer confirms completed work order",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["isSatisfied"],
                properties: {
                  isSatisfied: { type: "boolean", example: true },
                  rating: { type: "integer", minimum: 1, maximum: 5, example: 5 },
                  feedback: { type: "string", maxLength: 1000, example: "Generator restored within SLA." },
                },
              },
              example: {
                isSatisfied: true,
                rating: 5,
                feedback: "Generator restored within SLA.",
              },
            },
          },
        },
        responses: {
          "200": { description: "Work order confirmed by customer" },
        },
      },
    },
    "/api/work-orders": {
      get: {
        tags: ["Work Orders, Dispatch & Notifications"],
        summary: "[ANY ROLE] List work orders",
        security: [{ bearerAuth: [] }],
        responses: {
          "200": { description: "List of work orders" },
        },
      },
      post: {
        tags: ["Work Orders, Dispatch & Notifications"],
        summary: "[DISPATCHER / ADMIN] Create a work order from a service request",
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["serviceRequestId"],
                properties: {
                  serviceRequestId: { type: "string", example: "sr-example-id" },
                },
              },
              example: {
                serviceRequestId: "sr-example-id",
              },
            },
          },
        },
        responses: {
          "201": { description: "Work order created" },
        },
      },
    },
    "/api/work-orders/{id}/assign": {
      patch: {
        tags: ["Work Orders, Dispatch & Notifications"],
        summary: "[DISPATCHER / ADMIN] Assign a technician to a work order",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["technicianId"],
                properties: {
                  technicianId: { type: "string", example: "tech-01" },
                  matchScoreSnapshot: { type: "integer", minimum: 0, maximum: 100, example: 92 },
                  reason: { type: "string", maxLength: 500, example: "Nearest certified electrical specialist" },
                },
              },
              example: {
                technicianId: "tech-01",
                matchScoreSnapshot: 92,
                reason: "Nearest certified electrical specialist",
              },
            },
          },
        },
        responses: {
          "200": { description: "Technician assigned" },
        },
      },
    },
    "/api/work-orders/{id}/status": {
      patch: {
        tags: ["Work Orders, Dispatch & Notifications"],
        summary: "[ANY ROLE] Transition work order status",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["status"],
                properties: {
                  status: {
                    type: "string",
                    enum: [
                      "ASSIGNED",
                      "TRAVELLING",
                      "ON_SITE",
                      "WORK_COMPLETED_AWAITING_CONFIRMATION",
                      "COMPLETED",
                      "CANCELLED",
                    ],
                    example: "TRAVELLING",
                  },
                  cancellationReason: { type: "string", maxLength: 500 },
                },
              },
              example: {
                status: "TRAVELLING",
              },
            },
          },
        },
        responses: {
          "200": { description: "Work order status updated" },
        },
      },
    },
    "/api/work-orders/{id}/completion-report": {
      post: {
        tags: ["Work Orders, Dispatch & Notifications"],
        summary: "[TECHNICIAN] Submit technician completion report",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["diagnosticFindings", "workPerformed"],
                properties: {
                  diagnosticFindings: {
                    type: "string",
                    minLength: 3,
                    maxLength: 2000,
                    example: "Loose busbar lug on Phase B feeder breaker.",
                  },
                  workPerformed: {
                    type: "string",
                    minLength: 3,
                    maxLength: 2000,
                    example: "Tightened busbar connections, torqued lugs, and verified thermal profile.",
                  },
                  partsReplaced: {
                    type: "array",
                    items: { type: "string" },
                    example: ["100A MCCB Lug Kit"],
                  },
                },
              },
              example: {
                diagnosticFindings: "Loose busbar lug on Phase B feeder breaker.",
                workPerformed: "Tightened busbar connections, torqued lugs, and verified thermal profile.",
                partsReplaced: ["100A MCCB Lug Kit"],
              },
            },
          },
        },
        responses: {
          "200": { description: "Completion report submitted" },
        },
      },
    },
    "/api/work-orders/{id}/sign-off": {
      post: {
        tags: ["Work Orders, Dispatch & Notifications"],
        summary: "[DISPATCHER / ADMIN] Dispatcher/Admin signs off on completed work order",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
        ],
        responses: {
          "200": { description: "Work order signed off" },
        },
      },
    },
    "/api/dispatch/match/{workOrderId}": {
      get: {
        tags: ["Work Orders, Dispatch & Notifications"],
        summary: "[DISPATCHER / ADMIN] Get ranked technician match candidates for a work order",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "workOrderId", in: "path", required: true, schema: { type: "string" } },
        ],
        responses: {
          "200": { description: "Ranked list of matching technicians" },
        },
      },
    },
    "/api/notifications": {
      get: {
        tags: ["Work Orders, Dispatch & Notifications"],
        summary: "[ANY ROLE] List notifications for current user",
        security: [{ bearerAuth: [] }],
        responses: {
          "200": { description: "List of notifications" },
        },
      },
    },
    "/api/notifications/{id}/read": {
      patch: {
        tags: ["Work Orders, Dispatch & Notifications"],
        summary: "[ANY ROLE] Mark a notification as read",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
        ],
        responses: {
          "200": { description: "Notification marked as read" },
        },
      },
    },
    "/api/invoices": {
      get: {
        tags: ["Billing & Payments"],
        summary: "[ANY ROLE] List invoices (paginated, filterable by status)",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "page", in: "query", schema: { type: "integer" } },
          { name: "limit", in: "query", schema: { type: "integer" } },
          {
            name: "status",
            in: "query",
            schema: {
              type: "string",
              enum: ["DRAFT", "ISSUED", "PAID", "PARTIALLY_REFUNDED", "REFUNDED", "VOID"],
            },
          },
        ],
        responses: {
          "200": { description: "Paginated list of invoices" },
        },
      },
      post: {
        tags: ["Billing & Payments"],
        summary: "[DISPATCHER / ADMIN] Create a BDT invoice with 5% VAT for a work order",
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["workOrderId", "items"],
                properties: {
                  workOrderId: { type: "string", example: "wo-example-id" },
                  status: { type: "string", enum: ["DRAFT", "ISSUED"], example: "ISSUED" },
                  items: {
                    type: "array",
                    items: {
                      type: "object",
                      required: ["description", "quantity", "unitPrice"],
                      properties: {
                        description: { type: "string", example: "Emergency Switchgear Inspection & Repair" },
                        quantity: { type: "integer", example: 1 },
                        unitPrice: { type: "string", example: "3500.00" },
                      },
                    },
                  },
                },
              },
              example: {
                workOrderId: "wo-example-id",
                status: "ISSUED",
                items: [
                  {
                    description: "Emergency Switchgear Inspection & Repair",
                    quantity: 1,
                    unitPrice: "3500.00",
                  },
                ],
              },
            },
          },
        },
        responses: {
          "201": { description: "Invoice created" },
          "409": { description: "Invoice already exists for this work order" },
        },
      },
    },
    "/api/invoices/{id}": {
      get: {
        tags: ["Billing & Payments"],
        summary: "[ANY ROLE] Get invoice details with items and payments",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
        ],
        responses: {
          "200": { description: "Invoice details" },
          "403": { description: "Forbidden (not invoice owner)" },
          "404": { description: "Invoice not found" },
        },
      },
    },
    "/api/invoices/{id}/items": {
      patch: {
        tags: ["Billing & Payments"],
        summary: "[DISPATCHER / ADMIN] Update line items on a DRAFT invoice (blocked once ISSUED/PAID)",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["items"],
                properties: {
                  items: {
                    type: "array",
                    items: {
                      type: "object",
                      required: ["description", "quantity", "unitPrice"],
                      properties: {
                        description: { type: "string", example: "Replacement 100A MCCB Breaker" },
                        quantity: { type: "integer", example: 1 },
                        unitPrice: { type: "string", example: "4200.00" },
                      },
                    },
                  },
                },
              },
              example: {
                items: [
                  {
                    description: "Replacement 100A MCCB Breaker",
                    quantity: 1,
                    unitPrice: "4200.00",
                  },
                ],
              },
            },
          },
        },
        responses: {
          "200": { description: "Draft invoice items updated" },
          "409": { description: "Invoice is immutable once issued" },
        },
      },
    },
    "/api/payments/initiate": {
      post: {
        tags: ["Billing & Payments"],
        summary: "[CUSTOMER / ADMIN] Initiate an idempotent payment for an invoice",
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["invoiceId", "provider", "idempotencyKey"],
                properties: {
                  invoiceId: { type: "string", example: "inv-example-id" },
                  provider: { type: "string", enum: ["SSLCOMMERZ", "STRIPE", "MANUAL"], example: "SSLCOMMERZ" },
                  idempotencyKey: { type: "string", example: "pay-2026-0001" },
                },
              },
              example: {
                invoiceId: "inv-example-id",
                provider: "SSLCOMMERZ",
                idempotencyKey: "pay-2026-0001",
              },
            },
          },
        },
        responses: {
          "201": { description: "Payment initiated" },
          "200": { description: "Idempotent replay of existing payment" },
        },
      },
    },
    "/api/payments/webhooks/{provider}": {
      post: {
        tags: ["Billing & Payments"],
        summary: "[PUBLIC] Process payment provider webhook (HMAC-SHA256 verified & idempotent)",
        parameters: [
          {
            name: "provider",
            in: "path",
            required: true,
            schema: { type: "string", enum: ["sslcommerz", "stripe"] },
          },
        ],
        responses: {
          "200": { description: "Webhook processed or duplicate no-op" },
          "401": { description: "Invalid webhook signature" },
        },
      },
    },
    "/api/invoices/{id}/pay": {
      post: {
        tags: ["Billing & Payments"],
        summary: "[CUSTOMER] Pay an unpaid work-order invoice via bKash, Nagad, Rocket, or SSLCommerz",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["paymentMethod"],
                properties: {
                  paymentMethod: {
                    type: "string",
                    enum: ["BKASH", "NAGAD", "ROCKET", "SSLCOMMERZ"],
                    example: "BKASH",
                  },
                  payerReference: { type: "string", example: "01711000111" },
                  transactionId: { type: "string", example: "TXN-BKASH-20261229" },
                },
              },
            },
          },
        },
        responses: {
          "200": { description: "Invoice marked PAID with transactionId and receipt summary" },
          "403": { description: "Forbidden (invoice owned by another customer)" },
          "409": { description: "Invoice is already paid" },
        },
      },
    },
    "/api/payments/{id}/refund": {
      post: {
        tags: ["Billing & Payments"],
        summary: "[ADMIN] Refund a succeeded payment in BDT",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["reason"],
                properties: {
                  amount: { type: "string", example: "500.00" },
                  reason: { type: "string", example: "Duplicate billing adjustment" },
                },
              },
              example: {
                amount: "500.00",
                reason: "Duplicate billing adjustment",
              },
            },
          },
        },
        responses: {
          "200": { description: "Refund completed and AuditLog recorded" },
          "403": { description: "Forbidden (ADMIN only)" },
        },
      },
    },
    "/api/auth/google": {
      post: {
        tags: ["Auth"],
        summary: "[PUBLIC] Authenticate with a Firebase Google ID token",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  idToken: { type: "string" },
                  credential: { type: "string" },
                },
              },
            },
          },
        },
        responses: {
          "200": { description: "JWT token and user profile" },
          "400": { description: "Missing idToken or credential" },
          "401": { description: "Invalid or expired Google ID token" },
        },
      },
    },
    "/api/dispatcher/metrics": {
      get: {
        tags: ["Dispatcher Dashboard"],
        summary: "[DISPATCHER / ADMIN] Get live dispatcher dashboard metrics",
        security: [{ bearerAuth: [] }],
        responses: {
          "200": { description: "Active/unassigned work orders, pending requests, available technicians, SLA rate" },
          "403": { description: "Forbidden (DISPATCHER or ADMIN only)" },
        },
      },
    },
    "/api/dispatcher/work-orders": {
      get: {
        tags: ["Dispatcher Dashboard"],
        summary: "[DISPATCHER / ADMIN] List paginated/filtered work orders for dispatcher",
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Paginated work orders" } },
      },
    },
    "/api/dispatcher/requests": {
      get: {
        tags: ["Dispatcher Dashboard"],
        summary: "[DISPATCHER / ADMIN] List filtered service requests for dispatcher",
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Paginated service requests" } },
      },
    },
    "/api/dispatcher/events": {
      get: {
        tags: ["Dispatcher Dashboard"],
        summary: "[DISPATCHER / ADMIN] Get recent operational events feed (newest-first)",
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Recent assignment, audit, and notification events" } },
      },
    },
    "/api/technicians": {
      get: {
        tags: ["Technicians & Leave"],
        summary: "[DISPATCHER / ADMIN] List technicians (filterable by zone, status, trade, verified)",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "zone", in: "query", required: false, schema: { type: "string", example: "Mirpur 1" } },
          { name: "trade", in: "query", required: false, schema: { type: "string", example: "CCTV and security" } },
          { name: "status", in: "query", required: false, schema: { type: "string", example: "AVAILABLE" } },
          { name: "verified", in: "query", required: false, schema: { type: "boolean" } },
        ],
        responses: { "200": { description: "Paginated technician list" } },
      },
    },
    "/api/technicians/availability": {
      get: {
        tags: ["Technicians & Leave"],
        summary: "[DISPATCHER / ADMIN] Live Zone + Trade technician availability matching",
        description:
          "Returns live summary counts, recommended AVAILABLE technician ID, and grouped available/busy/onLeave arrays with active work order details.",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "zone", in: "query", required: false, schema: { type: "string", example: "Mirpur 1" } },
          { name: "trade", in: "query", required: false, schema: { type: "string", example: "CCTV and security" } },
          { name: "serviceRequestId", in: "query", required: false, schema: { type: "string" } },
          { name: "workOrderId", in: "query", required: false, schema: { type: "string" } },
        ],
        responses: {
          "200": {
            description:
              "Live availability summary (totalCount, availableCount, busyCount, onLeaveCount), recommendedTechnicianId, available, busy, and onLeave arrays",
          },
          "403": { description: "Forbidden (DISPATCHER or ADMIN only)" },
        },
      },
    },
    "/api/technicians/me": {
      get: {
        tags: ["Technicians & Leave"],
        summary: "[TECHNICIAN] Get authenticated technician passport and active work order count",
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Technician passport profile" } },
      },
    },
    "/api/technicians/me/status": {
      patch: {
        tags: ["Technicians & Leave"],
        summary: "[TECHNICIAN] Toggle technician duty status (AVAILABLE | BUSY | OFF_DUTY)",
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["status"],
                properties: {
                  status: {
                    type: "string",
                    enum: ["AVAILABLE", "BUSY", "OFF_DUTY"],
                    example: "AVAILABLE",
                  },
                },
              },
              example: {
                status: "AVAILABLE",
              },
            },
          },
        },
        responses: {
          "200": { description: "Updated technician status" },
          "409": { description: "Blocked by active approved leave" },
        },
      },
    },
    "/api/leave-requests": {
      post: {
        tags: ["Technicians & Leave"],
        summary: "[TECHNICIAN] Submit a leave request",
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["startDate", "endDate", "reason"],
                properties: {
                  startDate: { type: "string", format: "date-time", example: "2026-12-20T09:00:00.000Z" },
                  endDate: { type: "string", format: "date-time", example: "2026-12-22T17:00:00.000Z" },
                  reason: { type: "string", minLength: 3, maxLength: 1000, example: "Scheduled annual family leave" },
                },
              },
              example: {
                startDate: "2026-12-20T09:00:00.000Z",
                endDate: "2026-12-22T17:00:00.000Z",
                reason: "Scheduled annual family leave",
              },
            },
          },
        },
        responses: {
          "201": { description: "Leave request created" },
          "409": { description: "Overlapping pending/approved leave exists" },
        },
      },
      get: {
        tags: ["Technicians & Leave"],
        summary: "[TECHNICIAN / DISPATCHER / ADMIN] List leave requests (own for technician, all for dispatcher/admin)",
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Paginated leave requests" } },
      },
    },
    "/api/leave-requests/{id}/review": {
      patch: {
        tags: ["Technicians & Leave"],
        summary: "[DISPATCHER / ADMIN] Approve or reject a leave request",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["status"],
                properties: {
                  status: { type: "string", enum: ["APPROVED", "REJECTED"], example: "APPROVED" },
                  reviewNotes: { type: "string", maxLength: 1000, example: "Backup technician assigned." },
                },
              },
              example: {
                status: "APPROVED",
                reviewNotes: "Backup technician assigned.",
              },
            },
          },
        },
        responses: { "200": { description: "Leave request reviewed and AuditLog recorded" } },
      },
    },
    "/api/admin/users": {
      get: {
        tags: ["Admin Governance"],
        summary: "[ADMIN] List users filterable by role and isActive",
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Paginated user list" } },
      },
    },
    "/api/admin/users/{id}/role": {
      patch: {
        tags: ["Admin Governance"],
        summary: "[ADMIN] Update user role or active status",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  role: {
                    type: "string",
                    enum: ["CUSTOMER", "DISPATCHER", "TECHNICIAN", "ADMIN"],
                    example: "TECHNICIAN",
                  },
                  isActive: { type: "boolean", example: true },
                },
              },
              example: {
                isActive: true,
              },
            },
          },
        },
        responses: {
          "200": { description: "User updated and AuditLog recorded" },
          "400": { description: "Self-demotion or self-deactivation blocked" },
        },
      },
    },
    "/api/admin/verifications": {
      get: {
        tags: ["Admin Governance"],
        summary: "[ADMIN] List technician verification records",
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Paginated verification records" } },
      },
    },
    "/api/admin/verifications/{id}": {
      patch: {
        tags: ["Admin Governance"],
        summary: "[ADMIN] Approve or reject a technician verification",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["status"],
                properties: {
                  status: { type: "string", enum: ["VERIFIED", "REJECTED"], example: "VERIFIED" },
                  notes: { type: "string", maxLength: 1000, example: "ABC license and safety certs verified." },
                },
              },
              example: {
                status: "VERIFIED",
                notes: "ABC license and safety certs verified.",
              },
            },
          },
        },
        responses: { "200": { description: "Verification updated and AuditLog recorded" } },
      },
    },
    "/api/admin/audit-logs": {
      get: {
        tags: ["Admin Governance"],
        summary: "[ADMIN] Query immutable audit logs",
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Paginated audit logs" } },
      },
    },
  },
};

import { WorkOrder } from "@prisma/client";

/**
 * Integration hook invoked after a work order is signed off and marked COMPLETED.
 * Invoice generation is handled atomically inside `signOffWorkOrder` via
 * `ensureWorkOrderInvoice(tx, ...)` so this hook avoids duplicate writes.
 */
export async function onWorkOrderCompleted(_workOrder: WorkOrder): Promise<void> {
  // Reserved for post-completion non-blocking side effects (analytics, webhooks).
}
